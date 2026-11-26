// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev T1.15, INTERFACES 1.8: the opt-in hash lock. Codes are a keccak chain, c(i+1) = H(c(i)), anchor = c(n), used from the end back.
contract HashLockTest is VaultBase {
    event HashLockSet(address indexed owner, bytes32 anchor, uint32 length, uint128 threshold);
    event HashLockUsed(address indexed owner, bytes32 indexed receiptId, uint32 remaining);

    bytes32 internal constant SECRET = keccak256("tester secret");
    uint128 internal constant LOCK_AT = uint128(20 * ONE); // the default rules ask above 20, the lock asks at or above 20

    function _h(address vaultAddr, address who, bytes32 x) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("parapet-hashlock-v1", block.chainid, vaultAddr, who, x));
    }

    /// @dev c[0] = secret, c[i+1] = H(c[i]). The anchor is c[n]. The first code to reveal is c[n-1].
    function _chain(address vaultAddr, address who, uint256 n) internal view returns (bytes32[] memory c) {
        c = new bytes32[](n + 1);
        c[0] = SECRET;
        for (uint256 i = 0; i < n; i++) c[i + 1] = _h(vaultAddr, who, c[i]);
    }

    function _lock(uint32 n, uint128 threshold) internal returns (bytes32[] memory c) {
        c = _chain(address(vault), owner, n);
        vm.prank(owner);
        vault.setHashLock(c[n], n, threshold, bytes32(0));
    }

    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    function _head() internal view returns (bytes32 h) {
        (h,,) = vault.hashLockOf(owner);
    }

    function _left() internal view returns (uint32 r) {
        (, r,) = vault.hashLockOf(owner);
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

    function test_set_storesAndEmits() public {
        bytes32[] memory c = _chain(address(vault), owner, 5);
        vm.expectEmit(true, false, false, true, address(vault));
        emit HashLockSet(owner, c[5], 5, LOCK_AT);
        vm.prank(owner);
        vault.setHashLock(c[5], 5, LOCK_AT, bytes32(0));
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, c[5]);
        assertEq(r, 5);
        assertEq(t, LOCK_AT);
    }

    function test_set_lengthBounds() public {
        bytes32[] memory c = _chain(address(vault), owner, 1);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.InvalidHashLock.selector);
        vault.setHashLock(c[1], 0, LOCK_AT, bytes32(0));
        vm.expectRevert(IAllowanceVault.InvalidHashLock.selector);
        vault.setHashLock(c[1], 1001, LOCK_AT, bytes32(0));
        vault.setHashLock(c[1], 1, LOCK_AT, bytes32(0));
        vm.stopPrank();
        assertEq(_left(), 1);
        vm.prank(stranger);
        vault.setHashLock(c[1], 1000, LOCK_AT, bytes32(0)); // another owner may use 1000
        (, uint32 r,) = vault.hashLockOf(stranger);
        assertEq(r, 1000);
    }

    function test_set_isPerOwner() public {
        _lock(3, LOCK_AT);
        (bytes32 h,,) = vault.hashLockOf(stranger);
        assertEq(h, bytes32(0));
    }

    function test_replace_withoutCode_reverts() public {
        _lock(3, LOCK_AT);
        bytes32 other = keccak256("attacker anchor");
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(other, 5, 0, bytes32(0));
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(other, 5, 0, keccak256("guess"));
        assertEq(_left(), 3, "unchanged");
    }

    function test_replace_withCode_works_andDoesNotConsume() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 other = keccak256("new anchor");
        vm.prank(owner);
        vault.setHashLock(other, 7, 5 * uint128(ONE), c[2]);
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, other);
        assertEq(r, 7);
        assertEq(t, 5 * uint128(ONE));
    }

    function test_disable_needsCode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0));
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, c[2]);
        (bytes32 h, uint32 r, uint128 t) = vault.hashLockOf(owner);
        assertEq(h, bytes32(0));
        assertEq(r, 0);
        assertEq(t, 0);
        // after disabling, approvePayment works for any size again
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
    }

    function test_disable_whenNoLock_isHarmless() public {
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0));
        assertEq(_head(), bytes32(0));
    }

    // ------------------------------------------------------------ approving

    function test_approve_largeWithoutCode_reverts_HashLockRequired() public {
        _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 0, "nothing moved");
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_approve_validCode_pays_andAdvances() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.expectEmit(true, true, false, true, address(vault));
        emit HashLockUsed(owner, id, 2);
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[2]);
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(_head(), c[2]);
        assertEq(_left(), 2);
    }

    function test_approve_wrongCode_reverts() public {
        _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, keccak256("wrong"));
        assertEq(tok.balanceOf(payee), 0);
        assertEq(_left(), 3);
    }

    function test_approve_replayedCode_reverts() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 a = _queue(30 * ONE, 1);
        bytes32 b = _queue(25 * ONE, 2);
        vm.startPrank(owner);
        vault.approvePaymentWithCode(a, c[2]);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(b, c[2]); // the same code again, now it is the head, not its preimage
        vault.approvePaymentWithCode(b, c[1]); // the next code works
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 55 * ONE);
        assertEq(_left(), 1);
    }

    function test_approve_skippedCode_reverts() public {
        bytes32[] memory c = _lock(5, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, c[3]); // two steps back, the head is c[5], only c[4] is accepted
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[4]);
        assertEq(_left(), 4);
    }

    function test_approve_codeIsBoundToOwnerVaultAndChain() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        // A chain built for another owner, another vault or another chain id never matches this head.
        bytes32[] memory wrongOwner = _chain(address(vault), stranger, 3);
        bytes32[] memory wrongVault = _chain(address(0xBEEF), owner, 3);
        vm.chainId(1);
        bytes32[] memory wrongChain = _chain(address(vault), owner, 3);
        vm.chainId(31337);
        assertTrue(wrongOwner[3] != c[3]);
        assertTrue(wrongVault[3] != c[3]);
        assertTrue(wrongChain[3] != c[3]);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, wrongOwner[2]);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, wrongVault[2]);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, wrongChain[2]);
        vm.stopPrank();
    }

    function test_approve_codeFromAnotherOwnersLock_isUseless() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        // stranger sets a lock with their own chain; the owner's codes do not open stranger's lock
        bytes32[] memory s = _chain(address(vault), stranger, 3);
        vm.prank(stranger);
        vault.setHashLock(s[3], 3, 0, bytes32(0));
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(bytes32(0), 0, 0, c[2]);
    }

    function test_threshold_exact_isLocked_justBelow_isNot() public {
        // Make every payment queue so the boundary can be tested: approvalThreshold 0 means all wait.
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, 0, uint64(block.timestamp + 30 days)));
        bytes32[] memory c = _lock(5, LOCK_AT);
        bytes32 below = _queue(LOCK_AT - 1, 1);
        bytes32 equal_ = _queue(LOCK_AT, 2);
        bytes32 above = _queue(LOCK_AT + 1, 3);

        vm.startPrank(owner);
        vault.approvePayment(below); // below the threshold: no code, works as before
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(equal_); // equal: code required
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(above);
        vault.approvePaymentWithCode(equal_, c[4]);
        vault.approvePaymentWithCode(above, c[3]);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), (LOCK_AT - 1) + LOCK_AT + (LOCK_AT + 1));
    }

    function test_thresholdZero_everyApprovalNeedsACode() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, 0, uint64(block.timestamp + 30 days)));
        _lock(2, 0);
        bytes32 id = _queue(1, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
    }

    function test_codeWorksBelowThresholdToo_andConsumes() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, 0, uint64(block.timestamp + 30 days)));
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(5 * ONE, 1);
        vm.prank(owner);
        vault.approvePaymentWithCode(id, c[2]);
        assertEq(_left(), 2);
    }

    function test_reject_neverNeedsACode() public {
        _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Rejected));
        assertEq(_left(), 3);
    }

    function test_onlyTheOwnerCanUseACode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, c[2]);
        vm.prank(agent);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, c[2]);
    }

    function test_withCode_noLock_reverts() public {
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.approvePaymentWithCode(id, keccak256("x"));
    }

    function test_notPending_reportedBeforeLock() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePaymentWithCode(id, c[2]);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePayment(id);
        vm.expectRevert(IAllowanceVault.NotPending.selector);
        vault.approvePaymentWithCode(id, c[1]);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ interaction with the 24 hour window and re-checks

    function test_expiredApproval_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePaymentWithCode(id, c[2]);
        assertEq(_left(), 3, "code not used");
        assertEq(_head(), c[3]);
    }

    function test_recheckFailure_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        vm.expectRevert(
            abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNotAllowed)
        );
        vault.approvePaymentWithCode(id, c[2]);
        vm.stopPrank();
        assertEq(_left(), 3);
        assertEq(_head(), c[3]);
    }

    function test_revokedAgent_blocksEvenWithACode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vm.expectRevert(
            abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.AgentRevoked)
        );
        vault.approvePaymentWithCode(id, c[2]);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ exhaustion and renewal

    function test_exhausted_thenApprovePaymentWorks_andRenewalNeedsNoCode() public {
        bytes32[] memory c = _lock(2, LOCK_AT);
        bytes32 a = _queue(30 * ONE, 1);
        bytes32 b = _queue(25 * ONE, 2);
        bytes32 d = _queue(22 * ONE, 3);
        vm.startPrank(owner);
        vault.approvePaymentWithCode(a, c[1]);
        vault.approvePaymentWithCode(b, c[0]);
        vm.stopPrank();
        assertEq(_left(), 0);
        assertEq(_head(), c[0], "head kept, remaining 0 means exhausted");

        // Exhausted: no code can be used any more and the lock no longer applies (documented scope).
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.approvePaymentWithCode(d, keccak256("anything"));
        vm.prank(owner);
        vault.approvePayment(d);
        assertEq(tok.balanceOf(payee), 77 * ONE);

        // Renewal: exhausted lock is replaced without a code.
        bytes32[] memory n = _chain(address(vault), owner, 4);
        vm.prank(owner);
        vault.setHashLock(n[4], 4, LOCK_AT, bytes32(0));
        assertEq(_left(), 4);
        assertEq(_head(), n[4]);
    }

    // ------------------------------------------------------------ the attack this is for

    function test_attacker_withOnlyTheOwnerKey_cannotApproveLarge_orReplaceTheLock() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        bytes32 id = _queue(40 * ONE, 1);
        // The attacker controls the owner address (the ECDSA key) but knows no code.
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, bytes32(0));
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.approvePaymentWithCode(id, keccak256("guess"));
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(500 * ONE); // cannot empty the vault
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0)); // cannot switch the lock off
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.setHashLock(keccak256("mine"), 9, type(uint128).max, bytes32(0)); // cannot swap it
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 0);
        assertEq(_head(), c[3]);
    }

    function test_withdraw_belowThreshold_free_atOrAbove_needsCode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        vm.startPrank(owner);
        vault.withdraw(LOCK_AT - 1); // below: as before
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(LOCK_AT); // equal: needs a code
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.withdraw(400 * ONE);
        vm.expectRevert(IAllowanceVault.BadHashCode.selector);
        vault.withdrawWithCode(400 * ONE, keccak256("guess"));
        vault.withdrawWithCode(400 * ONE, c[2]);
        vm.stopPrank();
        assertEq(tok.balanceOf(owner), 500 * ONE + (LOCK_AT - 1) + 400 * ONE);
        assertEq(_left(), 2);
    }

    function test_withdraw_failedWithCode_doesNotBurnTheCode() public {
        bytes32[] memory c = _lock(3, LOCK_AT);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdrawWithCode(9_999 * ONE, c[2]);
        assertEq(_left(), 3);
    }

    function test_withdraw_withCode_noLock_reverts() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.NoActiveHashLock.selector);
        vault.withdrawWithCode(1, keccak256("x"));
    }

    function test_withdraw_noLock_unchanged_andExhaustedLockIsOff() public {
        vm.prank(owner);
        vault.withdraw(300 * ONE);
        bytes32[] memory c = _lock(1, LOCK_AT);
        vm.startPrank(owner);
        vault.withdrawWithCode(100 * ONE, c[0]);
        vault.withdraw(100 * ONE); // exhausted: the lock no longer applies
        vm.stopPrank();
        assertEq(tok.balanceOf(owner), 500 * ONE + 500 * ONE);
    }

    function test_honestLimit_smallAmountsAreNotCoveredByTheLock() public {
        // Below the threshold nothing needs a code. The docs say so and this test pins it.
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, 0, uint64(block.timestamp + 30 days)));
        _lock(3, LOCK_AT);
        bytes32 small = _queue(5 * ONE, 1);
        vm.startPrank(owner);
        vault.approvePayment(small);
        vault.withdraw(LOCK_AT - 1);
        vm.stopPrank();
        assertEq(tok.balanceOf(payee), 5 * ONE);
    }

    // ------------------------------------------------------------ gas and fuzz

    function test_gas_approveWithCode() public {
        bytes32[] memory c = _lock(10, LOCK_AT);
        bytes32 id = _queue(30 * ONE, 1);
        vm.prank(owner);
        uint256 g = gasleft();
        vault.approvePaymentWithCode(id, c[9]);
        emit log_named_uint("gas, approvePaymentWithCode", g - gasleft());
    }

    function testFuzz_chainWalk(uint8 lenSeed, uint8 stepsSeed) public {
        uint32 n = uint32(bound(lenSeed, 1, 40));
        uint256 steps = bound(stepsSeed, 0, n);
        vm.prank(owner);
        vault.updateRules(agent, _rules(type(uint120).max, type(uint120).max, 0, uint64(block.timestamp + 30 days)));
        tok.mint(owner, 100 * ONE);
        vm.prank(owner);
        vault.deposit(100 * ONE);
        bytes32[] memory c = _lock(n, 0);
        for (uint256 i = 0; i < steps; i++) {
            bytes32 id = _queue(1, 100 + i);
            vm.prank(owner);
            vault.approvePaymentWithCode(id, c[n - 1 - i]);
            assertEq(_left(), n - uint32(i) - 1);
            assertEq(_head(), c[n - 1 - i]);
        }
        if (steps < n) {
            // the next valid code is c[n-1-steps], any other index is refused
            bytes32 id2 = _queue(1, 999);
            uint256 bad = bound(uint256(keccak256(abi.encode(lenSeed, stepsSeed))), 0, n);
            if (bad != n - 1 - steps) {
                vm.prank(owner);
                vm.expectRevert(IAllowanceVault.BadHashCode.selector);
                vault.approvePaymentWithCode(id2, c[bad]);
            }
        }
    }
}
