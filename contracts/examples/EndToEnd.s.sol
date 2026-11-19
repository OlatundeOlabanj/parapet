// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {ExampleToken} from "./ExampleToken.sol";

/// @notice The whole Parapet flow on a local chain: deploy, register a payee, fund a vault, give an
///         agent rules, then make payments that execute, wait, and get blocked.
/// @dev LOCAL ONLY. It derives its keys from the public anvil mnemonic and refuses to run on any
///      chain except 31337. Run it with `bash contracts/examples/run-local.sh`.
contract EndToEnd is Script {
    string internal constant ANVIL_MNEMONIC = "test test test test test test test test test test test junk";
    uint256 internal constant ONE = 1_000_000; // 1 token, 6 decimals

    ExampleToken internal token;
    PayeeRegistry internal registry;
    AllowanceVault internal vault;

    uint256 internal ownerKey;
    uint256 internal agentKey;
    uint256 internal payeeKey;
    address internal owner;
    address internal agent;
    address internal payee;

    bytes32 internal nameHash = keccak256(bytes("acme data ltd")); // already normalised, see INTERFACES.md section 6

    function run() external {
        require(block.chainid == 31337, "local anvil only");
        uint256 deployerKey = vm.deriveKey(ANVIL_MNEMONIC, 0);
        ownerKey = vm.deriveKey(ANVIL_MNEMONIC, 1);
        agentKey = vm.deriveKey(ANVIL_MNEMONIC, 2);
        payeeKey = vm.deriveKey(ANVIL_MNEMONIC, 3);
        owner = vm.addr(ownerKey);
        agent = vm.addr(agentKey);
        payee = vm.addr(payeeKey);

        console.log("== 1. Deploy (token, registry, vault)");
        vm.startBroadcast(deployerKey);
        token = new ExampleToken();
        registry = new PayeeRegistry();
        vault = new AllowanceVault(address(token), address(registry));
        vm.stopBroadcast();
        console.log("vault", address(vault));

        console.log("== 2. The payee registers its name");
        vm.broadcast(payeeKey);
        registry.register(nameHash, "Acme Data Ltd");

        console.log("== 3. Owner funds the vault and sets the agent's rules");
        vm.startBroadcast(ownerKey);
        token.mint(owner, 5 * ONE);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(5 * ONE);
        // daily budget 3, cap 1 per payment, anything above 0.50 waits for the owner, valid for one day
        vault.setAgent(agent, IAllowanceVault.Rules(uint128(3 * ONE), uint128(1 * ONE), uint128(ONE / 2), uint64(block.timestamp + 1 days)));
        vault.setPayeeAllowed(agent, payee, true);
        vm.stopBroadcast();
        console.log("vault balance", vault.balanceOf(owner));

        console.log("== 4. The agent pays");
        _pay("small payment (0.10)", ONE / 10, "k1", nameHash);
        bytes32 pending = _pay("above the approval threshold (0.80)", (ONE * 8) / 10, "k2", nameHash);
        _pay("above the per payment cap (1.50)", (ONE * 15) / 10, "k3", nameHash);
        _pay("corrected retry of k3 (0.30), same key", (ONE * 3) / 10, "k3", nameHash);
        _pay("same key again (duplicate)", (ONE * 3) / 10, "k3", nameHash);
        _pay("name that nobody registered", ONE / 10, "k4", keccak256(bytes("unknown co")));

        console.log("== 5. Owner approves the waiting payment");
        vm.broadcast(ownerKey);
        vault.approvePayment(pending);

        console.log("== 6. Result");
        console.log("payee received", token.balanceOf(payee));
        console.log("vault balance ", vault.balanceOf(owner));
        console.log("spent today   ", vault.spentToday(owner, agent));
        IAllowanceVault.Receipt memory r = vault.getReceipt(pending);
        console.log("approved receipt status (1 = Executed)", uint8(r.status));
    }

    function _pay(string memory label, uint256 amount, string memory key, bytes32 name) internal returns (bytes32 id) {
        IAllowanceVault.PaymentRequest memory req = IAllowanceVault.PaymentRequest({
            owner: owner,
            payee: payee,
            amount: uint128(amount),
            payeeNameHash: name,
            invoiceId: keccak256("invoice-1"),
            reasonHash: keccak256("buying the weekly market brief"),
            idempotencyKey: keccak256(bytes(key))
        });
        // previewPay is a free read: it answers without sending a transaction.
        (IAllowanceVault.PaymentStatus pStatus, IAllowanceVault.BlockReason pReason) = vault.previewPay(agent, req);
        vm.broadcast(agentKey);
        IAllowanceVault.PaymentStatus s;
        IAllowanceVault.BlockReason r;
        (id, s, r) = vault.pay(req);
        console.log(label);
        console.log("   preview:", _status(pStatus), _reason(pReason));
        console.log("   result: ", _status(s), _reason(r));
    }

    function _status(IAllowanceVault.PaymentStatus s) internal pure returns (string memory) {
        if (s == IAllowanceVault.PaymentStatus.Executed) return "Executed (tokens moved)";
        if (s == IAllowanceVault.PaymentStatus.Pending) return "Pending (waits for owner)";
        if (s == IAllowanceVault.PaymentStatus.Rejected) return "Rejected";
        return "None (blocked)";
    }

    function _reason(IAllowanceVault.BlockReason r) internal pure returns (string memory) {
        if (r == IAllowanceVault.BlockReason.None) return "";
        if (r == IAllowanceVault.BlockReason.AgentRevoked) return "AgentRevoked";
        if (r == IAllowanceVault.BlockReason.AgentExpired) return "AgentExpired";
        if (r == IAllowanceVault.BlockReason.AmountZero) return "AmountZero";
        if (r == IAllowanceVault.BlockReason.DuplicateKey) return "DuplicateKey";
        if (r == IAllowanceVault.BlockReason.PayeeNotAllowed) return "PayeeNotAllowed";
        if (r == IAllowanceVault.BlockReason.PayeeNotRegistered) return "PayeeNotRegistered";
        if (r == IAllowanceVault.BlockReason.PayeeNameMismatch) return "PayeeNameMismatch";
        if (r == IAllowanceVault.BlockReason.ExceedsPerPaymentCap) return "ExceedsPerPaymentCap";
        if (r == IAllowanceVault.BlockReason.ExceedsDailyBudget) return "ExceedsDailyBudget";
        return "InsufficientBalance";
    }
}
