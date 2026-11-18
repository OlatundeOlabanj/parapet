// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultBase} from "./VaultBase.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";

/// @dev T1.3: funds, agents, rules, allowlist and previewPay.
contract AllowanceVaultTest is VaultBase {
    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, uint256 amount);
    event AgentSet(
        address indexed owner,
        address indexed agent,
        uint128 dailyBudget,
        uint128 perPaymentCap,
        uint128 approvalThreshold,
        uint64 expiry
    );
    event AgentRevoked(address indexed owner, address indexed agent);
    event PayeeAllowed(address indexed owner, address indexed agent, address indexed payee, bool allowed);

    // ------------------------------------------------------------ constructor and views

    function test_constructor_immutables() public view {
        assertEq(vault.token(), address(tok));
        assertEq(vault.registry(), address(reg));
    }

    function test_constructor_rejectsZeroAddresses() public {
        vm.expectRevert(abi.encodeWithSignature("ZeroAddress()"));
        new AllowanceVaultHarness(address(0), address(reg));
        vm.expectRevert(abi.encodeWithSignature("ZeroAddress()"));
        new AllowanceVaultHarness(address(tok), address(0));
    }

    function test_receiptIdFor_matchesFormula() public view {
        bytes32 k = _key(1);
        assertEq(vault.receiptIdFor(owner, k), keccak256(abi.encode(block.chainid, address(vault), owner, k)));
    }

    function test_receiptIdFor_matchesTestVector() public {
        // docs/test-vectors.json: chainId 44005, vault 0x1111..., owner 0x2222..., key from run-0001:step-1.
        // The vector uses a fake vault address, so deploy a vault at that address using vm.etch.
        address fakeVault = 0x1111111111111111111111111111111111111111;
        vm.chainId(44005);
        vm.etch(fakeVault, address(vault).code);
        bytes32 key = 0x3649b8dc92e7f3100a7496aa07d62202930642b58ad0494349ad37fa61d827f0;
        bytes32 expected = 0x2e9d5b7142ae32f26d5338ecffc16bf4d1066777edd3de58afcf0eebb83fb667;
        assertEq(IAllowanceVault(fakeVault).receiptIdFor(0x2222222222222222222222222222222222222222, key), expected);
        // The key itself is keccak256("run-0001:step-1").
        assertEq(keccak256(bytes("run-0001:step-1")), key);
    }

    // ------------------------------------------------------------ deposit and withdraw

    function test_deposit_creditsBalanceAndEmits() public {
        uint256 before = vault.balanceOf(owner);
        vm.expectEmit(true, false, false, true, address(vault));
        emit Deposited(owner, 25 * ONE);
        vm.prank(owner);
        vault.deposit(25 * ONE);
        assertEq(vault.balanceOf(owner), before + 25 * ONE);
        assertEq(tok.balanceOf(address(vault)), before + 25 * ONE);
    }

    function test_deposit_withoutAllowanceReverts() public {
        tok.mint(stranger, 10 * ONE);
        vm.prank(stranger);
        vm.expectRevert();
        vault.deposit(10 * ONE);
    }

    function test_deposit_balancesAreSeparatePerOwner() public {
        tok.mint(stranger, 10 * ONE);
        vm.startPrank(stranger);
        tok.approve(address(vault), 10 * ONE);
        vault.deposit(10 * ONE);
        vm.stopPrank();
        assertEq(vault.balanceOf(stranger), 10 * ONE);
        assertEq(vault.balanceOf(owner), 500 * ONE);
    }

    function test_withdraw_returnsTokensAndEmits() public {
        uint256 walletBefore = tok.balanceOf(owner);
        vm.expectEmit(true, false, false, true, address(vault));
        emit Withdrawn(owner, 100 * ONE);
        vm.prank(owner);
        vault.withdraw(100 * ONE);
        assertEq(vault.balanceOf(owner), 400 * ONE);
        assertEq(tok.balanceOf(owner), walletBefore + 100 * ONE);
    }

    function test_withdraw_fullBalanceThenOneMoreReverts() public {
        vm.startPrank(owner);
        vault.withdraw(500 * ONE);
        assertEq(vault.balanceOf(owner), 0);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(1);
        vm.stopPrank();
    }

    function test_withdraw_overBalanceReverts() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(500 * ONE + 1);
    }

    function test_withdraw_cannotTouchAnotherOwnersFunds() public {
        // stranger has no balance, even though the vault holds 500 tokens.
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(1);
    }

    function test_withdraw_deployerHasNoSpecialPower() public {
        // The test contract deployed the vault. It still has a zero balance.
        vm.expectRevert(IAllowanceVault.InsufficientVaultBalance.selector);
        vault.withdraw(1);
    }

    // ------------------------------------------------------------ setAgent and InvalidRules

    function test_setAgent_storesRulesAndEmits() public {
        address a2 = address(0xA2);
        uint64 exp = uint64(block.timestamp + 1 days);
        vm.expectEmit(true, true, false, true, address(vault));
        emit AgentSet(owner, a2, 10 * uint128(ONE), 5 * uint128(ONE), 2 * uint128(ONE), exp);
        vm.prank(owner);
        vault.setAgent(a2, _rules(10 * uint128(ONE), 5 * uint128(ONE), 2 * uint128(ONE), exp));

        (IAllowanceVault.Rules memory r, bool exists, bool revoked) = vault.getAgent(owner, a2);
        assertTrue(exists);
        assertFalse(revoked);
        assertEq(r.dailyBudget, 10 * uint128(ONE));
        assertEq(r.perPaymentCap, 5 * uint128(ONE));
        assertEq(r.approvalThreshold, 2 * uint128(ONE));
        assertEq(r.expiry, exp);
    }

    function test_getAgent_unknownAgent() public view {
        (IAllowanceVault.Rules memory r, bool exists, bool revoked) = vault.getAgent(owner, stranger);
        assertFalse(exists);
        assertFalse(revoked);
        assertEq(r.dailyBudget, 0);
    }

    function test_setAgent_agentsAreScopedPerOwner() public view {
        (, bool exists,) = vault.getAgent(stranger, agent);
        assertFalse(exists, "another owner does not own this agent");
    }

    function test_setAgent_invalid_expiryNotInFuture() public {
        vm.startPrank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 5, 2, uint64(block.timestamp)));
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 5, 2, uint64(block.timestamp - 1)));
        vm.stopPrank();
    }

    function test_setAgent_invalid_capZero() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 0, 0, uint64(block.timestamp + 1)));
    }

    function test_setAgent_invalid_capAboveDaily() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 11, 5, uint64(block.timestamp + 1)));
    }

    function test_setAgent_invalid_thresholdAboveCap() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 5, 6, uint64(block.timestamp + 1)));
    }

    function test_setAgent_valid_edgeValues() public {
        vm.startPrank(owner);
        // cap equals daily, threshold equals cap, expiry is one second ahead.
        vault.setAgent(address(0xA2), _rules(10, 10, 10, uint64(block.timestamp + 1)));
        // threshold 0 (every payment waits).
        vault.setAgent(address(0xA3), _rules(10, 5, 0, uint64(block.timestamp + 1)));
        // threshold max with cap max (nothing waits).
        vault.setAgent(
            address(0xA4),
            _rules(type(uint128).max, type(uint128).max, type(uint128).max, uint64(block.timestamp + 1))
        );
        vm.stopPrank();
        (, bool e2,) = vault.getAgent(owner, address(0xA2));
        (, bool e3,) = vault.getAgent(owner, address(0xA3));
        (, bool e4,) = vault.getAgent(owner, address(0xA4));
        assertTrue(e2 && e3 && e4);
    }

    function test_setAgent_invalidRulesStoreNothing() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.setAgent(address(0xA2), _rules(10, 0, 0, uint64(block.timestamp + 1)));
        (, bool exists,) = vault.getAgent(owner, address(0xA2));
        assertFalse(exists);
    }

    function test_setAgent_onLiveAgentReplacesRules() public {
        vm.prank(owner);
        vault.setAgent(agent, _rules(200 * uint128(ONE), 80 * uint128(ONE), 30 * uint128(ONE), uint64(block.timestamp + 5 days)));
        (IAllowanceVault.Rules memory r,,) = vault.getAgent(owner, agent);
        assertEq(r.dailyBudget, 200 * uint128(ONE));
    }

    // ------------------------------------------------------------ updateRules

    function test_updateRules_changesRulesAndEmits() public {
        uint64 exp = uint64(block.timestamp + 9 days);
        vm.expectEmit(true, true, false, true, address(vault));
        emit AgentSet(owner, agent, 300 * uint128(ONE), 90 * uint128(ONE), 40 * uint128(ONE), exp);
        vm.prank(owner);
        vault.updateRules(agent, _rules(300 * uint128(ONE), 90 * uint128(ONE), 40 * uint128(ONE), exp));
        (IAllowanceVault.Rules memory r,,) = vault.getAgent(owner, agent);
        assertEq(r.perPaymentCap, 90 * uint128(ONE));
        assertEq(r.expiry, exp);
    }

    function test_updateRules_unknownAgent() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.updateRules(stranger, _rules(10, 5, 2, uint64(block.timestamp + 1)));
    }

    function test_updateRules_invalidRules() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.InvalidRules.selector);
        vault.updateRules(agent, _rules(10, 11, 2, uint64(block.timestamp + 1)));
    }

    function test_updateRules_onlyTheOwnerOfTheAgent() public {
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.updateRules(agent, _rules(10, 5, 2, uint64(block.timestamp + 1)));
    }

    // ------------------------------------------------------------ revoke is permanent

    function test_revoke_setsFlagAndEmits() public {
        vm.expectEmit(true, true, false, false, address(vault));
        emit AgentRevoked(owner, agent);
        vm.prank(owner);
        vault.revokeAgent(agent);
        (, bool exists, bool revoked) = vault.getAgent(owner, agent);
        assertTrue(exists);
        assertTrue(revoked);
    }

    function test_revoke_setAgentOnRevokedAddressReverts() public {
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vm.expectRevert(IAllowanceVault.AgentAlreadyRevoked.selector);
        vault.setAgent(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 1 days)));
        vm.stopPrank();
        (, , bool revoked) = vault.getAgent(owner, agent);
        assertTrue(revoked, "still revoked");
    }

    function test_revoke_updateRulesOnRevokedReverts() public {
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vm.expectRevert(IAllowanceVault.AgentAlreadyRevoked.selector);
        vault.updateRules(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 1 days)));
        vm.stopPrank();
    }

    function test_revoke_twiceReverts() public {
        vm.startPrank(owner);
        vault.revokeAgent(agent);
        vm.expectRevert(IAllowanceVault.AgentAlreadyRevoked.selector);
        vault.revokeAgent(agent);
        vm.stopPrank();
    }

    function test_revoke_unknownAgentReverts() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.revokeAgent(stranger);
    }

    function test_revoke_afterExpiryStillRevoked() public {
        vm.prank(owner);
        vault.revokeAgent(agent);
        vm.warp(block.timestamp + 365 days);
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.AgentAlreadyRevoked.selector);
        vault.setAgent(agent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 1 days)));
    }

    function test_revoke_onlyAffectsTheCallersOwnAgent() public {
        // stranger cannot revoke owner's agent: for stranger the agent does not exist.
        vm.prank(stranger);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.revokeAgent(agent);
        (, , bool revoked) = vault.getAgent(owner, agent);
        assertFalse(revoked);
    }

    // ------------------------------------------------------------ allowlist

    function test_setPayeeAllowed_togglesAndEmits() public {
        address p2 = address(0x4444);
        assertFalse(vault.isPayeeAllowed(owner, agent, p2));
        vm.expectEmit(true, true, true, true, address(vault));
        emit PayeeAllowed(owner, agent, p2, true);
        vm.prank(owner);
        vault.setPayeeAllowed(agent, p2, true);
        assertTrue(vault.isPayeeAllowed(owner, agent, p2));
        vm.prank(owner);
        vault.setPayeeAllowed(agent, p2, false);
        assertFalse(vault.isPayeeAllowed(owner, agent, p2));
    }

    function test_setPayeeAllowed_isPerAgent() public {
        address a2 = address(0xA2);
        vm.startPrank(owner);
        vault.setAgent(a2, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 1 days)));
        vm.stopPrank();
        assertTrue(vault.isPayeeAllowed(owner, agent, payee));
        assertFalse(vault.isPayeeAllowed(owner, a2, payee));
    }

    function test_setPayeeAllowed_unknownAgentReverts() public {
        vm.prank(owner);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.setPayeeAllowed(stranger, payee, true);
    }

    // ------------------------------------------------------------ previewPay basics (full matrix in T1.4)

    function test_previewPay_unknownAgentReverts() public {
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.previewPay(stranger, _req(10 * ONE, _key(1)));
    }

    function test_previewPay_okWhenAllChecksPass() public view {
        (IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.previewPay(agent, _req(10 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Executed));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.None));
    }

    function test_previewPay_pendingAboveThreshold() public view {
        (IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = vault.previewPay(agent, _req(30 * ONE, _key(1)));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.None));
    }

    function test_previewPay_changesNoState() public view {
        uint256 bal = vault.balanceOf(owner);
        vault.previewPay(agent, _req(10 * ONE, _key(1)));
        assertEq(vault.balanceOf(owner), bal);
        assertEq(vault.spentToday(owner, agent), 0);
        assertEq(uint8(vault.getReceipt(vault.receiptIdFor(owner, _key(1))).status), 0);
    }
}

/// @dev Same code as the vault, exists only so the constructor revert can be tested with vm.expectRevert.
import {AllowanceVault} from "../src/AllowanceVault.sol";

contract AllowanceVaultHarness is AllowanceVault {
    constructor(address t, address r) AllowanceVault(t, r) {}
}
