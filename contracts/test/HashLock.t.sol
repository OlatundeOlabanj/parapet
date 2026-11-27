// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {ReentrantToken, ReentrantActor} from "./mocks/ReentrantToken.sol";

/// @dev T1.15, INTERFACES 1.8: the optional hash lock on large approvals. The chain of codes is built here with the test's
///      own code (not the vault's), plus a vector made by ethers.
///
///      Honest scope of what is tested: the lock protects LARGE APPROVALS against an attacker who has only the owner's signing
///      key. The tests at the end pin what it does NOT gate (withdrawals, agent rules, the allowlist), on purpose.
contract HashLockTest is VaultBase {
    bytes32 internal constant SECRET = keccak256("parapet hashlock test secret");
    uint256 internal constant N = 6; // codes in the default chain
    uint128 internal constant LOCK = uint128(30 * ONE); // approvals at or above this need a code
    bytes4 internal constant GUARD = bytes4(keccak256("ReentrancyGuardReentrantCall()"));

    bytes32[] internal chain; // c0 ... cN for (this chain, vault, owner)
    uint256 internal sigPk = 0x51A9E;
    address internal signer;
    address internal relayer = address(0xBEEF);

    event HashLockSet(address indexed owner, bytes32 anchor, uint32 length, uint128 threshold);
    event HashLockUsed(address indexed owner, bytes32 indexed receiptId, uint32 remaining);

    function setUp() public override {
        super.setUp();
        signer = vm.addr(sigPk);
        // Plenty of budget so only the lock decides. Payments above 20 wait for the owner.
        vm.startPrank(owner);
        vault.updateRules(agent, _rules(uint128(10_000 * ONE), CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        vault.setAgent(signer, _rules(uint128(10_000 * ONE), CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        vault.setPayeeAllowed(signer, payee, true);
        vm.stopPrank();
        chain = _makeChain(SECRET, N, address(vault), owner);
    }

    // ------------------------------------------------------------ helpers (independent of the vault's own code)

    function _h(uint256 chainId, address v, address who, bytes32 x) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, v, who, x));
    }

    function _makeChain(bytes32 secret, uint256 n, address v, address who) internal view returns (bytes32[] memory c) {
        c = new bytes32[](n + 1);
        c[0] = secret;
        for (uint256 i = 0; i < n; i++) {
            c[i + 1] = _h(block.chainid, v, who, c[i]);
        }
    }

    /// The k-th code to use, k = 0 is the first: c(N-1), then c(N-2), ... c0.
    function _code(bytes32[] memory c, uint256 k) internal pure returns (bytes32) {
        return c[c.length - 2 - k];
    }

    function _lock() internal {
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), LOCK, bytes32(0));
    }

    function _queue(uint256 amount, uint256 n) internal returns (bytes32 id) {
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = vault.pay(_req(amount, _key(n)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending), "queued");
    }

    function _big(uint256 n) internal returns (bytes32) {
        return _queue(40 * ONE, n); // above the lock threshold of 30
    }

    function _state() internal view returns (bytes32 head, uint32 remaining, uint128 threshold) {
        return vault.hashLockOf(owner);
    }

    function _assertState(bytes32 head, uint32 remaining) internal view {
        (bytes32 h, uint32 rem,) = _state();
        assertEq(h, head, "head");
        assertEq(uint256(rem), uint256(remaining), "remaining");
    }

    function _status(bytes32 id) internal view returns (IAllowanceVault.PaymentStatus) {
        return vault.getReceipt(id).status;
    }

    function _approveWithCode(bytes32 id, bytes32 code) internal {
        vm.prank(owner);
        vault.approvePaymentWithCode(id, code);
    }

    function _expectRequired() internal {
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
    }

    // ------------------------------------------------------------ setting the lock

    function test_set_storesTheLockAndEmits() public {
        vm.expectEmit(true, false, false, true, address(vault));
        emit HashLockSet(owner, chain[N], uint32(N), LOCK);
        _lock();
        (bytes32 head, uint32 remaining, uint128 threshold) = vault.hashLockOf(owner);
        assertEq(head, chain[N], "the head starts as the anchor");
        assertEq(uint256(remaining), N);
        assertEq(uint256(threshold), uint256(LOCK));
    }

    function test_hashLockOf_isAllZeroWithoutALock() public view {
        (bytes32 head, uint32 remaining, uint128 threshold) = vault.hashLockOf(stranger);
        assertEq(head, bytes32(0));
        assertEq(uint256(remaining), 0);
        assertEq(uint256(threshold), 0);
    }

    function test_set_lengthMustBeBetween1And1000() public {
        address a = address(0x7001);
        address b = address(0x7002);
        address c = address(0x7003);
        vm.prank(a);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setHashLock(bytes32(uint256(1)), 0, LOCK, bytes32(0));
        vm.prank(a);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setHashLock(bytes32(uint256(1)), 1001, LOCK, bytes32(0));
        vm.prank(a);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setHashLock(bytes32(uint256(1)), type(uint32).max, LOCK, bytes32(0));
        (, uint32 none,) = vault.hashLockOf(a);
        assertEq(uint256(none), 0, "the refused calls stored nothing");

        vm.prank(b);
        vault.setHashLock(bytes32(uint256(1)), 1, LOCK, bytes32(0));
        vm.prank(c);
        vault.setHashLock(bytes32(uint256(1)), 1000, LOCK, bytes32(0));
        (, uint32 one,) = vault.hashLockOf(b);
        (, uint32 thousand,) = vault.hashLockOf(c);
        assertEq(uint256(one), 1);
        assertEq(uint256(thousand), 1000);
    }

    function test_set_withoutALock_theCodeIsIgnored() public {
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), LOCK, keccak256("any garbage"));
        _assertState(chain[N], uint32(N));
    }

    function test_set_isPerOwner() public {
        _lock();
        bytes32[] memory other = _makeChain(keccak256("someone else"), 3, address(vault), stranger);
        vm.prank(stranger);
        vault.setHashLock(other[3], 3, 1, bytes32(0));
        _assertState(chain[N], uint32(N));
        (bytes32 head, uint32 remaining,) = vault.hashLockOf(stranger);
        assertEq(head, other[3]);
        assertEq(uint256(remaining), 3);
    }

    // ------------------------------------------------------------ approving with a code

    function test_withCode_validCode_approvesAndSpendsIt() public {
        _lock();
        bytes32 id = _big(1);
        vm.expectEmit(true, true, false, true, address(vault));
        emit HashLockUsed(owner, id, uint32(N - 1));
        _approveWithCode(id, _code(chain, 0));
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(tok.balanceOf(payee), 40 * ONE);
        _assertState(_code(chain, 0), uint32(N - 1));
    }

    function test_withCode_allSixCodes_inOrder() public {
        _lock();
        for (uint256 k = 0; k < N; k++) {
            bytes32 id = _big(k + 1);
            _approveWithCode(id, _code(chain, k));
            _assertState(_code(chain, k), uint32(N - 1 - k));
        }
        assertEq(tok.balanceOf(payee), 40 * ONE * N);
        (bytes32 head,,) = _state();
        assertEq(head, SECRET, "the last code is the secret itself");
    }

    function test_withCode_wrongCode_reverts_andChangesNothing() public {
        _lock();
        bytes32 id = _big(1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, keccak256("not a code"));
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(tok.balanceOf(payee), 0);
        _assertState(chain[N], uint32(N));
        _approveWithCode(id, _code(chain, 0)); // the real next code still works
        assertEq(tok.balanceOf(payee), 40 * ONE);
    }

    function test_withCode_zeroCode_reverts() public {
        _lock();
        bytes32 id = _big(1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, bytes32(0));
    }

    function test_withCode_theAnchorItselfIsNotACode() public {
        _lock();
        bytes32 id = _big(1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, chain[N]);
    }

    function test_withCode_replayedCode_reverts() public {
        _lock();
        bytes32 a = _big(1);
        bytes32 b = _big(2);
        _approveWithCode(a, _code(chain, 0));
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(b, _code(chain, 0)); // the same code again
        assertEq(uint8(_status(b)), uint8(IAllowanceVault.PaymentStatus.Pending));
        _assertState(_code(chain, 0), uint32(N - 1));
    }

    function test_withCode_skippedCode_isRejected_andTheRightOnesStillWork() public {
        _lock();
        bytes32 a = _big(1);
        bytes32 b = _big(2);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(a, _code(chain, 1)); // code 1 before code 0: a code further back in the chain
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(a, _code(chain, 3));
        _assertState(chain[N], uint32(N));
        _approveWithCode(a, _code(chain, 0));
        _approveWithCode(b, _code(chain, 1));
        _assertState(_code(chain, 1), uint32(N - 2));
    }

    function test_withCode_oneCodeCannotBeUsedForTwoReceiptsInOneGo() public {
        _lock();
        bytes32 a = _big(1);
        bytes32 b = _big(2);
        bytes32 code = _code(chain, 0);
        vm.startPrank(owner);
        vault.approvePaymentWithCode(a, code);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePaymentWithCode(b, code);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ the domain: owner, vault, chain

    /// A second owner with an agent, a deposit and a pending payment on the given vault.
    function _ownerWithPending(AllowanceVault v, address who, uint256 n) internal returns (bytes32 id) {
        tok.mint(who, 200 * ONE);
        vm.startPrank(who);
        tok.approve(address(v), type(uint256).max);
        v.deposit(200 * ONE);
        v.setAgent(agent, _rules(uint128(10_000 * ONE), CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        v.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();
        IAllowanceVault.PaymentRequest memory req = _req(40 * ONE, _key(n));
        req.owner = who;
        vm.prank(agent);
        IAllowanceVault.PaymentStatus s;
        (id, s,) = v.pay(req);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_domain_aChainMadeForAnotherOwner_doesNotWork() public {
        // owner2 sets the anchor of the chain that was made for `owner`. owner's codes do not verify for owner2.
        address owner2 = address(0x6666);
        bytes32 id = _ownerWithPending(vault, owner2, 1);
        vm.prank(owner2);
        vault.setHashLock(chain[N], uint32(N), LOCK, bytes32(0));
        vm.prank(owner2);
        _expectRequired();
        vault.approvePaymentWithCode(id, _code(chain, 0));
        (, uint32 remaining,) = vault.hashLockOf(owner2);
        assertEq(uint256(remaining), N, "nothing was spent");
        // owner2 set an anchor it has no codes for, so it is now locked out of large approvals and of replacing the lock.
        // That is the price of a wrong anchor (a rule for the SDK: derive the chain from the owner, and keep the secret).
        vm.prank(owner2);
        _expectRequired();
        vault.setHashLock(bytes32(0), 0, 0, _code(chain, 0));

        // control: a chain made for a third owner works for that owner
        address owner3 = address(0x6667);
        bytes32 id3 = _ownerWithPending(vault, owner3, 2);
        bytes32[] memory mine = _makeChain(SECRET, N, address(vault), owner3);
        vm.prank(owner3);
        vault.setHashLock(mine[N], uint32(N), LOCK, bytes32(0));
        vm.prank(owner3);
        vault.approvePaymentWithCode(id3, _code(mine, 0));
        assertEq(uint8(_status(id3)), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_domain_aChainMadeForAnotherVault_doesNotWork() public {
        AllowanceVault vault2 = new AllowanceVault(address(tok), address(reg));
        bytes32 id = _ownerWithPending(vault2, owner, 1);
        vm.prank(owner);
        vault2.setHashLock(chain[N], uint32(N), LOCK, bytes32(0)); // the anchor of the chain made for vault 1
        vm.prank(owner);
        _expectRequired();
        vault2.approvePaymentWithCode(id, _code(chain, 0));
        (, uint32 remaining,) = vault2.hashLockOf(owner);
        assertEq(uint256(remaining), N, "nothing was spent");

        // control: a chain made for vault 2 works there (for an owner that set it)
        address owner3 = address(0x6667);
        bytes32 id3 = _ownerWithPending(vault2, owner3, 2);
        bytes32[] memory forTwo = _makeChain(SECRET, N, address(vault2), owner3);
        vm.prank(owner3);
        vault2.setHashLock(forTwo[N], uint32(N), LOCK, bytes32(0));
        vm.prank(owner3);
        vault2.approvePaymentWithCode(id3, _code(forTwo, 0));
        assertEq(uint8(vault2.getReceipt(id3).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        // and the chain made for vault 2 does not work on vault 1 for the same owner
        bytes32[] memory forTwoOwner = _makeChain(SECRET, N, address(vault2), owner3);
        vm.prank(owner3);
        vault.setHashLock(forTwoOwner[N], uint32(N), LOCK, bytes32(0));
        bytes32 id1 = _ownerWithPending(vault, owner3, 3);
        vm.prank(owner3);
        _expectRequired();
        vault.approvePaymentWithCode(id1, _code(forTwoOwner, 0));
    }

    function test_domain_aChainMadeForAnotherChainId_doesNotWork() public {
        _lock();
        bytes32 id = _big(1);
        vm.chainId(1); // the same contract on another chain id (a fork): codes made for chain 31337 no longer match
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, _code(chain, 0));
        vm.chainId(31337);
        _approveWithCode(id, _code(chain, 0)); // back on the right chain
    }

    // ------------------------------------------------------------ the threshold

    function test_threshold_belowNeedsNoCode_equalAndAboveDo() public {
        _lock(); // threshold 30 tUSD8
        bytes32 below = _queue(uint256(LOCK) - 1, 1);
        bytes32 equal = _queue(uint256(LOCK), 2);
        bytes32 above = _queue(uint256(LOCK) + 1, 3);
        vm.startPrank(owner);
        vault.approvePayment(below); // one base unit under: as before, no code
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(equal); // at the threshold: a code is needed
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(above);
        vm.stopPrank();
        assertEq(uint8(_status(below)), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(_status(equal)), uint8(IAllowanceVault.PaymentStatus.Pending));
        _approveWithCode(equal, _code(chain, 0));
        _approveWithCode(above, _code(chain, 1));
        _assertState(_code(chain, 1), uint32(N - 2));
    }

    function test_threshold_zero_everyApprovalNeedsACode() public {
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), 0, bytes32(0));
        bytes32 id = _queue(21 * ONE, 1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePayment(id);
        _approveWithCode(id, _code(chain, 0));
    }

    function test_threshold_max_nothingNeedsACode() public {
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), type(uint128).max, bytes32(0));
        bytes32 id = _queue(50 * ONE, 1);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
        _assertState(chain[N], uint32(N));
    }

    function test_threshold_noLockMeansApprovalIsExactlyAsBefore() public {
        bytes32 id = _big(1);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 40 * ONE);
    }

    function test_withCode_belowTheThreshold_stillSpendsACode() public {
        _lock();
        bytes32 id = _queue(25 * ONE, 1); // below 30
        _approveWithCode(id, _code(chain, 0));
        _assertState(_code(chain, 0), uint32(N - 1));
    }

    function test_withCode_belowTheThreshold_aWrongCodeStillReverts() public {
        _lock();
        bytes32 id = _queue(25 * ONE, 1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, keccak256("nope"));
    }

    function test_withCode_withoutALock_reverts() public {
        bytes32 id = _big(1);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, keccak256("anything"));
    }

    function test_withCode_onlyTheOwnerOfTheReceipt() public {
        _lock();
        bytes32 id = _big(1);
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, _code(chain, 0));
        vm.prank(agent);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePaymentWithCode(id, _code(chain, 0));
        _assertState(chain[N], uint32(N));
    }

    // ------------------------------------------------------------ order of the checks

    function test_order_theWindowComesBeforeTheLock_andTheCodeIsNotSpent() public {
        _lock();
        bytes32 id = _big(1);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePaymentWithCode(id, _code(chain, 0));
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePayment(id); // an expired receipt says expired, not "needs a code"
        vm.stopPrank();
        _assertState(chain[N], uint32(N));
    }

    function test_order_aBlockedApprovalDoesNotSpendTheCode() public {
        _lock();
        bytes32 id = _big(1);
        bytes32 code = _code(chain, 0);

        vm.startPrank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNotAllowed));
        vault.approvePaymentWithCode(id, code);
        vault.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();
        _assertState(chain[N], uint32(N));

        vm.prank(payee);
        reg.transferName(ACME, address(0x7777));
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.PayeeNameMismatch));
        vault.approvePaymentWithCode(id, code);
        vm.prank(address(0x7777));
        reg.transferName(ACME, payee);
        _assertState(chain[N], uint32(N));

        vm.startPrank(owner);
        vault.withdraw(vault.balanceOf(owner));
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.InsufficientBalance));
        vault.approvePaymentWithCode(id, code);
        vm.stopPrank();
        _assertState(chain[N], uint32(N));

        // all fixed: the very same code works, it was never spent
        tok.mint(owner, 100 * ONE);
        vm.startPrank(owner);
        vault.deposit(100 * ONE);
        vault.approvePaymentWithCode(id, code);
        vm.stopPrank();
        _assertState(code, uint32(N - 1));
    }

    function test_order_revokedAgent_blocksBeforeAnyCodeIsSpent() public {
        _lock();
        bytes32 id = _big(1);
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vm.expectRevert(abi.encodeWithSelector(IAllowanceVault.ApprovalBlocked.selector, IAllowanceVault.BlockReason.AgentRevoked));
        vault.approvePaymentWithCode(id, _code(chain, 0));
        vm.stopPrank();
        _assertState(chain[N], uint32(N));
    }

    // ------------------------------------------------------------ rejecting never needs a code

    function test_reject_neverNeedsACode() public {
        _lock();
        bytes32 id = _big(1);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
        _assertState(chain[N], uint32(N));
    }

    function test_reject_worksAfterTheWindowAndWithAZeroThreshold() public {
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), 0, bytes32(0)); // every approval needs a code
        bytes32 id = _big(1);
        vm.warp(block.timestamp + 5 days);
        vm.prank(owner);
        vault.rejectPayment(id);
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Rejected));
    }

    // ------------------------------------------------------------ replacing and disabling

    function test_replace_withoutACode_isRefused() public {
        _lock();
        bytes32[] memory other = _makeChain(keccak256("attacker chain"), 3, address(vault), owner);
        vm.prank(owner);
        _expectRequired();
        vault.setHashLock(other[3], 3, 0, bytes32(0));
        _assertState(chain[N], uint32(N));
        (,, uint128 thr) = _state();
        assertEq(uint256(thr), uint256(LOCK), "the threshold could not be lowered either");
    }

    function test_replace_withAWrongCode_isRefused() public {
        _lock();
        bytes32[] memory other = _makeChain(keccak256("attacker chain"), 3, address(vault), owner);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setHashLock(other[3], 3, 0, keccak256("guess"));
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setHashLock(other[3], 3, 0, chain[N]); // the anchor is not a code
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setHashLock(other[3], 3, 0, _code(chain, 1)); // neither is a skipped one
        vm.stopPrank();
        _assertState(chain[N], uint32(N));
    }

    function test_replace_withTheNextCode_works_andTheOldChainDies() public {
        _lock();
        bytes32[] memory fresh = _makeChain(keccak256("fresh secret"), 4, address(vault), owner);
        vm.expectEmit(true, false, false, true, address(vault));
        emit HashLockSet(owner, fresh[4], 4, 5);
        vm.prank(owner);
        vault.setHashLock(fresh[4], 4, 5, _code(chain, 0));
        _assertState(fresh[4], 4);
        (,, uint128 thr) = _state();
        assertEq(uint256(thr), 5);

        bytes32 id = _queue(25 * ONE, 1); // above the new threshold of 5
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, _code(chain, 1)); // the old chain is dead
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, _code(chain, 0)); // also the code that was used to replace it
        _approveWithCode(id, _code(fresh, 0));
        _assertState(_code(fresh, 0), 3);
    }

    function test_disable_needsTheNextCode() public {
        _lock();
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setHashLock(bytes32(0), 0, 0, bytes32(0));
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.setHashLock(bytes32(0), 0, 0, keccak256("guess"));
        vm.stopPrank();
        _assertState(chain[N], uint32(N));

        vm.expectEmit(true, false, false, true, address(vault));
        emit HashLockSet(owner, bytes32(0), 0, 0);
        vm.prank(owner);
        vault.setHashLock(bytes32(0), 0, 0, _code(chain, 0));
        (bytes32 head, uint32 remaining, uint128 thr) = _state();
        assertEq(head, bytes32(0));
        assertEq(uint256(remaining), 0);
        assertEq(uint256(thr), 0);

        bytes32 id = _big(1); // no lock any more: a big approval needs no code
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 40 * ONE);
    }

    function test_disable_ignoresTheLengthArgument() public {
        _lock();
        vm.prank(owner);
        vault.setHashLock(bytes32(0), type(uint32).max, type(uint128).max, _code(chain, 0));
        (, uint32 remaining,) = _state();
        assertEq(uint256(remaining), 0);
    }

    // ------------------------------------------------------------ exhaustion and renewal

    function test_exhaustion_thenALargeApprovalNeedsNoCode() public {
        _lock();
        for (uint256 k = 0; k < N; k++) {
            _approveWithCode(_big(k + 1), _code(chain, k));
        }
        _assertState(SECRET, 0);
        bytes32 id = _big(100);
        vm.prank(owner);
        vault.approvePayment(id); // an exhausted lock no longer gates anything: renew it before this matters
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
        bytes32 id2 = _big(101);
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id2, SECRET); // and there is nothing left to present
    }

    function test_renewal_afterExhaustion_needsNoCode_andTheOldCodesAreDead() public {
        _lock();
        for (uint256 k = 0; k < N; k++) {
            _approveWithCode(_big(k + 1), _code(chain, k));
        }
        bytes32[] memory renewed = _makeChain(keccak256("renewed secret"), 3, address(vault), owner);
        vm.prank(owner);
        vault.setHashLock(renewed[3], 3, LOCK, bytes32(0)); // exhausted: no code needed
        _assertState(renewed[3], 3);

        bytes32 id = _big(200);
        vm.prank(owner);
        _expectRequired();
        vault.approvePayment(id); // the new lock is active
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, _code(chain, 0)); // old codes do nothing
        vm.prank(owner);
        _expectRequired();
        vault.approvePaymentWithCode(id, SECRET);
        _approveWithCode(id, _code(renewed, 0));
        _assertState(_code(renewed, 0), 2);
    }

    function test_renewal_isRefusedWhileCodesRemain() public {
        _lock();
        _approveWithCode(_big(1), _code(chain, 0)); // five codes left
        bytes32[] memory other = _makeChain(keccak256("other"), 3, address(vault), owner);
        vm.prank(owner);
        _expectRequired();
        vault.setHashLock(other[3], 3, 0, bytes32(0));
        _assertState(_code(chain, 0), uint32(N - 1));
    }

    // ------------------------------------------------------------ honest scope: what the lock does NOT gate

    function test_scope_lostCodes_largeApprovalsAreStuck_butRejectAndWithdrawWork() public {
        _lock();
        bytes32 id = _big(1);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePayment(id);
        vault.rejectPayment(id);
        uint256 bal = vault.balanceOf(owner);
        vault.withdraw(bal); // the owner's funds are not locked in
        vm.stopPrank();
        assertEq(vault.balanceOf(owner), 0);
    }

    /// Pins what the hash lock does NOT protect. An attacker who holds only the owner's signing key can still, with no
    /// code at all: withdraw the whole balance, change an agent's rules (and so let an agent pay without any approval),
    /// add payees to the allowlist and revoke agents. The lock gates one thing: approvePayment on large receipts.
    function test_scope_theLockGatesOnlyLargeApprovals() public {
        _lock();
        vm.startPrank(owner);
        // 1. withdrawals
        vault.withdraw(100 * ONE);
        // 2. rules: raise the agent's approval threshold to its cap, so its payments never wait for an approval
        vault.updateRules(agent, _rules(uint128(10_000 * ONE), CAP, CAP, uint64(block.timestamp + 30 days)));
        // 3. allowlist and agents
        vault.setPayeeAllowed(agent, address(0xABCD), true);
        vault.setAgent(address(0xA6E48), _rules(DAILY, CAP, CAP, uint64(block.timestamp + 1 days)));
        vm.stopPrank();
        assertEq(tok.balanceOf(owner), 1_000 * ONE - 500 * ONE + 100 * ONE, "the withdrawal went through without a code");

        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = vault.pay(_req(40 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed), "a large payment went out with no approval and no code");
        assertEq(tok.balanceOf(payee), 40 * ONE);
        _assertState(chain[N], uint32(N)); // the lock was never consulted
    }

    // ------------------------------------------------------------ payBySig and the lock

    bytes32 internal constant T_DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant T_INTENT = keccak256(
        "PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)"
    );

    function _signedIntent(uint256 amount, uint256 n, uint256 deadline)
        internal
        returns (IAllowanceVault.PaymentRequest memory req, bytes memory sig)
    {
        req = _req(amount, _key(n));
        bytes32 ds = keccak256(abi.encode(T_DOMAIN, keccak256("Parapet"), keccak256("1"), block.chainid, address(vault)));
        bytes32 sh = keccak256(abi.encode(T_INTENT, req.owner, req.payee, req.amount, req.payeeNameHash, req.invoiceId, req.reasonHash, req.idempotencyKey, deadline));
        (uint8 v, bytes32 r_, bytes32 s_) = vm.sign(sigPk, keccak256(abi.encodePacked("\x19\x01", ds, sh)));
        sig = abi.encodePacked(r_, s_, v);
    }

    function test_payBySig_aLargeQueuedIntentNeedsTheCode_insideTheWindow() public {
        _lock();
        uint256 dl = block.timestamp + 120;
        (IAllowanceVault.PaymentRequest memory req, bytes memory sig) = _signedIntent(40 * ONE, 1, dl);
        vm.prank(relayer);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = vault.payBySig(req, dl, sig);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));

        vm.prank(owner);
        _expectRequired();
        vault.approvePayment(id);
        _approveWithCode(id, _code(chain, 0));
        assertEq(uint8(_status(id)), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(vault.getReceipt(id).agent, signer, "approved receipt still names the signer");
        _assertState(_code(chain, 0), uint32(N - 1));
    }

    function test_payBySig_aLargeQueuedIntent_afterTheWindow_saysExpired_notNeedsCode() public {
        _lock();
        uint256 dl = block.timestamp + 120;
        (IAllowanceVault.PaymentRequest memory req, bytes memory sig) = _signedIntent(40 * ONE, 1, dl);
        vm.prank(relayer);
        (bytes32 id,,) = vault.payBySig(req, dl, sig);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.ApprovalExpired.selector);
        vault.approvePaymentWithCode(id, _code(chain, 0));
        vault.rejectPayment(id);
        vm.stopPrank();
        _assertState(chain[N], uint32(N));
    }

    function test_payBySig_isNotAffectedByTheLock() public {
        _lock();
        uint256 dl = block.timestamp + 120;
        (IAllowanceVault.PaymentRequest memory req, bytes memory sig) = _signedIntent(10 * ONE, 1, dl); // below the agent's approval threshold
        vm.prank(relayer);
        (, IAllowanceVault.PaymentStatus s,) = vault.payBySig(req, dl, sig);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed), "the lock only gates owner approvals");
        _assertState(chain[N], uint32(N));
    }

    // ------------------------------------------------------------ reentrancy

    function test_reentrancy_aCodeApprovalInsideACodeApproval_isBlocked() public {
        ReentrantToken rtok = new ReentrantToken();
        AllowanceVault rvault = new AllowanceVault(address(rtok), address(reg));
        ReentrantActor actor = new ReentrantActor(IAllowanceVault(address(rvault)), rtok);
        rtok.mint(address(actor), 1_000 * ONE);
        actor.setup(_rules(uint128(10_000 * ONE), CAP, THRESHOLD, uint64(block.timestamp + 30 days)), payee, 500 * ONE);
        bytes32[] memory c = _makeChain(SECRET, 4, address(rvault), address(actor));
        actor.doSetHashLock(c[4], 4, LOCK, bytes32(0));

        IAllowanceVault.PaymentRequest memory r1 = _req(40 * ONE, _key(1));
        IAllowanceVault.PaymentRequest memory r2 = _req(40 * ONE, _key(2));
        r1.owner = address(actor);
        r2.owner = address(actor);
        (bytes32 id1, IAllowanceVault.PaymentStatus s1,) = actor.doPay(r1);
        (bytes32 id2, IAllowanceVault.PaymentStatus s2,) = actor.doPay(r2);
        assertEq(uint8(s1), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(uint8(s2), uint8(IAllowanceVault.PaymentStatus.Pending));

        // outer: approve id1 with code 0. The token calls back during the payout and tries to approve id2 with code 1.
        actor.prepareCode(id2, _code(c, 1));
        actor.doApproveWithCode(id1, _code(c, 0));

        assertEq(actor.attempts(), 1, "the hook ran once");
        assertFalse(actor.reentrySucceeded(), "re-entry must not succeed");
        assertEq(actor.lastError(), GUARD, "stopped by the reentrancy guard");
        assertEq(uint8(rvault.getReceipt(id1).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(rvault.getReceipt(id2).status), uint8(IAllowanceVault.PaymentStatus.Pending));
        (bytes32 head, uint32 remaining,) = rvault.hashLockOf(address(actor));
        assertEq(head, _code(c, 0), "exactly one code was spent");
        assertEq(uint256(remaining), 3);
        assertEq(rtok.balanceOf(payee), 40 * ONE, "paid once");
    }

    // ------------------------------------------------------------ a vector made by ethers

    /// The chain below was made with ethers (solidityPackedKeccak256 over "parapet-hashlock-v1", chainId, vault, owner, x),
    /// a separate implementation: chain id 44005, vault 0x1111...1111, owner 0x2222...2222, 5 codes. The vault, placed at that
    /// address, must accept the anchor and the five codes in order, end to end.
    function test_vector_ethersChain_endToEnd() public {
        address fakeVault = 0x1111111111111111111111111111111111111111;
        address vOwner = 0x2222222222222222222222222222222222222222;
        bytes32[6] memory e = [
            bytes32(0xb3b75f0b6a957446ae4b72ce48c33277c5abdd91d1cca8b7ec3a11dc9a377d0e),
            0x317deda576f391e5aa979a15d4fb6fc7abed2967e5436af10ed0e2c01674c3a7,
            0x0672263fadfe80ab5f19a0086ad080fc1335f13c4e08eeed190312e46aa97956,
            0xc2f427a811d487762749333721207b4c17eb4ea95de9c4be08d2a57e088ae379,
            0x388cc336fec53ff13c36f732f0de86821e3e30a0a3f283a078743cbe31e6edc0,
            0x6957e4830a60046922d375160dd0530f128135922aa9cd1da7564e9236fd928d
        ];
        vm.chainId(44005);
        vm.etch(fakeVault, address(vault).code);
        AllowanceVault v = AllowanceVault(fakeVault);

        // the test's own hash agrees with ethers, link by link
        assertEq(keccak256(abi.encodePacked("parapet-hashlock-v1", uint256(44005), fakeVault, vOwner, e[0])), e[1]);
        for (uint256 i = 0; i < 5; i++) {
            assertEq(_h(44005, fakeVault, vOwner, e[i]), e[i + 1], "the chain link");
        }
        assertEq(e[0], keccak256("parapet hashlock test vector secret"), "c0 is the secret");

        tok.mint(vOwner, 500 * ONE);
        vm.startPrank(vOwner);
        tok.approve(fakeVault, type(uint256).max);
        v.deposit(500 * ONE);
        v.setAgent(agent, _rules(uint128(10_000 * ONE), CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        v.setPayeeAllowed(agent, payee, true);
        v.setHashLock(e[5], 5, 1, bytes32(0)); // the ethers anchor, threshold 1 base unit
        vm.stopPrank();

        for (uint256 k = 0; k < 5; k++) {
            IAllowanceVault.PaymentRequest memory req = _req(25 * ONE, _key(k));
            req.owner = vOwner;
            vm.prank(agent);
            (bytes32 id, IAllowanceVault.PaymentStatus s,) = v.pay(req);
            assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
            vm.prank(vOwner);
            v.approvePaymentWithCode(id, e[4 - k]);
            (bytes32 head, uint32 remaining,) = v.hashLockOf(vOwner);
            assertEq(head, e[4 - k]);
            assertEq(uint256(remaining), 4 - k);
        }
        assertEq(tok.balanceOf(payee), 125 * ONE);
    }

    // ------------------------------------------------------------ gas

    /// Records the cost of an approval with a code against one without, same receipt size. The first approval of a test
    /// pays for cold storage, so a plain approval is done first to warm things up and the second plain one is measured.
    function test_gas_approveWithCode_versusPlain() public {
        bytes32 warmUp = _big(1);
        bytes32 plainId = _big(2);
        bytes32 codeId = _big(3);

        vm.startPrank(owner);
        vault.approvePayment(warmUp);
        uint256 g0 = gasleft();
        vault.approvePayment(plainId);
        uint256 plain = g0 - gasleft();
        vm.stopPrank();

        _lock();
        vm.startPrank(owner);
        uint256 g1 = gasleft();
        vault.approvePaymentWithCode(codeId, _code(chain, 0));
        uint256 withCode = g1 - gasleft();
        vm.stopPrank();

        emit log_named_uint("gas approvePayment (no lock)", plain);
        emit log_named_uint("gas approvePaymentWithCode", withCode);
        assertGt(withCode, plain, "a code costs something");
        emit log_named_uint("extra gas for the code", withCode - plain);
        assertLt(withCode - plain, 60_000, "a code costs less than 60k gas on top of a plain approval");
    }

    function test_gas_setHashLock() public {
        uint256 g0 = gasleft();
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), LOCK, bytes32(0));
        emit log_named_uint("gas setHashLock (first lock)", g0 - gasleft());
    }

    // ------------------------------------------------------------ fuzz

    /// Chain length from 1 to 1,000 and a random number of codes spent. After k valid codes the state must be (c(n-k), n-k).
    /// Any code that is not the next one is refused, including every other link of the chain and the anchor.
    function testFuzz_chainLengthAndIndices(uint16 nRaw, uint8 kRaw, uint16 wrongRaw, bytes32 secret) public {
        uint256 n = bound(nRaw, 1, 1000);
        bytes32[] memory c = _makeChain(secret, n, address(vault), owner);
        vm.prank(owner);
        vault.setHashLock(c[n], uint32(n), LOCK, bytes32(0));

        uint256 k = bound(kRaw, 0, n < 5 ? n : 5);
        for (uint256 i = 0; i < k; i++) {
            bytes32 id = _big(i + 1);
            _approveWithCode(id, _code(c, i));
            _assertState(_code(c, i), uint32(n - 1 - i));
        }
        (bytes32 head, uint32 remaining,) = vault.hashLockOf(owner);
        assertEq(head, c[n - k]);
        assertEq(uint256(remaining), n - k);

        bytes32 pending = _big(500);
        uint256 j = bound(wrongRaw, 0, n); // a link of the chain
        if (remaining > 0) {
            uint256 nextIndex = n - 1 - k; // index in c of the next valid code
            if (j != nextIndex) {
                vm.prank(owner);
                vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
                vault.approvePaymentWithCode(pending, c[j]);
                _assertState(c[n - k], uint32(n - k));
            }
            _approveWithCode(pending, c[nextIndex]); // and the right one still works
            _assertState(c[nextIndex], uint32(n - k - 1));
        } else {
            vm.prank(owner);
            vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
            vault.approvePaymentWithCode(pending, c[j]); // nothing left to present
        }
    }

    function testFuzz_anyCodeButTheNextIsRefused(bytes32 code) public {
        _lock();
        vm.assume(code != _code(chain, 0));
        bytes32 id = _big(1);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
        vault.approvePaymentWithCode(id, code);
        _assertState(chain[N], uint32(N));
    }

    function testFuzz_thresholdBoundary(uint128 thrRaw, uint128 amtRaw) public {
        uint128 amt = uint128(bound(amtRaw, 20 * ONE + 1, 50 * ONE)); // above the agent's own threshold of 20, within its cap
        uint128 thr = uint128(bound(thrRaw, 0, 60 * ONE));
        // Hit the edges on purpose: a threshold of exactly the amount, one below and one above, in a quarter of the runs each.
        if (thrRaw % 4 == 0) thr = amt;
        else if (thrRaw % 4 == 1) thr = amt + 1;
        else if (thrRaw % 4 == 2) thr = amt - 1;
        vm.prank(owner);
        vault.setHashLock(chain[N], uint32(N), thr, bytes32(0));
        bytes32 id = _queue(amt, 1);
        vm.prank(owner);
        if (amt >= thr) {
            vm.expectRevert(IAllowanceVault.HashLockRequired.selector);
            vault.approvePayment(id);
            assertEq(tok.balanceOf(payee), 0);
        } else {
            vault.approvePayment(id);
            assertEq(tok.balanceOf(payee), amt);
        }
    }
}
