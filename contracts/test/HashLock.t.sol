// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VmSafe} from "forge-std/Vm.sol";
import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev T1.15, INTERFACES 1.8 (reworked 27 Nov after an independent review): the opt-in hash lock.
///      Codes are a keccak chain, c(i+1) = H(c(i)), anchor = c(n). setHashLock needs the proof c(n-1), which becomes the head.
///      Usable codes are c(n-2) down to c(1). c(0) is reserved for the next setHashLock.
///      While a lock is on, the owner key alone can only deposit, reject, revoke an agent and remove a payee.
contract HashLockTest is VaultBase {
    event HashLockSet(address indexed owner, bytes32 anchor, uint32 length, uint128 threshold);
    event HashLockUsed(address indexed owner, bytes32 indexed receiptId, uint32 remaining);

    bytes32 internal constant SECRET = keccak256("tester secret");
    uint128 internal constant LOCK_AT = uint128(20 * ONE);
    uint32 internal constant N = 6; // codes in the default chain: 1 proof + 4 usable + 1 reserved

    function _h(address vaultAddr, address who, bytes32 x) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("parapet-hashlock-v1", block.chainid, vaultAddr, who, x));
    }

    /// @dev c[0] = secret, c[i+1] = H(c[i]). The anchor is c[n].
    function _chainFor(bytes32 secret, address vaultAddr, address who, uint256 n) internal view returns (bytes32[] memory c) {
        c = new bytes32[](n + 1);
        c[0] = secret;
        for (uint256 i = 0; i < n; i++) c[i + 1] = _h(vaultAddr, who, c[i]);
    }

    function _chain(address who, uint256 n) internal view returns (bytes32[] memory) {
        return _chainFor(SECRET, address(vault), who, n);
    }

    function _lockWith(bytes32[] memory c, uint128 threshold) internal {
        uint32 n = uint32(c.length - 1);
        vm.prank(owner);
        vault.setHashLock(c[n], n, threshold, bytes32(0), c[n - 1]);
    }

    function _lock(uint32 n, uint128 threshold) internal returns (bytes32[] memory c) {
        c = _chain(owner, n);
        _lockWith(c, threshold);
    }

    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    /// @dev Commit step for a code and one exact action, then let the commitment age. Called before the owner's reveal.
    function _cm(bytes32 code, bytes32 action) internal {
        bytes32 cm = vault.commitmentFor(owner, code, action);
        uint256 age = vault.COMMIT_MIN_AGE();
        (VmSafe.CallerMode mode,,) = vm.readCallers();
        if (mode == VmSafe.CallerMode.RecurrentPrank) {
            vault.commitCode(cm); // already pranking as the owner
        } else {
            vm.prank(owner);
            vault.commitCode(cm);
        }
        vm.roll(block.number + age);
    }

    function _head() internal view returns (bytes32 h) {
        (h,,) = vault.hashLockOf(owner);
    }

    function _left() internal view returns (uint32 r) {
        (, r,) = vault.hashLockOf(owner);
    }

    function _rl() internal view returns (IAllowanceVault.Rules memory) {
        return _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days));
    }

    // ------------------------------------------------------------ shared vector with the SDK (sdk/test/hashlock.test.js)

    function test_vector_matchesSdk() public view {
        address v = address(uint160(0xBEEF));
        address o = address(uint160(0xA11CE));
        bytes32 c0 = bytes32(uint256(1));
        bytes32 c1 = keccak256(abi.encodePacked("parapet-hashlock-v1", uint256(31337), v, o, c0));
        bytes32 c2 = keccak256(abi.encodePacked("parapet-hashlock-v1", uint256(31337), v, o, c1));
        bytes32 c3 = keccak256(abi.encodePacked("parapet-hashlock-v1", uint256(31337), v, o, c2));
        assertEq(c1, 0x98ee7c7ee5bb6709199e3ecc73372b8d336f44df4b1d7739aaf2c7a74fe06f8a);
        assertEq(c2, 0x757be34d7aca68ffde2426ea55f7bb67efe198c8e457cb6b39777c7e65c7fb9d);
        assertEq(c3, 0xd3191cd60422d8d5850d6762db907b23a7e0a0d89cc76bf741ffac98ea14b3f5);
    }

    // ------------------------------------------------------------ setting

    function test_noLockByDefault() public view {
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, bytes32(0));
        assertEq(r, 0);
        assertEq(t, 0);
    }

    function test_set_proofBecomesHead_usableIsLengthMinusTwo_andEmits() public {
        bytes32[] memory c = _chain(owner, N);
        vm.expectEmit(true, false, false, true, address(vault));
        emit HashLockSet(owner, c[N], N, LOCK_AT);
        _lockWith(c, LOCK_AT);
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, c[N - 1], "the proof is the head");
        assertEq(r, N - 2, "one for the proof, one reserved");
        assertEq(t, LOCK_AT);
    }

    function test_set_lengthBounds() public {
        bytes32[] memory c2 = _chain(owner, 2);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.InvalidHashLock.selector);
        vault.setHashLock(c2[2], 2, LOCK_AT, bytes32(0), c2[1]);
        vm.stopPrank();
        bytes32[] memory c3 = _chain(owner, 3);
        _lockWith(c3, LOCK_AT);
        assertEq(_left(), 1, "length 3 leaves one usable code");
        bytes32[] memory big = _chain(stranger, 1001);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.InvalidHashLock.selector);
        vault.setHashLock(big[1001], 1001, LOCK_AT, bytes32(0), big[1000]);
        bytes32[] memory ok = _chain(stranger, 1000);
        vm.prank(stranger);
        vault.setHashLock(ok[1000], 1000, LOCK_AT, bytes32(0), ok[999]);
        (, uint32 r,) = vault.hashLockOf(stranger);
        assertEq(r, 998);
    }

    function test_set_wrongProof_reverts_BadHashProof() public {
        bytes32[] memory c = _chain(owner, N);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashProof.selector);
        vault.setHashLock(c[N], N, LOCK_AT, bytes32(0), keccak256("not the proof"));
        assertEq(_head(), bytes32(0));
    }

    function test_set_zeroProof_reverts_BadHashProof() public {
        // a zero proof would set head 0, which means "no lock", while writing a threshold and a count
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashProof.selector);
        vault.setHashLock(keccak256(abi.encodePacked("parapet-hashlock-v1", block.chainid, address(vault), owner, bytes32(0))), N, LOCK_AT, bytes32(0), bytes32(0));
        assertEq(_head(), bytes32(0));
    }

    function test_set_chainDerivedForAnotherOwnerOrVault_isCaughtAtSetTime() public {
        // the SDK derived the chain with the wrong owner: the old design accepted it and the owner was locked out
        bytes32[] memory wrongOwner = _chainFor(SECRET, address(vault), stranger, N);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashProof.selector);
        vault.setHashLock(wrongOwner[N], N, LOCK_AT, bytes32(0), wrongOwner[N - 1]);
        bytes32[] memory wrongVault = _chainFor(SECRET, address(0xDEAD), owner, N);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashProof.selector);
        vault.setHashLock(wrongVault[N], N, LOCK_AT, bytes32(0), wrongVault[N - 1]);
    }

    function test_set_isPerOwner() public {
        _lock(N, LOCK_AT);
        (bytes32 h,,) = vault.hashLockOf(stranger);
        assertEq(h, bytes32(0));
    }

    function test_replace_withoutCode_reverts() public {
        _lock(N, LOCK_AT);
        bytes32[] memory other = _chainFor(keccak256("attacker"), address(vault), owner, 5);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(other[5], 5, 0, bytes32(0), other[4]);
        _cm(keccak256("guess"), vault.actionSetHashLock(other[5], 5, 0, other[4]));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(other[5], 5, 0, keccak256("guess"), other[4]);
        vm.stopPrank();
        assertEq(_left(), N - 2, "unchanged");
    }

    function test_replace_withCode_works_andDoesNotCountAsUse() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32[] memory other = _chainFor(keccak256("second secret"), address(vault), owner, 8);
        _cm(c[N - 2], vault.actionSetHashLock(other[8], 8, 5 * uint128(ONE), other[7]));
        vm.prank(owner);
        vault.setHashLock(other[8], 8, 5 * uint128(ONE), c[N - 2], other[7]);
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, other[7]);
        assertEq(r, 6);
        assertEq(t, 5 * uint128(ONE));
    }

    function test_disable_needsCode_andThenEverythingIsFreeAgain() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0), bytes32(0));
        _cm(c[N - 2], vault.actionSetHashLock(bytes32(0), 0, 0, bytes32(0)));
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, c[N - 2], bytes32(0));
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, bytes32(0));
        assertEq(r, 0);
        assertEq(t, 0);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePayment(id);
        vault.withdraw(1 * ONE);
        vault.setAgent(address(0xA6E48), _rl());
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_disable_whenNoLock_isHarmless() public {
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0), bytes32(0));
        assertEq(_head(), bytes32(0));
    }

    function test_anchorReuse_reverts_AnchorReused() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionSetHashLock(bytes32(0), 0, 0, bytes32(0)));
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, c[N - 2], bytes32(0)); // disable
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.AnchorReused.selector);
        vault.setHashLock(c[N], N, LOCK_AT, bytes32(0), c[N - 1]); // the same chain again
    }

    function test_anchorReuse_replacingWithTheSameChainIsRefused() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionSetHashLock(c[N], N, LOCK_AT, c[N - 1]));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.AnchorReused.selector);
        vault.setHashLock(c[N], N, LOCK_AT, c[N - 2], c[N - 1]);
    }

    // ------------------------------------------------------------ approving

    function test_approve_largeWithoutCode_reverts_HashLockRequired() public {
        _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0, "nothing moved");
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_approve_validCode_pays_andAdvances() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(c[N - 2], vault.actionApprove(id));
        vm.expectEmit(true, true, false, true, address(vault));
        emit HashLockUsed(owner, id, N - 3);
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[N - 2]);
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(_head(), c[N - 2]);
        assertEq(_left(), N - 3);
    }

    function test_approve_wrongReplayedSkippedAndOldCodes_revert() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id1 = _queue(30 * ONE, 1);
        bytes32 id2 = _queue(30 * ONE, 2);
        vm.startPrank(owner);
        _cm(keccak256("wrong"), vault.actionApprove(id1));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id1, keccak256("wrong"));
        _cm(c[N - 3], vault.actionApprove(id1));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id1, c[N - 3]); // skipped ahead
        _cm(c[N - 2], vault.actionApprove(id1));
        vault.approvePaymentWithCode(id1, c[N - 2]);
        _cm(c[N - 2], vault.actionApprove(id2));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id2, c[N - 2]); // replay
        _cm(c[N - 1], vault.actionApprove(id2));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id2, c[N - 1]); // the proof, already public
        _cm(c[N - 3], vault.actionApprove(id2));
        vault.approvePaymentWithCode(id2, c[N - 3]);
        vm.stopPrank();
    }

    function test_approve_codeIsBoundToOwnerVaultAndChain() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32[] memory other = _chainFor(SECRET, address(vault), stranger, N);
        assertTrue(other[N - 2] != c[N - 2]);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(other[N - 2], vault.actionApprove(id));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, other[N - 2]);
        // a code derived for another chain id does not step to this head
        bytes32 foreign = keccak256(abi.encodePacked("parapet-hashlock-v1", uint256(1), address(vault), owner, c[N - 3]));
        _cm(foreign, vault.actionApprove(id));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, foreign);
    }

    function test_approve_threshold_exactAndBelow() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 below = _queue(20 * ONE + 1, 1); // above the agent's threshold of 20 so it queues, lock asks at or above 20
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(below);
        // lock threshold above the payment: free
        _cm(c[N - 2], vault.actionApprove(below));
        vm.prank(owner);
        vault.approvePaymentWithCode(below, c[N - 2]);
        // set a higher lock threshold through the lock, then an approval under it needs no code
        bytes32[] memory d = _chainFor(keccak256("d"), address(vault), owner, 6);
        _cm(c[N - 3], vault.actionSetHashLock(d[6], 6, 40 * uint128(ONE), d[5]));
        vm.prank(owner);
        vault.setHashLock(d[6], 6, 40 * uint128(ONE), c[N - 3], d[5]);
        bytes32 mid = _queue(30 * ONE, 2);
        vm.prank(owner);
        vault.approvePayment(mid);
        assertEq(tok.balanceOf(payee), 20 * ONE + 1 + 30 * ONE);
    }

    function test_approve_thresholdZero_everyApprovalNeedsACode() public {
        _lock(N, 0);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
    }

    function test_reject_neverNeedsACode() public {
        _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Rejected));
        assertEq(_left(), N - 2);
    }

    function test_withCode_onlyTheOwnerOfTheReceipt() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(c[N - 2], vault.actionApprove(id));
        vm.prank(agent);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, c[N - 2]);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, c[N - 2]);
    }

    function test_withCode_noLock_reverts() public {
        bytes32 id = _queue(30 * ONE, 1);
        _cm(keccak256("x"), vault.actionApprove(id));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.approvePaymentWithCode(id, keccak256("x"));
    }

    function test_notPending_reportedBeforeLock() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        _cm(c[N - 2], vault.actionApprove(id));
        vault.approvePaymentWithCode(id, c[N - 2]);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePayment(id);
        _cm(c[N - 3], vault.actionApprove(id));
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePaymentWithCode(id, c[N - 3]);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ a failed call never burns a code

    function test_expiredApproval_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours + 1);
        _cm(c[N - 2], vault.actionApprove(id));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePaymentWithCode(id, c[N - 2]);
        assertEq(_left(), N - 2);
        assertEq(_head(), c[N - 1]);
    }

    function test_recheckFailure_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false); // tightening is free
        _cm(c[N - 2], vault.actionApprove(id));
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNotAllowed));
        vault.approvePaymentWithCode(id, c[N - 2]);
        vm.stopPrank();
        assertEq(_left(), N - 2, "code kept");
    }

    function test_revokedAgent_approvalBlocked_codeKept() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.revokeAgent(agent); // free
        _cm(c[N - 2], vault.actionApprove(id));
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.AgentRevoked));
        vault.approvePaymentWithCode(id, c[N - 2]);
        vm.stopPrank();
        assertEq(_left(), N - 2);
    }

    function test_withdrawTooMuch_withCode_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionWithdraw(501 * ONE));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdrawWithCode(501 * ONE, c[N - 2]);
        assertEq(_left(), N - 2);
    }

    function test_setAgentInvalidRules_withCode_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionSetAgent(address(0xA6E48), _rules(DAILY, 0, 0, uint64(block.timestamp + 1 days))));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgentWithCode(address(0xA6E48), _rules(DAILY, 0, 0, uint64(block.timestamp + 1 days)), c[N - 2]);
        assertEq(_left(), N - 2);
    }

    // ------------------------------------------------------------ withdrawing: with a lock on, always a code

    function test_withdraw_anyAmountWithoutCode_reverts_whileLocked() public {
        _lock(N, LOCK_AT);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(1);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(0);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(500 * ONE);
        vm.stopPrank();
        assertEq(tok.balanceOf(owner), 500 * ONE);
    }

    function test_withdrawWithCode_works_andEmitsReceiptZero() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionWithdraw(100 * ONE));
        vm.expectEmit(true, true, false, true, address(vault));
        emit HashLockUsed(owner, bytes32(0), N - 3);
        vm.prank(owner);
        vault.withdrawWithCode(100 * ONE, c[N - 2]);
        assertEq(tok.balanceOf(owner), 600 * ONE);
        assertEq(vault.balanceOf(owner), 400 * ONE);
    }

    function test_withdrawWithCode_noLock_reverts() public {
        _cm(keccak256("x"), vault.actionWithdraw(1));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.withdrawWithCode(1, keccak256("x"));
    }

    function test_withdrawWithCode_onlyOwnersOwnLock() public {
        _lock(N, LOCK_AT);
        _cm(keccak256("x"), vault.actionWithdraw(1));
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector); // the stranger has no lock
        vault.withdrawWithCode(1, keccak256("x"));
    }

    // ------------------------------------------------------------ the review's attacks (owner key only, lock on)

    /// @dev Finding 1 of the independent review: a new agent with huge limits could pay at once, no code.
    function test_attack_newAgentWithHugeLimits_isRefused() public {
        _lock(N, LOCK_AT);
        address evilAgent = address(0xE711);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setAgent(evilAgent, _rules(uint128(500 * ONE), uint128(500 * ONE), uint128(500 * ONE), uint64(block.timestamp + 30 days)));
        vm.stopPrank();
    }

    function test_attack_loosenExistingAgent_isRefused() public {
        _lock(N, LOCK_AT);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.updateRules(agent, _rules(uint128(500 * ONE), uint128(500 * ONE), uint128(500 * ONE), uint64(block.timestamp + 30 days)));
    }

    function test_attack_allowNewPayee_isRefused_butRemovingIsFree() public {
        _lock(N, LOCK_AT);
        address thief = address(0xBAD);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setPayeeAllowed(agent, thief, true);
        vault.setPayeeAllowed(agent, payee, false);
        vm.stopPrank();
        assertFalse(vault.isPayeeAllowed(owner, agent, payee));
    }

    /// @dev Finding 2: splitting under the threshold. Withdraw has no per call threshold any more.
    function test_attack_splittingSmallWithdrawals_isRefused() public {
        _lock(N, LOCK_AT);
        vm.startPrank(owner);
        for (uint256 i = 0; i < 30; i++) {
            vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
            vault.withdraw(19 * ONE);
        }
        vm.stopPrank();
        assertEq(vault.balanceOf(owner), 500 * ONE);
    }

    function test_withCodeVariants_work_forTheRightOwner() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        address a2 = address(0xA6E48);
        vm.startPrank(owner);
        _cm(c[N - 2], vault.actionSetAgent(a2, _rl()));
        vault.setAgentWithCode(a2, _rl(), c[N - 2]);
        _cm(c[N - 3], vault.actionSetPayeeAllowed(a2, payee, true));
        vault.setPayeeAllowedWithCode(a2, payee, true, c[N - 3]);
        _cm(c[N - 4], vault.actionUpdateRules(a2, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 10 days))));
        vault.updateRulesWithCode(a2, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 10 days)), c[N - 4]);
        vm.stopPrank();
        assertTrue(vault.isPayeeAllowed(owner, a2, payee));
        assertEq(_left(), N - 5);
    }

    function test_withCodeVariants_noLock_revert() public {
        vm.startPrank(owner);
        _cm(keccak256("x"), vault.actionSetAgent(address(0xA6E48), _rl()));
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.setAgentWithCode(address(0xA6E48), _rl(), keccak256("x"));
        _cm(keccak256("x"), vault.actionUpdateRules(agent, _rl()));
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.updateRulesWithCode(agent, _rl(), keccak256("x"));
        _cm(keccak256("x"), vault.actionSetPayeeAllowed(agent, payee, true));
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.setPayeeAllowedWithCode(agent, payee, true, keccak256("x"));
        vm.stopPrank();
    }

    function test_agentsKeepPayingUnderTheirExistingRules_whileLocked() public {
        _lock(N, LOCK_AT);
        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = vault.pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    // ------------------------------------------------------------ the last code is reserved: a lock never switches itself off

    function test_lastCodeReserved_actionsRefused_lockStaysOn() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        vm.startPrank(owner);
        for (uint256 i = 0; i < N - 2; i++) {
            _cm(c[N - 2 - i], vault.actionWithdraw(1 * ONE));
            vault.withdrawWithCode(1 * ONE, c[N - 2 - i]);
        }
        assertEq(_left(), 0);
        _cm(c[0], vault.actionWithdraw(1 * ONE));
        vm.expectRevert(IAllowanceVault.LastCodeReserved.selector);
        vault.withdrawWithCode(1 * ONE, c[0]);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(1 * ONE);
        vm.stopPrank();
        assertTrue(_head() != bytes32(0), "still on");
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
    }

    function test_lastCode_rotatesTheLock_thenActionsWorkAgain() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        vm.startPrank(owner);
        for (uint256 i = 0; i < N - 2; i++) {
            _cm(c[N - 2 - i], vault.actionWithdraw(1 * ONE));
            vault.withdrawWithCode(1 * ONE, c[N - 2 - i]);
        }
        bytes32[] memory d = _chainFor(keccak256("renewed"), address(vault), owner, 10);
        _cm(c[0], vault.actionSetHashLock(d[10], 10, LOCK_AT, d[9]));
        vault.setHashLock(d[10], 10, LOCK_AT, c[0], d[9]);
        assertEq(_left(), 8);
        _cm(d[8], vault.actionWithdraw(1 * ONE));
        vault.withdrawWithCode(1 * ONE, d[8]);
        vm.stopPrank();
    }

    function test_attack_afterAllCodesUsed_attackerCannotEmptyOrRelock() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        vm.startPrank(owner);
        for (uint256 i = 0; i < N - 2; i++) {
            _cm(c[N - 2 - i], vault.actionWithdraw(1 * ONE));
            vault.withdrawWithCode(1 * ONE, c[N - 2 - i]);
        }
        bytes32[] memory evil = _chainFor(keccak256("evil"), address(vault), owner, 5);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(evil[5], 5, 0, bytes32(0), evil[4]);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(400 * ONE);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ honest limits, written as tests

    // ------------------------------------------------------------ commit and reveal (fix for the mempool front-running limit)

    /// @dev Before the fix a code shown in the mempool could be used first by anyone holding the owner key, for any
    ///      action. Now every reveal needs a commitment for that exact code and action, made at least COMMIT_MIN_AGE
    ///      blocks earlier. The key holder has none for his own action.
    function test_fix_codeCopiedFromTheMempool_isUseless_withoutACommit() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(c[N - 2], vault.actionApprove(id)); // the owner's honest commit, aged
        // attacker holds the owner key, sees the code in the owner's pending reveal, and tries to drain first
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("NoCommit()")));
        vault.withdrawWithCode(500 * ONE, c[N - 2]);
        // the owner's reveal then goes through
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[N - 2]);
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(vault.balanceOf(owner), 470 * ONE);
    }

    function test_fix_attackerCommitsAfterSeeingTheCode_isTooYoung_thenTooLate() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(c[N - 2], vault.actionApprove(id));
        // attacker sees the code now and commits his own action in this block
        bytes32 evil = vault.commitmentFor(owner, c[N - 2], vault.actionWithdraw(500 * ONE));
        vm.prank(owner);
        vault.commitCode(evil);
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("CommitTooYoung()")));
        vault.withdrawWithCode(500 * ONE, c[N - 2]);
        // the owner's reveal is mined first and spends the code
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[N - 2]);
        // after the wait the attacker's commit is old enough, but the code is already spent
        vm.roll(block.number + vault.COMMIT_MIN_AGE());
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.withdrawWithCode(500 * ONE, c[N - 2]);
        assertEq(vault.balanceOf(owner), 470 * ONE);
    }

    function test_fix_commitmentIsBoundToOneExactAction() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        _cm(c[N - 2], vault.actionWithdraw(1 * ONE));
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("NoCommit()")));
        vault.withdrawWithCode(2 * ONE, c[N - 2]); // other amount
        vm.prank(owner);
        vault.withdrawWithCode(1 * ONE, c[N - 2]); // the committed one
        assertEq(vault.balanceOf(owner), 499 * ONE);
    }

    function test_fix_commitmentAge_boundary() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 cm = vault.commitmentFor(owner, c[N - 2], vault.actionWithdraw(1 * ONE));
        vm.prank(owner);
        vault.commitCode(cm);
        uint256 at = block.number;
        vm.roll(at + vault.COMMIT_MIN_AGE() - 1);
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("CommitTooYoung()")));
        vault.withdrawWithCode(1 * ONE, c[N - 2]);
        vm.roll(at + vault.COMMIT_MIN_AGE());
        vm.prank(owner);
        vault.withdrawWithCode(1 * ONE, c[N - 2]);
    }

    function test_fix_commitIsSpent_andCannotBeMadeTwice() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 cm = vault.commitmentFor(owner, c[N - 2], vault.actionWithdraw(1 * ONE));
        vm.prank(owner);
        vault.commitCode(cm);
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("AlreadyCommitted()")));
        vault.commitCode(cm);
        vm.roll(block.number + vault.COMMIT_MIN_AGE());
        vm.prank(owner);
        vault.withdrawWithCode(1 * ONE, c[N - 2]);
        assertEq(vault.commitBlock(owner, cm), 0);
    }

    function test_fix_replacingTheLock_needsItsOwnCommit() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        _cm(c[N - 2], vault.actionApprove(id));
        bytes32[] memory evil = _chainFor(keccak256("evil"), address(vault), owner, 5);
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("NoCommit()")));
        vault.setHashLock(evil[5], 5, 0, c[N - 2], evil[4]); // lock takeover with the copied code
        assertEq(_head(), c[N - 1]);
    }

    function test_fix_aCommitFromSomeoneElseIsNotMine() public {
        bytes32[] memory c = _lock(N, LOCK_AT);
        bytes32 cm = vault.commitmentFor(owner, c[N - 2], vault.actionWithdraw(1 * ONE));
        vm.prank(stranger);
        vault.commitCode(cm); // stored under the stranger, not the owner
        vm.roll(block.number + vault.COMMIT_MIN_AGE());
        vm.prank(owner);
        vm.expectRevert(bytes4(keccak256("NoCommit()")));
        vault.withdrawWithCode(1 * ONE, c[N - 2]);
    }

    function test_honestLimit_agentPaymentsBelowTheirOwnApprovalThresholdAreNotGated() public {
        _lock(N, LOCK_AT);
        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = vault.pay(_req(20 * ONE, _key(7))); // equal to the agent's threshold: executes
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    // ------------------------------------------------------------ walking a long chain

    function testFuzz_chainWalk(uint8 uses) public {
        uint32 n = 40;
        bytes32[] memory c = _lock(n, LOCK_AT);
        uint256 k = bound(uses, 0, n - 2);
        vm.startPrank(owner);
        for (uint256 i = 0; i < k; i++) {
            _cm(c[n - 2 - i], vault.actionWithdraw(1));
            vault.withdrawWithCode(1, c[n - 2 - i]);
        }
        assertEq(_left(), n - 2 - k);
        assertEq(_head(), k == 0 ? c[n - 1] : c[n - 1 - k]);
        // a code from further along never works
        if (k + 1 < n - 2) {
            _cm(c[n - 2 - k - 1], vault.actionWithdraw(1));
            vm.expectRevert(IAllowanceVault.BadHashCode.selector);
            vault.withdrawWithCode(1, c[n - 2 - k - 1]);
        }
        vm.stopPrank();
    }
}
