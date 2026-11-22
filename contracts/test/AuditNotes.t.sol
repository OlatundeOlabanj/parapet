// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev Documents four behaviours found in the self audit (contracts/AUDIT_NOTES.md). None is a bug against
///      the frozen interface, each is a limit worth knowing before a real deploy. If one of these tests starts
///      failing, the contract behaviour changed on purpose and AUDIT_NOTES.md must change with it.
contract AuditNotesTest is VaultBase {
    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    /// Approval does not look at the allowlist again. The owner removed the payee after the payment was queued,
    /// approving still pays that payee. The owner's approval is read as the final word.
    function test_audit_approveIgnoresAllowlistChangedAfterQueueing() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 30 * ONE, "paid although the payee is no longer allowed");
    }

    /// Approval does not look at the registry again. The name moved to another address after queueing,
    /// the money still goes to the address that was checked when the payment was queued.
    function test_audit_approveIgnoresRegistryChangedAfterQueueing() public {
        bytes32 id = _queue(30 * ONE, 1);
        address newHolder = address(0x7777);
        vm.prank(payee);
        reg.transferName(ACME, newHolder);
        assertEq(reg.payeeOf(ACME), newHolder, "the name now belongs to someone else");
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE, "paid the old holder");
        assertEq(tok.balanceOf(newHolder), 0);
    }

    /// A queued payment never expires. A year later the owner can still approve it (the agent is not revoked,
    /// and expiry is deliberately not re-checked at approval).
    function test_audit_pendingPaymentNeverExpires() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 400 days);
        (IAllowanceVault.Rules memory r,,) = vault.getAgent(owner, agent);
        assertLt(r.expiry, block.timestamp, "the agent's own expiry is long past");
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    /// displayName in the registry is advisory. Anyone can register an unrelated hash under a name that looks like
    /// someone else's. Only the hash is ever compared, so a UI must never show displayName as proof of identity.
    function test_audit_registryDisplayNameIsNotBoundToTheHash() public {
        bytes32 otherHash = keccak256("some completely different name");
        vm.prank(stranger);
        reg.register(otherHash, "Acme Data Ltd");
        assertEq(reg.payeeOf(otherHash), stranger);
        assertEq(reg.payeeOf(ACME), payee, "the real name is untouched");
        // The vault compares hashes, so the lookalike display name buys the stranger nothing on its own.
        vm.prank(owner);
        vault.setPayeeAllowed(agent, stranger, true);
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(9));
        req.payee = stranger;
        (IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.previewPay(agent, req);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.PayeeNameMismatch), "ACME still points at the real payee");
    }
}
