// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";
import {MockToggleRegistry} from "./mocks/MockToggleRegistry.sol";

/// @dev T1.14, INTERFACES 1.6: approvePayment reverts ApprovalExpired after APPROVAL_WINDOW (24 hours) and re-checks the
///      allowlist and the registry at approval time. Rejecting is never blocked.
contract ApprovalHardeningTest is VaultBase {
    IAllowanceVault.BlockReason internal constant NOT_ALLOWED = IAllowanceVault.BlockReason.PayeeNotAllowed;

    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    function _blocked(IAllowanceVault.BlockReason r) internal {
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, r));
    }

    function _status(bytes32 id) internal view returns (IAllowanceVault.PaymentStatus) {
        return vault.getReceipt(id).status;
    }

    // ------------------------------------------------------------ the window

    function test_window_isTwentyFourHours() public view {
        assertEq(vault.APPROVAL_WINDOW(), 24 hours);
        assertEq(vault.APPROVAL_WINDOW(), 86_400);
        assertEq(IAllowanceVault(address(vault)).APPROVAL_WINDOW(), 24 hours, "also through the interface");
    }

    function test_window_oneSecondInside_approves() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours - 1);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_window_exactlyAtTheEnd_approves() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours); // createdAt + APPROVAL_WINDOW, not past it
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_window_oneSecondAfter_reverts_ApprovalExpired() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending), "an expired receipt stays Pending until rejected");
        assertEq(vault.balanceOf(owner), 500 * ONE);
        assertEq(vault.spentToday(owner, agent), 0);
    }

    function test_window_isCountedFromCreatedAt_notFromTheDay() public {
        // Queued one second before midnight UTC: the window runs into the next day, the budget day does not matter.
        vm.warp(dayStart + 1 days - 1);
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(dayStart + 1 days - 1 + 24 hours);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_window_longAfter_reverts_ApprovalExpired() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 400 days);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(id);
    }

    function test_window_eachReceiptHasItsOwnClock() public {
        bytes32 first = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 20 hours);
        bytes32 second = _queue(30 * ONE, 2);
        vm.warp(block.timestamp + 6 hours); // first is 26 hours old, second 6 hours
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(first);
        vault.approvePayment(second);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function testFuzz_window_approvesIffInsideTheWindow(uint32 elapsed) public {
        bytes32 id = _queue(30 * ONE, 1);
        uint256 t = bound(elapsed, 0, 3 days);
        vm.warp(block.timestamp + t);
        vm.prank(owner);
        if (t > 24 hours) {
            vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
            vault.approvePayment(id);
            assertEq(tok.balanceOf(payee), 0);
        } else {
            vault.approvePayment(id);
            assertEq(tok.balanceOf(payee), 30 * ONE);
        }
    }

    // ------------------------------------------------------------ rejecting is never blocked

    function test_reject_afterTheWindow_works() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
    }

    function test_reject_worksWhateverElseIsWrong() public {
        // Window passed, agent revoked, payee removed from the allowlist, name moved, owner emptied the vault.
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 5 days);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vault.setPayeeAllowed(agent, payee, false);
        vault.withdraw(500 * ONE);
        vm.stopPrank();
        vm.prank(payee);
        reg.transferName(ACME, address(0x7777));
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
    }

    function test_reject_onlyOnPending_unchanged() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.rejectPayment(id);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ the allowlist is re-checked

    function test_allowlist_removed_reverts_PayeeNotAllowed_andNothingMoves() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        _blocked(NOT_ALLOWED);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 0);
        assertEq(vault.spentToday(owner, agent), 0);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_allowlist_putBack_thenApprovalWorks() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        _blocked(NOT_ALLOWED);
        vault.approvePayment(id);
        vault.setPayeeAllowed(agent, payee, true);
        vault.approvePayment(id);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_allowlist_isPerAgent_anotherAgentsListDoesNotCount() public {
        address agent2 = address(0xA2);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setAgent(agent2, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        vault.setPayeeAllowed(agent2, payee, true);
        vault.setPayeeAllowed(agent, payee, false); // the payment belongs to `agent`
        _blocked(NOT_ALLOWED);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ the registry is re-checked

    function test_registry_nameMoved_reverts_PayeeNameMismatch() public {
        bytes32 id = _queue(30 * ONE, 1);
        address newHolder = address(0x7777);
        vm.prank(payee);
        reg.transferName(ACME, newHolder);
        vm.prank(owner);
        _blocked(IAllowanceVault.BlockReason.PayeeNameMismatch);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0);
        assertEq(tok.balanceOf(newHolder), 0);
    }

    function test_registry_nameMovedBack_thenApprovalWorks() public {
        bytes32 id = _queue(30 * ONE, 1);
        address newHolder = address(0x7777);
        vm.prank(payee);
        reg.transferName(ACME, newHolder);
        vm.prank(newHolder);
        reg.transferName(ACME, payee);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_registry_recordGone_reverts_PayeeNotRegistered() public {
        // The real registry cannot delete a record, so use one whose answer the test controls.
        MockToggleRegistry mock = new MockToggleRegistry();
        AllowanceVault v2 = new AllowanceVault(address(tok), address(mock));
        vm.startPrank(owner);
        tok.approve(address(v2), type(uint256).max);
        v2.deposit(100 * ONE);
        v2.setAgent(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        v2.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();
        vm.prank(agent);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = v2.pay(_req(30 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));

        mock.set(IPayeeRegistry.PayeeStatus.NoRecord);
        vm.prank(owner);
        _blocked(IAllowanceVault.BlockReason.PayeeNotRegistered);
        v2.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0);

        mock.set(IPayeeRegistry.PayeeStatus.Match);
        vm.prank(owner);
        v2.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    // ------------------------------------------------------------ order of the approval checks

    function test_order_expiredComesBeforeEverything() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 2 days);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vault.setPayeeAllowed(agent, payee, false);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    function test_order_revokedBeforePayeeChecks() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        vault.revokeAgent(agent);
        _blocked(IAllowanceVault.BlockReason.AgentRevoked);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    function test_order_allowlistBeforeRegistry() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(payee);
        reg.transferName(ACME, address(0x7777));
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        _blocked(NOT_ALLOWED);
        vault.approvePayment(id);
        vm.stopPrank();
    }

    function test_order_registryBeforeBudgetAndBalance() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        bytes32 c = _queue(CAP, 3);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b); // budget (100) is used up now
        vault.withdraw(vault.balanceOf(owner)); // and the balance is gone
        vm.stopPrank();
        vm.prank(payee);
        reg.transferName(ACME, address(0x7777));
        vm.prank(owner);
        _blocked(IAllowanceVault.BlockReason.PayeeNameMismatch); // not ExceedsDailyBudget, not InsufficientBalance
        vault.approvePayment(c);
    }

    function test_order_budgetStillComesBeforeBalance() public {
        bytes32 a = _queue(CAP, 1);
        bytes32 b = _queue(CAP, 2);
        bytes32 c = _queue(CAP, 3);
        vm.startPrank(owner);
        vault.approvePayment(a);
        vault.approvePayment(b);
        vault.withdraw(vault.balanceOf(owner));
        _blocked(IAllowanceVault.BlockReason.ExceedsDailyBudget);
        vault.approvePayment(c);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ what did not change

    function test_unchanged_agentExpiryAndCapNotRechecked() public {
        bytes32 id = _queue(40 * ONE, 1);
        vm.startPrank(owner);
        vault.updateRules(agent, _rules(DAILY, 30 * uint128(ONE), THRESHOLD, uint64(block.timestamp + 1 hours)));
        vm.stopPrank();
        vm.warp(block.timestamp + 2 hours); // agent expired and the cap is now below the amount, still inside the window
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 40 * ONE);
    }

    function test_unchanged_payStillWorksAndQueuesAsBefore() public {
        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = vault.pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        bytes32 id = _queue(30 * ONE, 2);
        assertEq(vault.getReceipt(id).createdAt, uint64(block.timestamp));
    }
}
