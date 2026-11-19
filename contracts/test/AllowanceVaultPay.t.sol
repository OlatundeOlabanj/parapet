// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev T1.4: pay() with the frozen check order, one test per block reason, daily reset, receipt id.
contract AllowanceVaultPayTest is VaultBase {
    IAllowanceVault.BlockReason internal constant NONE = IAllowanceVault.BlockReason.None;

    event PaymentExecuted(
        bytes32 indexed receiptId,
        address indexed owner,
        address indexed agent,
        address payee,
        uint128 amount,
        bytes32 invoiceId,
        bytes32 reasonHash
    );
    event PaymentQueued(
        bytes32 indexed receiptId,
        address indexed owner,
        address indexed agent,
        address payee,
        uint128 amount,
        bytes32 invoiceId,
        bytes32 reasonHash
    );
    event PaymentBlocked(
        address indexed owner,
        address indexed agent,
        bytes32 indexed idempotencyKey,
        address payee,
        uint128 amount,
        IAllowanceVault.BlockReason reason,
        bytes32 reasonHash
    );

    // ------------------------------------------------------------ helpers

    function _pay(IAllowanceVault.PaymentRequest memory req)
        internal
        returns (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r)
    {
        vm.prank(agent);
        return vault.pay(req);
    }

    struct Snap {
        uint256 vaultBal;
        uint256 payeeBal;
        uint256 spent;
        uint8 receiptStatus;
    }

    function _snap(bytes32 key) internal view returns (Snap memory sn) {
        sn.vaultBal = vault.balanceOf(owner);
        sn.payeeBal = tok.balanceOf(payee);
        sn.spent = vault.spentToday(owner, agent);
        sn.receiptStatus = uint8(vault.getReceipt(vault.receiptIdFor(owner, key)).status);
    }

    /// @dev Asserts a block: event, return values, nothing stored, nothing moved, preview agrees.
    function _assertBlocked(IAllowanceVault.PaymentRequest memory req, IAllowanceVault.BlockReason reason) internal {
        Snap memory a = _snap(req.idempotencyKey);

        (IAllowanceVault.PaymentStatus ps, IAllowanceVault.BlockReason pr) = vault.previewPay(agent, req);
        assertEq(uint8(ps), uint8(IAllowanceVault.PaymentStatus.None), "preview status");
        assertEq(uint8(pr), uint8(reason), "preview reason");

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentBlocked(owner, agent, req.idempotencyKey, req.payee, req.amount, reason, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _pay(req);

        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None), "pay status");
        assertEq(uint8(r), uint8(reason), "pay reason");
        assertEq(id, vault.receiptIdFor(owner, req.idempotencyKey), "receipt id is still computable");

        Snap memory b = _snap(req.idempotencyKey);
        assertEq(b.receiptStatus, a.receiptStatus, "a block stores and changes no receipt");
        assertEq(b.vaultBal, a.vaultBal, "balance unchanged");
        assertEq(b.payeeBal, a.payeeBal, "no tokens moved");
        assertEq(b.spent, a.spent, "budget unchanged");
    }

    // ------------------------------------------------------------ executed and pending

    function test_pay_executes_movesTokensAndStoresReceipt() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        bytes32 expectedId = vault.receiptIdFor(owner, req.idempotencyKey);

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentExecuted(expectedId, owner, agent, payee, req.amount, req.invoiceId, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _pay(req);

        assertEq(id, expectedId);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(r), uint8(NONE));
        assertEq(tok.balanceOf(payee), 10 * ONE);
        assertEq(vault.balanceOf(owner), 490 * ONE);
        assertEq(tok.balanceOf(address(vault)), 490 * ONE);
        assertEq(vault.spentToday(owner, agent), 10 * ONE);

        IAllowanceVault.Receipt memory rc = vault.getReceipt(id);
        assertEq(rc.owner, owner);
        assertEq(rc.agent, agent);
        assertEq(rc.payee, payee);
        assertEq(rc.amount, uint128(10 * ONE));
        assertEq(uint8(rc.status), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(rc.createdAt, uint64(block.timestamp));
        assertEq(rc.executedAt, uint64(block.timestamp));
        assertEq(rc.payeeNameHash, ACME);
        assertEq(rc.invoiceId, req.invoiceId);
        assertEq(rc.reasonHash, REASON);
    }

    function test_pay_amountEqualToThresholdExecutes() public {
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(THRESHOLD, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed), "strictly above waits, equal does not");
    }

    function test_pay_aboveThresholdIsPending_movesNothing() public {
        IAllowanceVault.PaymentRequest memory req = _req(30 * ONE, _key(1));
        bytes32 expectedId = vault.receiptIdFor(owner, req.idempotencyKey);

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentQueued(expectedId, owner, agent, payee, req.amount, req.invoiceId, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _pay(req);

        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(uint8(r), uint8(NONE));
        assertEq(tok.balanceOf(payee), 0);
        assertEq(vault.balanceOf(owner), 500 * ONE);
        assertEq(vault.spentToday(owner, agent), 0, "pending does not count against the budget");
        IAllowanceVault.Receipt memory rc = vault.getReceipt(id);
        assertEq(uint8(rc.status), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(rc.executedAt, 0);
        assertEq(rc.createdAt, uint64(block.timestamp));
    }

    function test_pay_pendingDoesNotReserveBudgetOrFunds() public {
        // Three pending payments of 50 are allowed to queue even though the daily budget is 100.
        for (uint256 i = 0; i < 3; i++) {
            (, IAllowanceVault.PaymentStatus s,) = _pay(_req(CAP, _key(i)));
            assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
        }
    }

    function test_pay_thresholdZero_everythingWaits() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, 0, uint64(block.timestamp + 1 days)));
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(1, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_pay_thresholdMax_nothingWaits() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 1 days)));
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(CAP, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    // ------------------------------------------------------------ UnknownAgent (step 1, reverts)

    function test_pay_unknownAgentReverts() public {
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.pay(_req(1 * ONE, _key(1)));
    }

    function test_pay_agentOfAnotherOwnerReverts() public {
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.owner = stranger; // agent is configured for `owner`, not for `stranger`
        vm.prank(agent);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.pay(req);
    }

    function test_pay_revokedAgentIsStillConfigured_blocksInsteadOfReverting() public {
        vm.prank(owner);
        vault.revokeAgent(agent);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.AgentRevoked);
    }

    // ------------------------------------------------------------ the 10 block reasons

    function test_block_1_AgentRevoked() public {
        vm.prank(owner);
        vault.revokeAgent(agent);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.AgentRevoked);
    }

    function test_block_2_AgentExpired() public {
        vm.warp(block.timestamp + 30 days + 1);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.AgentExpired);
    }

    function test_block_3_AmountZero() public {
        _assertBlocked(_req(0, _key(1)), IAllowanceVault.BlockReason.AmountZero);
    }

    function test_block_4_DuplicateKey() public {
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        _assertBlocked(_req(10 * ONE, _key(1)), IAllowanceVault.BlockReason.DuplicateKey);
        assertEq(tok.balanceOf(payee), 10 * ONE, "paid once only");
    }

    function test_block_5_PayeeNotAllowed() public {
        vm.prank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.PayeeNotAllowed);
    }

    function test_block_6_PayeeNotRegistered() public {
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.payeeNameHash = ACME_LIMITED; // nobody registered this name
        _assertBlocked(req, IAllowanceVault.BlockReason.PayeeNotRegistered);
    }

    function test_block_7_PayeeNameMismatch() public {
        address other = address(0x4444);
        vm.prank(owner);
        vault.setPayeeAllowed(agent, other, true); // allowed by the owner, but ACME belongs to `payee`
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.payee = other;
        _assertBlocked(req, IAllowanceVault.BlockReason.PayeeNameMismatch);
    }

    function test_block_8_ExceedsPerPaymentCap() public {
        _assertBlocked(_req(CAP + 1, _key(1)), IAllowanceVault.BlockReason.ExceedsPerPaymentCap);
    }

    function test_block_9_ExceedsDailyBudget() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        _pay(_req(CAP, _key(1)));
        _pay(_req(CAP, _key(2)));
        assertEq(vault.spentToday(owner, agent), DAILY);
        _assertBlocked(_req(1, _key(3)), IAllowanceVault.BlockReason.ExceedsDailyBudget);
    }

    function test_block_10_InsufficientBalance() public {
        vm.prank(owner);
        vault.withdraw(495 * ONE); // 5 left
        _assertBlocked(_req(10 * ONE, _key(1)), IAllowanceVault.BlockReason.InsufficientBalance);
    }

    // ------------------------------------------------------------ the key is not consumed by a block

    function test_blocked_keyCanBeRetriedWithCorrectedRequest() public {
        bytes32 k = _key(1);
        _assertBlocked(_req(CAP + 1, k), IAllowanceVault.BlockReason.ExceedsPerPaymentCap);
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(10 * ONE, k));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed), "same key works after a block");
    }

    // ------------------------------------------------------------ order of checks (3.3 is frozen)

    function test_order_revokedBeatsExpired() public {
        vm.prank(owner);
        vault.revokeAgent(agent);
        vm.warp(block.timestamp + 31 days);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.AgentRevoked);
    }

    function test_order_expiredBeatsAmountZero() public {
        vm.warp(block.timestamp + 31 days);
        _assertBlocked(_req(0, _key(1)), IAllowanceVault.BlockReason.AgentExpired);
    }

    function test_order_amountZeroBeatsDuplicate() public {
        _pay(_req(1 * ONE, _key(1)));
        _assertBlocked(_req(0, _key(1)), IAllowanceVault.BlockReason.AmountZero);
    }

    function test_order_duplicateBeatsPayeeNotAllowed() public {
        _pay(_req(1 * ONE, _key(1)));
        vm.prank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        _assertBlocked(_req(1 * ONE, _key(1)), IAllowanceVault.BlockReason.DuplicateKey);
    }

    function test_order_notAllowedBeatsNotRegistered() public {
        vm.prank(owner);
        vault.setPayeeAllowed(agent, payee, false);
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.payeeNameHash = ACME_LIMITED;
        _assertBlocked(req, IAllowanceVault.BlockReason.PayeeNotAllowed);
    }

    function test_order_notRegisteredBeatsCap() public {
        IAllowanceVault.PaymentRequest memory req = _req(CAP + 1, _key(1));
        req.payeeNameHash = ACME_LIMITED;
        _assertBlocked(req, IAllowanceVault.BlockReason.PayeeNotRegistered);
    }

    function test_order_mismatchBeatsCap() public {
        address other = address(0x4444);
        vm.prank(owner);
        vault.setPayeeAllowed(agent, other, true);
        IAllowanceVault.PaymentRequest memory req = _req(CAP + 1, _key(1));
        req.payee = other;
        _assertBlocked(req, IAllowanceVault.BlockReason.PayeeNameMismatch);
    }

    function test_order_capBeatsDailyBudget() public {
        // Amount above the cap and above what is left of the day: the cap reason is reported.
        vm.prank(owner);
        vault.updateRules(agent, _rules(60 * uint128(ONE), 50 * uint128(ONE), 50 * uint128(ONE), uint64(block.timestamp + 1 days)));
        _pay(_req(50 * ONE, _key(1)));
        _assertBlocked(_req(55 * ONE, _key(2)), IAllowanceVault.BlockReason.ExceedsPerPaymentCap);
    }

    function test_order_dailyBudgetBeatsBalance() public {
        vm.startPrank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        vault.withdraw(500 * ONE); // balance 0
        vm.stopPrank();
        // Budget is untouched, so 10 is within budget and the balance reason is reported.
        _assertBlocked(_req(10 * ONE, _key(1)), IAllowanceVault.BlockReason.InsufficientBalance);
    }

    function test_order_balanceBeatsApprovalQueue() public {
        vm.prank(owner);
        vault.withdraw(495 * ONE);
        // 30 is above the threshold (would be Pending) but the balance is 5: blocked, not queued.
        _assertBlocked(_req(30 * ONE, _key(1)), IAllowanceVault.BlockReason.InsufficientBalance);
    }

    // ------------------------------------------------------------ daily budget on fixed UTC days

    function test_budget_resetsOnNewUtcDay() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        _pay(_req(CAP, _key(1)));
        _pay(_req(CAP, _key(2)));
        _assertBlocked(_req(1, _key(3)), IAllowanceVault.BlockReason.ExceedsDailyBudget);

        vm.warp(dayStart + 1 days); // exactly 00:00:00 UTC of the next day
        assertEq(vault.spentToday(owner, agent), 0, "new day starts at zero");
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(CAP, _key(3)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(vault.spentToday(owner, agent), CAP);
    }

    function test_budget_lastSecondOfDayStillCounts() public {
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        _pay(_req(CAP, _key(1)));
        _pay(_req(CAP, _key(2)));
        vm.warp(dayStart + 1 days - 1);
        assertEq(vault.spentToday(owner, agent), DAILY);
        _assertBlocked(_req(1, _key(3)), IAllowanceVault.BlockReason.ExceedsDailyBudget);
    }

    function test_budget_isFixedDayNotRolling() public {
        // Spend the whole budget at 23:59:59, then one second later (new UTC day) spend again.
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        vm.warp(dayStart + 1 days - 1);
        _pay(_req(CAP, _key(1)));
        _pay(_req(CAP, _key(2)));
        vm.warp(dayStart + 1 days);
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(CAP, _key(3)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    function test_budget_isPerAgent() public {
        address a2 = address(0xA2);
        vm.startPrank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        vault.setAgent(a2, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 30 days)));
        vault.setPayeeAllowed(a2, payee, true);
        vm.stopPrank();
        _pay(_req(CAP, _key(1)));
        _pay(_req(CAP, _key(2)));
        vm.prank(a2);
        (, IAllowanceVault.PaymentStatus s,) = vault.pay(_req(CAP, _key(3)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed), "second agent has its own budget");
        assertEq(vault.spentToday(owner, a2), CAP);
    }

    // ------------------------------------------------------------ expiry boundary

    function test_expiry_atExactExpirySecondStillValid_nextSecondBlocked() public {
        (IAllowanceVault.Rules memory r,,) = vault.getAgent(owner, agent);
        vm.warp(r.expiry);
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(1 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        vm.warp(uint256(r.expiry) + 1);
        _assertBlocked(_req(1 * ONE, _key(2)), IAllowanceVault.BlockReason.AgentExpired);
    }

    function test_expiry_ownerCanExtendWithUpdateRules() public {
        vm.warp(block.timestamp + 10 days);
        vm.prank(owner);
        vault.updateRules(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 60 days)));
        vm.warp(block.timestamp + 45 days);
        (, IAllowanceVault.PaymentStatus s,) = _pay(_req(1 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    // ------------------------------------------------------------ keys and owners

    function test_key_isSharedAcrossAgentsOfSameOwner() public {
        address a2 = address(0xA2);
        vm.startPrank(owner);
        vault.setAgent(a2, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 1 days)));
        vault.setPayeeAllowed(a2, payee, true);
        vm.stopPrank();
        _pay(_req(1 * ONE, _key(1)));
        vm.prank(a2);
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.pay(_req(1 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.DuplicateKey));
    }

    function test_key_sameKeyForDifferentOwnersIsIndependent() public {
        address owner2 = address(0x6666);
        tok.mint(owner2, 100 * ONE);
        vm.startPrank(owner2);
        tok.approve(address(vault), type(uint256).max);
        vault.deposit(100 * ONE);
        vault.setAgent(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 1 days)));
        vault.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();

        (bytes32 id1,,) = _pay(_req(1 * ONE, _key(1)));
        IAllowanceVault.PaymentRequest memory req2 = _req(1 * ONE, _key(1));
        req2.owner = owner2;
        vm.prank(agent);
        (bytes32 id2, IAllowanceVault.PaymentStatus s,) = vault.pay(req2);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertTrue(id1 != id2, "receipt ids differ per owner");
        assertEq(vault.balanceOf(owner2), 99 * ONE);
        assertEq(vault.balanceOf(owner), 499 * ONE);
    }

    // ------------------------------------------------------------ receipt id vector (docs/test-vectors.json)

    function test_receiptId_payProducesTheVectorId() public {
        address fakeVault = 0x1111111111111111111111111111111111111111;
        address vOwner = 0x2222222222222222222222222222222222222222;
        vm.chainId(44005);
        vm.etch(fakeVault, address(vault).code); // token and registry are immutables inside the code
        AllowanceVault v = AllowanceVault(fakeVault);

        tok.mint(vOwner, 10 * ONE);
        vm.startPrank(vOwner);
        tok.approve(fakeVault, type(uint256).max);
        v.deposit(10 * ONE);
        v.setAgent(agent, _rules(DAILY, CAP, CAP, uint64(block.timestamp + 1 days)));
        v.setPayeeAllowed(agent, payee, true);
        vm.stopPrank();

        bytes32 key = 0x3649b8dc92e7f3100a7496aa07d62202930642b58ad0494349ad37fa61d827f0;
        IAllowanceVault.PaymentRequest memory req = _req(250_000, key); // 0.25 tUSD8, the vector amount
        req.owner = vOwner;
        // Same reason text as the vector, hashed here.
        req.reasonHash = keccak256(bytes("Buying the market brief for the weekly report"));
        assertEq(req.reasonHash, 0xb200ea2d9473f0868f13a134774aee675215fdfd4625302d9c52fde559cd4bdc);

        vm.prank(agent);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = v.pay(req);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(id, 0x2e9d5b7142ae32f26d5338ecffc16bf4d1066777edd3de58afcf0eebb83fb667, "vector receiptId");
        assertEq(uint8(v.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Executed));
    }

    // ------------------------------------------------------------ previewPay agrees with pay

    function test_preview_matchesPayForExecutedAndPending() public {
        (IAllowanceVault.PaymentStatus ps1,) = vault.previewPay(agent, _req(10 * ONE, _key(1)));
        (, IAllowanceVault.PaymentStatus s1,) = _pay(_req(10 * ONE, _key(1)));
        assertEq(uint8(ps1), uint8(s1));

        (IAllowanceVault.PaymentStatus ps2,) = vault.previewPay(agent, _req(30 * ONE, _key(2)));
        (, IAllowanceVault.PaymentStatus s2,) = _pay(_req(30 * ONE, _key(2)));
        assertEq(uint8(ps2), uint8(s2));
        assertEq(uint8(s2), uint8(IAllowanceVault.PaymentStatus.Pending));
    }

    function test_preview_seesDuplicateAfterPay() public {
        _pay(_req(1 * ONE, _key(1)));
        (IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.previewPay(agent, _req(1 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.DuplicateKey));
    }
}
