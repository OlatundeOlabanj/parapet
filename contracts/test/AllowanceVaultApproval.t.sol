// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev T1.5: approval queue. approvePayment, rejectPayment, ApprovalBlocked.
contract AllowanceVaultApprovalTest is VaultBase {
    event PaymentApproved(bytes32 indexed receiptId, address indexed owner);
    event PaymentRejected(bytes32 indexed receiptId, address indexed owner);
    event PaymentExecuted(
        bytes32 indexed receiptId,
        address indexed owner,
        address indexed agent,
        address payee,
        uint128 amount,
        bytes32 invoiceId,
        bytes32 reasonHash
    );

    // Default rules: threshold 20, so 30 queues. Cap 50, budget 100.

    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    function _status(bytes32 id) internal view returns (IAllowanceVault.PaymentStatus) {
        return vault.getReceipt(id).status;
    }

    function _expectBlocked(IAllowanceVault.BlockReason r) internal {
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, r));
    }

    // ------------------------------------------------------------ approve

    function test_approve_executesAndEmits() public {
        bytes32 id = _queue(30 * ONE, 1);

        vm.expectEmit(true, true, false, false, address(vault));
        emit PaymentApproved(id, owner);
        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentExecuted(id, owner, agent, payee, uint128(30 * ONE), keccak256("invoice-1"), REASON);
        vm.prank(owner);
        vault.approvePayment(id);

        IAllowanceVault.Receipt memory rc = vault.getReceipt(id);
        assertEq(uint8(rc.status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(rc.executedAt, uint64(block.timestamp));
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(vault.balanceOf(owner), 470 * ONE);
        assertEq(vault.spentToday(owner, agent), 30 * ONE, "counts against the budget at approval time");
    }

    function test_approve_budgetCountsOnTheDayOfApproval() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(dayStart + 1 days + 1 hours); // next UTC day
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(vault.spentToday(owner, agent), 30 * ONE);
        vm.warp(dayStart + 12 hours);
        assertEq(vault.spentToday(owner, agent), 0, "nothing was charged to the day it was queued");
    }

    /// The agent's own expiry is not re-checked at approval, the owner is deciding now. Changed in T1.14: the agent
    /// now expires inside the 24 hour approval window, because a payment queued 31 days ago can no longer be approved.
    function test_approve_afterExpiryStillWorks_ownerDecidesNow() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 1 hours)));
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 2 hours);
        (IAllowanceVault.Rules memory r,,) = vault.getAgent(owner, agent);
        assertLt(r.expiry, block.timestamp, "the agent is expired");
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_approve_twoQueuedUpToBudget() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b);
        vm.stopPrank();
        assertEq(vault.spentToday(owner, agent), DAILY);
    }

    // ------------------------------------------------------------ approve is blocked

    function test_approve_afterRevokeFails() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        _expectBlocked(IAllowanceVault.BlockReason.AgentRevoked);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending), "still pending, nothing moved");
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_approve_overBudgetFails() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        bytes32 c = _queue(CAP, 3);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b);
        _expectBlocked(IAllowanceVault.BlockReason.ExceedsDailyBudget);
        vault.approvePayment(c);
        vm.stopPrank();
        assertEq(vault.spentToday(owner, agent), DAILY);
        assertEq(tok.balanceOf(payee), 100 * ONE);
        assertEq(uint8(_status(c)), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_approve_overBudgetThenSucceedsNextDay() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        bytes32 c = _queue(CAP, 3);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b);
        _expectBlocked(IAllowanceVault.BlockReason.ExceedsDailyBudget);
        vault.approvePayment(c);
        vm.warp(dayStart + 1 days);
        vault.approvePayment(c);
        vm.stopPrank();
        assertEq(uint8(_status(c)), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_approve_budgetLoweredAfterQueueingFails() public {
        bytes32 id = _queue(40 * ONE, 1);
        vm.startPrank(owner);
        vault.updateRules(agent, _rules(30 * uint128(ONE), 30 * uint128(ONE), 20 * uint128(ONE), uint64(block.timestamp + 1 days)));
        _expectBlocked(IAllowanceVault.BlockReason.ExceedsDailyBudget);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    function test_approve_lowBalanceFails() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.withdraw(480 * ONE); // 20 left
        _expectBlocked(IAllowanceVault.BlockReason.InsufficientBalance);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_approve_lowBalanceThenTopUpSucceeds() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.withdraw(480 * ONE);
        _expectBlocked(IAllowanceVault.BlockReason.InsufficientBalance);
        vault.approvePayment(id);
        vault.deposit(100 * ONE);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_approve_checkOrder_revokedBeatsBudgetBeatsBalance() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        bytes32 c = _queue(CAP, 3);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b);
        vault.withdraw(vault.balanceOf(owner)); // balance 0
        // Budget exceeded and balance empty: budget reason comes first.
        _expectBlocked(IAllowanceVault.BlockReason.ExceedsDailyBudget);
        vault.approvePayment(c);
        // Revoked beats both.
        vault.revokeAgent(agent);
        _expectBlocked(IAllowanceVault.BlockReason.AgentRevoked);
        vault.approvePayment(c);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ reject

    function test_reject_marksRejectedAndEmits() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.expectEmit(true, true, false, false, address(vault));
        emit PaymentRejected(id, owner);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
        assertEq(tok.balanceOf(payee), 0);
        assertEq(vault.balanceOf(owner), 500 * ONE);
        assertEq(vault.spentToday(owner, agent), 0);
    }

    function test_reject_consumesTheKey() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vault.rejectPayment(id);
        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.pay(_req(30 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.DuplicateKey));
    }

    function test_reject_stillWorksAfterRevoke() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vault.rejectPayment(id);
        vm.stopPrank();
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
    }

    // ------------------------------------------------------------ NotPending and UnknownReceipt

    function test_approve_twiceReverts_NotPending() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 30 * ONE, "paid once");
    }

    function test_approve_afterRejectReverts_NotPending() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.rejectPayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    function test_reject_afterApproveReverts_NotPending() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.rejectPayment(id);
        vm.stopPrank();
    }

    function test_reject_twiceReverts_NotPending() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.rejectPayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.rejectPayment(id);
        vm.stopPrank();
    }

    function test_approve_executedReceiptIsNotPending() public {
        vm.prank(agent);
        (bytes32 id,,) = vault.pay(_req(10 * ONE, _key(1))); // below threshold, executes at once
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePayment(id);
    }

    function test_approve_unknownReceiptReverts() public {
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePayment(keccak256("nothing"));
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.rejectPayment(keccak256("nothing"));
        vm.stopPrank();
    }

    // ------------------------------------------------------------ only the owner of the receipt decides

    function test_approve_otherOwnerCannotApprove() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePayment(id);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_approve_agentCannotApproveItsOwnPayment() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(agent);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePayment(id);
    }

    function test_approve_deployerHasNoPower() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePayment(id); // called by the test contract, which deployed the vault
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.rejectPayment(id);
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_approveNeverExceedsBudget(uint8 n, uint64 seed) public {
        uint256 count = bound(n, 1, 12);
        bytes32[] memory ids = new bytes32[](count);
        for (uint256 i = 0; i < count; i++) {
            uint256 amt = bound(uint256(keccak256(abi.encode(seed, i))), 21 * ONE, CAP); // above threshold, so queued
            ids[i] = _queue(amt, i);
        }
        vm.startPrank(owner);
        for (uint256 i = 0; i < count; i++) {
            try vault.approvePayment(ids[i]) {} catch {}
        }
        vm.stopPrank();
        assertLe(vault.spentToday(owner, agent), DAILY, "never above the daily budget");
        assertEq(tok.balanceOf(payee), vault.spentToday(owner, agent), "tokens out equal budget used");
    }
}
