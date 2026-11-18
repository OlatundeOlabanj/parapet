// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

/// @dev Shared fixture. All addresses and amounts are fake. 1 token = 1_000_000 base units.
abstract contract VaultBase is Test {
    uint256 internal constant ONE = 1_000_000;

    // Vectors from docs/test-vectors.json.
    bytes32 internal constant ACME = 0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d;
    bytes32 internal constant ACME_LIMITED = 0x1aaa72493e1bad81e1cbf3cf58e3c3359f1a7363f2083aac1c3e3f38649c9ffd;
    bytes32 internal constant REASON = 0xb200ea2d9473f0868f13a134774aee675215fdfd4625302d9c52fde559cd4bdc;

    MockERC20 internal tok;
    PayeeRegistry internal reg;
    AllowanceVault internal vault;

    address internal owner = address(0x2222);
    address internal agent = address(0xA6E47);
    address internal payee = address(0x3333);
    address internal stranger = address(0x5757);
    address internal deployer = address(this);

    // Default rules: 100 a day, 50 per payment, ask above 20, expires in 30 days.
    uint128 internal constant DAILY = uint128(100 * ONE);
    uint128 internal constant CAP = uint128(50 * ONE);
    uint128 internal constant THRESHOLD = uint128(20 * ONE);
    uint256 internal dayStart;

    function setUp() public virtual {
        // Noon UTC on a fixed day, so "same day" and "next day" tests are unambiguous.
        // Use a variable: a literal division by `1 days` is exact rational maths, not integer division.
        uint256 base = 1_795_000_000;
        dayStart = (base / 1 days) * 1 days;
        assertEq(dayStart % 1 days, 0, "dayStart must be 00:00:00 UTC");
        vm.warp(dayStart + 12 hours);

        tok = new MockERC20();
        reg = new PayeeRegistry();
        vault = new AllowanceVault(address(tok), address(reg));

        vm.prank(payee);
        reg.register(ACME, "Acme Data Ltd");

        tok.mint(owner, 1_000 * ONE);
        vm.startPrank(owner);
        tok.approve(address(vault), type(uint256).max);
        vault.deposit(500 * ONE);
        vault.setAgent(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        vault.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();
    }

    function _rules(uint128 daily, uint128 cap, uint128 threshold, uint64 expiry)
        internal
        pure
        returns (IAllowanceVault.Rules memory)
    {
        return IAllowanceVault.Rules({
            dailyBudget: daily, perPaymentCap: cap, approvalThreshold: threshold, expiry: expiry
        });
    }

    function _req(uint256 amount, bytes32 key) internal view returns (IAllowanceVault.PaymentRequest memory) {
        return IAllowanceVault.PaymentRequest({
            owner: owner,
            payee: payee,
            amount: uint128(amount),
            payeeNameHash: ACME,
            invoiceId: keccak256("invoice-1"),
            reasonHash: REASON,
            idempotencyKey: key
        });
    }

    function _key(uint256 n) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("key", n));
    }
}
