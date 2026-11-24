// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev Pins four behaviours found in the self audit (contracts/AUDIT_NOTES.md). Three of them were limits when
///      the audit was written and were fixed in T1.14 (approval window and approval re-checks, INTERFACES 1.6): those
///      tests now assert the fixed behaviour. The fourth (registry displayName) is still a limit. If one of these
///      tests starts failing, the contract behaviour changed on purpose and AUDIT_NOTES.md must change with it.
contract AuditNotesTest is VaultBase {
    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    /// Pinned in the audit as "approval ignores the allowlist". Since T1.14 (INTERFACES 1.6) approval re-checks the
    /// allowlist: the owner removed the payee after the payment was queued, so approving reverts and nothing moves.
    function test_audit_approveRevertsWhenPayeeRemovedFromAllowlistAfterQueueing() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNotAllowed));
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 0, "nothing paid to a payee that is no longer allowed");
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Pending), "still pending, the owner can reject");
    }

    /// Pinned in the audit as "approval ignores the registry". Since T1.14 approval re-checks that the registry record
    /// still matches the payee address: the name moved to another address after queueing, so approving reverts.
    function test_audit_approveRevertsWhenRegistryNameMovedAfterQueueing() public {
        bytes32 id = _queue(30 * ONE, 1);
        address newHolder = address(0x7777);
        vm.prank(payee);
        reg.transferName(ACME, newHolder);
        assertEq(reg.payeeOf(ACME), newHolder, "the name now belongs to someone else");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNameMismatch));
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0, "the old holder is not paid");
        assertEq(tok.balanceOf(newHolder), 0, "the new holder was never checked, so it is not paid either");
    }

    /// Pinned in the audit as "a queued payment never expires". Since T1.14 it expires after APPROVAL_WINDOW (24 hours):
    /// a year later approving reverts ApprovalExpired, but the owner can still reject it.
    function test_audit_pendingPaymentExpiresAfterApprovalWindow() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 400 days);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Rejected), "rejecting is never blocked");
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
