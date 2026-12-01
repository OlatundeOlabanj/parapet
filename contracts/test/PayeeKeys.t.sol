// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeKeys} from "../src/PayeeKeys.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";

contract PayeeKeysTest is Test {
    PayeeRegistry internal reg;
    PayeeKeys internal keys;
    address internal alice = address(0xA11CE);
    address internal mallory = address(0xBAD);
    bytes32 internal constant ACME = 0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d;
    bytes32 internal constant K1 = keccak256("ml-dsa-65 public key one");
    bytes32 internal constant K2 = keccak256("ml-dsa-65 public key two");
    bytes32 internal constant K3 = keccak256("ml-dsa-65 public key three");
    uint64 internal constant DELAY = 2 days;

    event KeyCommitted(bytes32 indexed nameHash, address indexed by, bytes32 keyHash);
    event KeyChangeProposed(bytes32 indexed nameHash, address indexed by, bytes32 newKeyHash, uint64 activeAt);
    event KeyChangeCancelled(bytes32 indexed nameHash, address indexed by);
    event KeyLocked(bytes32 indexed nameHash, address indexed by, bytes32 keyHash);

    function setUp() public {
        vm.warp(1_800_000_000);
        reg = new PayeeRegistry();
        keys = new PayeeKeys(IPayeeRegistry(address(reg)), DELAY);
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
    }

    function _keyOf() internal view returns (bytes32 a, bytes32 p, uint64 pAt, uint64 cAt, bool l) {
        return keys.keyOf(ACME);
    }

    function test_constructor_storesRegistryAndDelay() public view {
        assertEq(address(keys.registry()), address(reg));
        assertEq(keys.CHANGE_DELAY(), DELAY);
    }

    function test_noKey_isAllZero() public view {
        (bytes32 a, bytes32 p, uint64 pAt, uint64 cAt, bool l) = _keyOf();
        assertEq(a, bytes32(0));
        assertEq(p, bytes32(0));
        assertEq(pAt, 0);
        assertEq(cAt, 0);
        assertFalse(l);
    }

    function test_firstCommit_isActiveAtOnce_andEmits() public {
        vm.expectEmit(true, true, false, true, address(keys));
        emit KeyCommitted(ACME, alice, K1);
        vm.prank(alice);
        keys.commit(ACME, K1);
        (bytes32 a,,, uint64 cAt, bool l) = _keyOf();
        assertEq(a, K1);
        assertEq(cAt, block.timestamp);
        assertFalse(l);
    }

    function test_commit_onlyTheRegisteredPayee() public {
        vm.prank(mallory);
        vm.expectRevert(PayeeKeys.NotNameOwner.selector);
        keys.commit(ACME, K1);
    }

    function test_commit_unregisteredName_reverts() public {
        vm.prank(alice);
        vm.expectRevert(PayeeKeys.NotNameOwner.selector);
        keys.commit(keccak256("nobody"), K1);
    }

    function test_commit_zeroHash_reverts() public {
        vm.prank(alice);
        vm.expectRevert(PayeeKeys.ZeroKeyHash.selector);
        keys.commit(ACME, bytes32(0));
    }

    function test_secondCommit_isPending_notActive() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        vm.warp(block.timestamp + 10);
        uint64 expectAt = uint64(block.timestamp) + DELAY;
        vm.expectEmit(true, true, false, true, address(keys));
        emit KeyChangeProposed(ACME, alice, K2, expectAt);
        keys.commit(ACME, K2);
        vm.stopPrank();
        (bytes32 a, bytes32 p, uint64 pAt,,) = _keyOf();
        assertEq(a, K1, "old key still in force");
        assertEq(p, K2);
        assertEq(pAt, expectAt);
    }

    function test_pending_takesOverExactlyAtTheDelay() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY - 1);
        (bytes32 a,,,,) = _keyOf();
        assertEq(a, K1);
        vm.warp(block.timestamp + 1);
        (bytes32 a2, bytes32 p2, uint64 pAt2, uint64 cAt,) = _keyOf();
        assertEq(a2, K2, "takes over at the delay");
        assertEq(p2, bytes32(0));
        assertEq(pAt2, 0);
        assertEq(cAt, 1_800_000_000, "committedAt stays the first commit time");
    }

    function test_sameKey_reverts() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        vm.expectRevert(PayeeKeys.SameKey.selector);
        keys.commit(ACME, K1);
        vm.stopPrank();
    }

    function test_cancelChange_dropsPending() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.expectEmit(true, true, false, false, address(keys));
        emit KeyChangeCancelled(ACME, alice);
        keys.cancelChange(ACME);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY + 1);
        (bytes32 a, bytes32 p,,,) = _keyOf();
        assertEq(a, K1);
        assertEq(p, bytes32(0));
    }

    function test_cancelChange_nothingPending_reverts() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        vm.expectRevert(PayeeKeys.NoPendingChange.selector);
        keys.cancelChange(ACME);
        vm.stopPrank();
    }

    function test_cancelChange_afterItTookOver_reverts() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(PayeeKeys.NoPendingChange.selector);
        keys.cancelChange(ACME);
        vm.stopPrank();
    }

    function test_cancelChange_onlyOwner() public {
        vm.prank(alice);
        keys.commit(ACME, K1);
        vm.prank(alice);
        keys.commit(ACME, K2);
        vm.prank(mallory);
        vm.expectRevert(PayeeKeys.NotNameOwner.selector);
        keys.cancelChange(ACME);
    }

    function test_newProposal_replacesOlderPending_andRestartsClock() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.warp(block.timestamp + DELAY - 5);
        keys.commit(ACME, K3);
        vm.stopPrank();
        vm.warp(block.timestamp + 10);
        (bytes32 a, bytes32 p,,,) = _keyOf();
        assertEq(a, K1, "K2 never took over");
        assertEq(p, K3);
    }

    function test_lock_makesKeyPermanent_andDropsPending() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.expectEmit(true, true, false, true, address(keys));
        emit KeyLocked(ACME, alice, K1);
        keys.lock(ACME);
        vm.stopPrank();
        (bytes32 a, bytes32 p, uint64 pAt,, bool l) = _keyOf();
        assertEq(a, K1);
        assertEq(p, bytes32(0));
        assertEq(pAt, 0);
        assertTrue(l);
    }

    function test_afterLock_nothingCanChangeIt_notEvenTheOwner() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.lock(ACME);
        vm.expectRevert(PayeeKeys.KeyLockedForever.selector);
        keys.commit(ACME, K2);
        vm.expectRevert(PayeeKeys.KeyLockedForever.selector);
        keys.lock(ACME);
        vm.stopPrank();
    }

    function test_lock_beforeAnyKey_reverts() public {
        vm.prank(alice);
        vm.expectRevert(PayeeKeys.NothingToLock.selector);
        keys.lock(ACME);
    }

    function test_lock_onlyOwner() public {
        vm.prank(alice);
        keys.commit(ACME, K1);
        vm.prank(mallory);
        vm.expectRevert(PayeeKeys.NotNameOwner.selector);
        keys.lock(ACME);
    }

    function test_lock_settlesAPendingThatAlreadyTookOver() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, K2);
        vm.warp(block.timestamp + DELAY);
        keys.lock(ACME);
        vm.stopPrank();
        (bytes32 a,,,, bool l) = _keyOf();
        assertEq(a, K2, "the key that had already taken over is the one locked");
        assertTrue(l);
    }

    // The honest limit, written as a test: whoever holds the name owner's wallet key can start a change.
    // What stops it is the delay (visible on chain), not a signature check.
    function test_honestLimit_stolenWalletKeyCanProposeButOnlyAfterDelay() public {
        vm.prank(alice);
        keys.commit(ACME, K1);
        // the thief moves the name to a new address and proposes his own key from there
        vm.prank(alice);
        reg.transferName(ACME, mallory);
        vm.prank(alice);
        vm.expectRevert(PayeeKeys.NotNameOwner.selector); // alice no longer controls the name
        keys.cancelChange(ACME);
        vm.prank(mallory);
        keys.commit(ACME, K2);
        (bytes32 a, bytes32 p,,,) = _keyOf();
        assertEq(a, K1, "the real key stays active during the delay");
        assertEq(p, K2, "but the proposal is public");
    }

    function test_honestLimit_afterLockAThiefCannotReplaceTheKey() public {
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.lock(ACME);
        reg.transferName(ACME, mallory);
        vm.stopPrank();
        vm.prank(mallory);
        vm.expectRevert(PayeeKeys.KeyLockedForever.selector);
        keys.commit(ACME, K2);
    }

    function test_honestLimit_aNameWithNoKeyIsNotProtected() public {
        vm.prank(alice);
        reg.transferName(ACME, mallory);
        vm.prank(mallory);
        keys.commit(ACME, K2); // first commit wins and is active at once
        (bytes32 a,,,,) = _keyOf();
        assertEq(a, K2);
    }

    function testFuzz_activeNeverChangesBeforeTheDelay(uint32 wait, bytes32 k2) public {
        vm.assume(k2 != bytes32(0) && k2 != K1);
        vm.startPrank(alice);
        keys.commit(ACME, K1);
        keys.commit(ACME, k2);
        vm.stopPrank();
        uint64 w = uint64(wait) % DELAY;
        vm.warp(block.timestamp + w);
        (bytes32 a,,,,) = _keyOf();
        assertEq(a, K1);
    }
}
