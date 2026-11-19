// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

/// @dev Random sequences of agent and owner actions. Tracks what really left the vault per UTC day.
contract VaultHandler is Test {
    AllowanceVault internal immutable vault;
    MockERC20 internal immutable tok;
    address internal immutable owner;
    address internal immutable agent;
    address internal immutable payee;
    bytes32 internal immutable nameHash;

    bytes32[] internal pending;
    uint256[] public daysTouched;
    mapping(uint256 day => uint256) public paidOnDay;
    mapping(uint256 day => bool) internal seen;
    uint256 public totalPaid;
    uint256 public calls;

    constructor(AllowanceVault v, MockERC20 t, address o, address a, address p, bytes32 n) {
        vault = v;
        tok = t;
        owner = o;
        agent = a;
        payee = p;
        nameHash = n;
    }

    function _record(uint256 payeeBefore) internal {
        uint256 delta = tok.balanceOf(payee) - payeeBefore;
        if (delta == 0) return;
        uint256 day = block.timestamp / 1 days;
        if (!seen[day]) {
            seen[day] = true;
            daysTouched.push(day);
        }
        paidOnDay[day] += delta;
        totalPaid += delta;
    }

    function pay(uint256 amountSeed, uint256 keySeed) external {
        calls++;
        uint256 amount = bound(amountSeed, 0, 120 * 1e6);
        IAllowanceVault.PaymentRequest memory req = IAllowanceVault.PaymentRequest({
            owner: owner,
            payee: payee,
            amount: uint128(amount),
            payeeNameHash: nameHash,
            invoiceId: bytes32(0),
            reasonHash: bytes32(0),
            idempotencyKey: keccak256(abi.encode("k", keySeed % 40))
        });
        uint256 before = tok.balanceOf(payee);
        vm.prank(agent);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = vault.pay(req);
        if (s == IAllowanceVault.PaymentStatus.Pending) pending.push(id);
        _record(before);
    }

    function approve(uint256 i) external {
        calls++;
        if (pending.length == 0) return;
        uint256 before = tok.balanceOf(payee);
        vm.prank(owner);
        try vault.approvePayment(pending[i % pending.length]) {} catch {}
        _record(before);
    }

    function reject(uint256 i) external {
        calls++;
        if (pending.length == 0) return;
        vm.prank(owner);
        try vault.rejectPayment(pending[i % pending.length]) {} catch {}
    }

    function deposit(uint256 amt) external {
        calls++;
        amt = bound(amt, 0, 300 * 1e6);
        tok.mint(owner, amt);
        vm.prank(owner);
        vault.deposit(amt);
    }

    function withdraw(uint256 amt) external {
        calls++;
        uint256 bal = vault.balanceOf(owner);
        amt = bound(amt, 0, bal);
        vm.prank(owner);
        vault.withdraw(amt);
    }

    function warp(uint256 dt) external {
        calls++;
        vm.warp(block.timestamp + bound(dt, 0, 2 days));
    }

    function daysCount() external view returns (uint256) {
        return daysTouched.length;
    }
}

contract VaultInvariantTest is VaultBase {
    VaultHandler internal handler;

    function setUp() public override {
        super.setUp();
        // Long expiry so the whole run stays live. Rules: budget 100, cap 50, threshold 20.
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 3650 days)));
        handler = new VaultHandler(vault, tok, owner, agent, payee, ACME);
        targetContract(address(handler));
    }

    /// Whatever sequence runs, the amount sent out on any UTC day never goes above the daily budget.
    function invariant_dailyBudgetNeverExceeded() public view {
        uint256 n = handler.daysCount();
        for (uint256 i = 0; i < n; i++) {
            assertLe(handler.paidOnDay(handler.daysTouched(i)), DAILY, "paid in one UTC day above the budget");
        }
    }

    /// The vault holds exactly the sum of what it owes (one owner here), so nobody can be paid from nothing.
    function invariant_vaultHoldsExactlyWhatItOwes() public view {
        assertEq(tok.balanceOf(address(vault)), vault.balanceOf(owner));
    }

    /// Everything the payee received is accounted for by the budget counters the handler saw.
    function invariant_payeeTotalMatchesTrackedPayments() public view {
        assertEq(tok.balanceOf(payee), handler.totalPaid());
    }
}
