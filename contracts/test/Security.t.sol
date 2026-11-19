// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {ReentrantToken, ReentrantActor} from "./mocks/ReentrantToken.sol";
import {FeeOnTransferToken, NoReturnToken, BlockableToken} from "./mocks/OddTokens.sol";

interface IMint {
    function mint(address to, uint256 amount) external;
}

/// @dev T1.6 part 1: reentrancy with a malicious token, odd tokens, the deployer has no power.
contract SecurityTest is VaultBase {
    bytes4 internal constant GUARD = bytes4(keccak256("ReentrancyGuardReentrantCall()"));

    // ------------------------------------------------------------ helpers

    function _newVault(address token_) internal returns (AllowanceVault v) {
        v = new AllowanceVault(token_, address(reg));
    }

    function _approveRaw(address token_, address spender) internal {
        // NoReturnToken.approve returns nothing, so use a low-level call for every token.
        (bool ok,) = token_.call(abi.encodeWithSignature("approve(address,uint256)", spender, type(uint256).max));
        require(ok, "approve failed");
    }

    function _rules() internal view returns (IAllowanceVault.Rules memory) {
        return _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days));
    }

    function _fundOwner(AllowanceVault v, address token_, uint256 amount) internal {
        IMint(token_).mint(owner, amount);
        vm.startPrank(owner);
        _approveRaw(token_, address(v));
        v.deposit(amount);
        v.setAgent(agent, _rules());
        v.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ reentrancy

    ReentrantToken internal rtok;
    AllowanceVault internal rvault;
    ReentrantActor internal actor;

    function _setupReentrancy() internal {
        rtok = new ReentrantToken();
        rvault = _newVault(address(rtok));
        actor = new ReentrantActor(IAllowanceVault(address(rvault)), rtok);
        rtok.mint(address(actor), 1_000 * ONE);
        actor.setup(_rules(), payee, 500 * ONE);
    }

    function _actorReq(uint256 amount, bytes32 key) internal view returns (IAllowanceVault.PaymentRequest memory r) {
        r = _req(amount, key);
        r.owner = address(actor);
    }

    function _assertReentryBlocked() internal view {
        assertEq(actor.attempts(), 1, "the hook ran once");
        assertFalse(actor.reentrySucceeded(), "re-entry must not succeed");
        assertEq(actor.lastError(), GUARD, "stopped by the reentrancy guard");
    }

    function _assertSolvent() internal view {
        assertEq(rtok.balanceOf(address(rvault)), rvault.balanceOf(address(actor)), "vault holds exactly what it owes");
    }

    function test_reentrancy_withdraw_reenters_withdraw() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Withdraw, _actorReq(1, _key(1)), 0);
        actor.doWithdraw(100 * ONE);
        _assertReentryBlocked();
        assertEq(rvault.balanceOf(address(actor)), 400 * ONE, "debited once");
        assertEq(actor.balanceSeenInHook(), 400 * ONE, "balance was already debited before the token call");
        assertEq(rtok.balanceOf(address(actor)), 600 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_withdraw_reenters_pay() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Pay, _actorReq(10 * ONE, _key(2)), 0);
        actor.doWithdraw(100 * ONE);
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(rvault.receiptIdFor(address(actor), _key(2))).status), 0, "no receipt");
        assertEq(rtok.balanceOf(payee), 0);
        _assertSolvent();
    }

    function test_reentrancy_withdraw_reenters_approve() public {
        _setupReentrancy();
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = actor.doPay(_actorReq(30 * ONE, _key(3)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
        actor.prepare(ReentrantActor.Attack.Approve, _actorReq(1, _key(9)), id);
        actor.doWithdraw(100 * ONE);
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(rtok.balanceOf(payee), 0);
        _assertSolvent();
    }

    function test_reentrancy_pay_reenters_pay() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Pay, _actorReq(10 * ONE, _key(2)), 0);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = actor.doPay(_actorReq(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(rvault.getReceipt(rvault.receiptIdFor(address(actor), _key(2))).status), 0, "second pay never ran");
        assertEq(rtok.balanceOf(payee), 10 * ONE, "paid once");
        assertEq(rvault.spentToday(address(actor), address(actor)), 10 * ONE);
        assertEq(actor.balanceSeenInHook(), 490 * ONE, "state updated before the token call");
        _assertSolvent();
    }

    function test_reentrancy_pay_reenters_withdraw() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Withdraw, _actorReq(1, _key(9)), 0);
        actor.doPay(_actorReq(10 * ONE, _key(1)));
        _assertReentryBlocked();
        assertEq(rvault.balanceOf(address(actor)), 490 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_pay_reenters_approve() public {
        _setupReentrancy();
        (bytes32 pending,,) = actor.doPay(_actorReq(30 * ONE, _key(3)));
        actor.prepare(ReentrantActor.Attack.Approve, _actorReq(1, _key(9)), pending);
        actor.doPay(_actorReq(10 * ONE, _key(1)));
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(pending).status), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(rtok.balanceOf(payee), 10 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_approve_reenters_approveAndPay() public {
        _setupReentrancy();
        (bytes32 a,,) = actor.doPay(_actorReq(30 * ONE, _key(3)));
        (bytes32 b,,) = actor.doPay(_actorReq(30 * ONE, _key(4)));
        actor.prepare(ReentrantActor.Attack.Approve, _actorReq(1, _key(9)), b);
        actor.doApprove(a);
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(a).status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(rvault.getReceipt(b).status), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(rtok.balanceOf(payee), 30 * ONE, "only the first one paid");
        assertEq(rvault.spentToday(address(actor), address(actor)), 30 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_deposit_reenters_withdraw() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Withdraw, _actorReq(1, _key(9)), 0);
        actor.doDeposit(10 * ONE);
        _assertReentryBlocked();
        assertEq(rvault.balanceOf(address(actor)), 510 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_deposit_reenters_deposit() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Deposit, _actorReq(1, _key(9)), 0);
        actor.doDeposit(10 * ONE);
        _assertReentryBlocked();
        assertEq(rvault.balanceOf(address(actor)), 510 * ONE);
        _assertSolvent();
    }

    function test_reentrancy_deposit_reenters_pay() public {
        _setupReentrancy();
        actor.prepare(ReentrantActor.Attack.Pay, _actorReq(10 * ONE, _key(2)), 0);
        actor.doDeposit(10 * ONE);
        _assertReentryBlocked();
        assertEq(rtok.balanceOf(payee), 0);
        _assertSolvent();
    }

    // ------------------------------------------------------------ odd tokens

    function test_feeOnTransfer_depositCreditsReceivedAndVaultStaysSolvent() public {
        FeeOnTransferToken t = new FeeOnTransferToken();
        AllowanceVault v = _newVault(address(t));
        _fundOwner(v, address(t), 100 * ONE); // fee burns 10, vault receives 90
        assertEq(v.balanceOf(owner), 90 * ONE, "credited what arrived");
        assertEq(t.balanceOf(address(v)), 90 * ONE);

        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = v.pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(t.balanceOf(payee), 9 * ONE, "payee receives less after the token fee");
        assertEq(v.balanceOf(owner), 80 * ONE, "owner debited the full amount");
        assertGe(t.balanceOf(address(v)), v.balanceOf(owner), "vault never owes more than it holds");

        vm.prank(owner);
        v.withdraw(80 * ONE);
        assertEq(t.balanceOf(owner), 72 * ONE);
        assertEq(v.balanceOf(owner), 0);
        assertEq(t.balanceOf(address(v)), 0);
    }

    function test_noReturnToken_depositPayWithdrawWork() public {
        NoReturnToken t = new NoReturnToken();
        AllowanceVault v = _newVault(address(t));
        _fundOwner(v, address(t), 100 * ONE);
        assertEq(v.balanceOf(owner), 100 * ONE);

        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = v.pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(t.balanceOf(payee), 10 * ONE);

        vm.prank(owner);
        v.withdraw(90 * ONE);
        assertEq(t.balanceOf(owner), 90 * ONE);
    }

    function test_tokenThatBlocksPayee_payRevertsWholeCall_nothingStored() public {
        BlockableToken t = new BlockableToken();
        AllowanceVault v = _newVault(address(t));
        _fundOwner(v, address(t), 100 * ONE);
        t.setBlocked(payee, true);

        vm.prank(agent);
        vm.expectRevert();
        v.pay(_req(10 * ONE, _key(1)));

        assertEq(uint8(v.getReceipt(v.receiptIdFor(owner, _key(1))).status), 0, "no receipt");
        assertEq(v.balanceOf(owner), 100 * ONE, "balance untouched");
        assertEq(v.spentToday(owner, agent), 0, "budget untouched");

        // Same key works once the token lets the payee through.
        t.setBlocked(payee, false);
        vm.prank(agent);
        (, IAllowanceVault.PaymentStatus s,) = v.pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_tokenReturningFalse_depositAndPayRevert() public {
        BlockableToken t = new BlockableToken();
        AllowanceVault v = _newVault(address(t));
        _fundOwner(v, address(t), 100 * ONE);
        t.setReturnFalse(true);

        t.mint(owner, 10 * ONE);
        vm.prank(owner);
        vm.expectRevert();
        v.deposit(10 * ONE);

        vm.prank(agent);
        vm.expectRevert();
        v.pay(_req(10 * ONE, _key(1)));
        assertEq(v.balanceOf(owner), 100 * ONE);
    }

    // ------------------------------------------------------------ the deployer has no power

    function test_deployer_cannotMoveOwnerFunds() public {
        // The test contract deployed everything. Queue one pending payment so approve has a target.
        vm.prank(agent);
        (bytes32 pending,,) = vault.pay(_req(30 * ONE, _key(1)));
        uint256 vaultTokens = tok.balanceOf(address(vault));
        uint256 ownerBal = vault.balanceOf(owner);
        (IAllowanceVault.Rules memory before,,) = vault.getAgent(owner, agent);

        // Every state changing function, called by the deployer, acting on the owner's data.
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(1);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.approvePayment(pending);
        vm.expectRevert(IAllowanceVault.UnknownReceipt.selector);
        vault.rejectPayment(pending);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.updateRules(agent, _rules());
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.revokeAgent(agent);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.setPayeeAllowed(agent, stranger, true);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.pay(_req(1 * ONE, _key(2)));

        // setAgent only writes the deployer's own space, never the owner's.
        vault.setAgent(agent, _rules(1, 1, 0, uint64(block.timestamp + 1)));
        (IAllowanceVault.Rules memory afterRules, bool exists,) = vault.getAgent(owner, agent);
        assertTrue(exists);
        assertEq(afterRules.dailyBudget, before.dailyBudget, "owner's rules unchanged");

        assertEq(tok.balanceOf(address(vault)), vaultTokens);
        assertEq(vault.balanceOf(owner), ownerBal);
        assertEq(tok.balanceOf(deployer), 0);
    }

    function test_noAdminSurface_unknownSelectorsAndEtherAreRejected() public {
        string[10] memory sigs = [
            "owner()",
            "transferOwnership(address)",
            "sweep(address)",
            "rescueTokens(address,uint256)",
            "upgradeTo(address)",
            "setToken(address)",
            "setRegistry(address)",
            "pause()",
            "withdrawAll()",
            "emergencyWithdraw(address,uint256)"
        ];
        uint256 vaultTokens = tok.balanceOf(address(vault));
        for (uint256 i = 0; i < sigs.length; i++) {
            bytes memory data = abi.encodeWithSignature(sigs[i], address(this), 1);
            (bool ok,) = address(vault).call(data);
            assertFalse(ok, sigs[i]);
        }
        (bool sent,) = address(vault).call{value: 1}("");
        assertFalse(sent, "vault refuses ether");
        (bool sentData,) = address(vault).call{value: 1}(hex"deadbeef");
        assertFalse(sentData, "vault has no fallback");
        assertEq(address(vault).balance, 0);
        assertEq(tok.balanceOf(address(vault)), vaultTokens);
    }

    function test_vaultCannotTouchTokensNobodyDeposited() public {
        // Tokens sent straight to the vault are not credited to anyone and nobody can withdraw them.
        tok.mint(address(vault), 77 * ONE);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(500 * ONE + 1);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(1); // deployer
        assertEq(tok.balanceOf(address(vault)), 577 * ONE);
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_payNeverOverspends(uint128 dailyRaw, uint128 capRaw, uint128 thrRaw, uint128[8] memory amts) public {
        uint128 daily = uint128(bound(dailyRaw, 1, 1_000 * ONE));
        uint128 cap = uint128(bound(capRaw, 1, daily));
        uint128 thr = uint128(bound(thrRaw, 0, cap));
        vm.prank(owner);
        vault.updateRules(agent, _rules(daily, cap, thr, uint64(block.timestamp + 30 days)));

        uint256 startBal = vault.balanceOf(owner);
        for (uint256 i = 0; i < 8; i++) {
            uint256 amt = bound(amts[i], 0, uint256(cap) * 2);
            vm.prank(agent);
            (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.pay(_req(amt, _key(i)));
            if (r != IAllowanceVault.BlockReason.None) assertEq(uint8(s), 0);
            assertLe(vault.spentToday(owner, agent), daily, "never above the daily budget");
            assertEq(tok.balanceOf(payee), vault.spentToday(owner, agent), "tokens out equal budget used");
            assertEq(vault.balanceOf(owner), startBal - tok.balanceOf(payee), "owner debited exactly what left");
        }
    }

    function testFuzz_extremeValuesNeverRevert(uint128 amount, uint128 daily, uint128 cap, uint128 thr) public {
        daily = uint128(bound(daily, 1, type(uint128).max));
        cap = uint128(bound(cap, 1, daily));
        thr = uint128(bound(thr, 0, cap));
        vm.prank(owner);
        vault.updateRules(agent, _rules(daily, cap, thr, uint64(block.timestamp + 30 days)));
        vm.prank(agent);
        // Must not revert: huge amounts end as a block reason, never an overflow.
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.pay(_req(amount, _key(1)));
        if (amount > 500 * ONE) {
            assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None), "more than the balance never goes through");
            assertTrue(r != IAllowanceVault.BlockReason.None);
        }
        assertLe(tok.balanceOf(payee), 500 * ONE);
    }

    function testFuzz_strangerCannotWithdraw(address who, uint256 amount) public {
        vm.assume(who != owner && who != address(vault));
        amount = bound(amount, 1, type(uint256).max);
        vm.prank(who);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(amount);
        assertEq(tok.balanceOf(address(vault)), 500 * ONE);
    }

    function testFuzz_budgetIsFixedUtcDay(uint32 offset) public {
        // Spend at a random time, read the counter at another random time.
        uint256 t1 = dayStart + 12 hours + (uint256(offset) % 3 days);
        vm.warp(t1);
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        vm.prank(agent);
        vault.pay(_req(5 * ONE, _key(7)));
        assertEq(vault.spentToday(owner, agent), 5 * ONE);
        uint256 t2 = t1 + (uint256(offset) % 2 days);
        vm.warp(t2);
        bool sameDay = t1 / 1 days == t2 / 1 days;
        assertEq(vault.spentToday(owner, agent), sameDay ? 5 * ONE : 0);
    }
}
