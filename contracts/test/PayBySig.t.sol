// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {VaultBase} from "./VaultBase.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {IAllowanceVault} from "../src/interfaces/IAllowanceVault.sol";
import {ReentrantToken, ReentrantActor} from "./mocks/ReentrantToken.sol";

/// @dev T1.14, INTERFACES 1.5: payBySig, the gasless agent payment. The digest is built here with its own code (not the
///      vault's), plus one vector made by ethers, so a mistake in the vault's encoding cannot hide behind itself.
contract PayBySigTest is VaultBase {
    bytes32 internal constant T_DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant T_INTENT = keccak256(
        "PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)"
    );
    uint256 internal constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
    bytes4 internal constant GUARD = bytes4(keccak256("ReentrancyGuardReentrantCall()"));

    uint256 internal constant SIGNER_PK = 0xA11CE5EED;
    address internal signer;
    address internal relayer = address(0xBEEF);

    event PaymentExecuted(
        bytes32 indexed receiptId, address indexed owner, address indexed agent, address payee, uint128 amount, bytes32 invoiceId, bytes32 reasonHash
    );
    event PaymentQueued(
        bytes32 indexed receiptId, address indexed owner, address indexed agent, address payee, uint128 amount, bytes32 invoiceId, bytes32 reasonHash
    );
    event PaymentBlocked(
        address indexed owner, address indexed agent, bytes32 indexed idempotencyKey, address payee, uint128 amount, IAllowanceVault.BlockReason reason, bytes32 reasonHash
    );

    function setUp() public override {
        super.setUp();
        signer = vm.addr(SIGNER_PK); // an agent that never sends a transaction, holds no ETH and no tUSD8
        vm.startPrank(owner);
        vault.setAgent(signer, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        vault.setPayeeAllowed(signer, payee, true);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ helpers (independent of the vault's own code)

    function _domain(address verifying, uint256 chainId) internal pure returns (bytes32) {
        return keccak256(abi.encode(T_DOMAIN, keccak256("Parapet"), keccak256("1"), chainId, verifying));
    }

    function _digest(address verifying, uint256 chainId, IAllowanceVault.PaymentRequest memory r, uint256 deadline) internal pure returns (bytes32) {
        bytes32 sh = keccak256(abi.encode(T_INTENT, r.owner, r.payee, r.amount, r.payeeNameHash, r.invoiceId, r.reasonHash, r.idempotencyKey, deadline));
        return keccak256(abi.encodePacked("\x19\x01", _domain(verifying, chainId), sh));
    }

    function _signDigest(uint256 pk, bytes32 digest) internal returns (bytes memory) {
        (uint8 v, bytes32 r_, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r_, s, v);
    }

    function _sign(IAllowanceVault.PaymentRequest memory r, uint256 deadline) internal returns (bytes memory) {
        return _signDigest(SIGNER_PK, _digest(address(vault), block.chainid, r, deadline));
    }

    function _dl() internal view returns (uint256) {
        return block.timestamp + 120; // the SDK and engine default
    }

    function _send(IAllowanceVault.PaymentRequest memory r, uint256 deadline, bytes memory sig)
        internal
        returns (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason why)
    {
        vm.prank(relayer);
        return vault.payBySig(r, deadline, sig);
    }

    function _executed(IAllowanceVault.PaymentStatus s) internal pure returns (bool) {
        return s == IAllowanceVault.PaymentStatus.Executed;
    }

    // ------------------------------------------------------------ the domain

    function test_domain_matchesIndependentConstruction() public view {
        assertEq(vault.DOMAIN_SEPARATOR(), _domain(address(vault), block.chainid));
        assertEq(IAllowanceVault(address(vault)).DOMAIN_SEPARATOR(), _domain(address(vault), block.chainid), "also through the interface");
    }

    function test_domain_followsTheChainId_afterAFork() public {
        bytes32 original = vault.DOMAIN_SEPARATOR();
        vm.chainId(1);
        assertEq(vault.DOMAIN_SEPARATOR(), _domain(address(vault), 1), "recomputed for the new chain");
        assertTrue(vault.DOMAIN_SEPARATOR() != original);
        vm.chainId(31337);
        assertEq(vault.DOMAIN_SEPARATOR(), original, "and back");
    }

    function test_domain_differsPerVault() public {
        AllowanceVault v2 = new AllowanceVault(address(tok), address(reg));
        assertTrue(v2.DOMAIN_SEPARATOR() != vault.DOMAIN_SEPARATOR());
        assertEq(v2.DOMAIN_SEPARATOR(), _domain(address(v2), block.chainid));
    }

    /// A vector made by ethers (TypedDataEncoder and Wallet.signTypedData), a separate implementation: domain separator,
    /// digest and a real signature, for chain 44005 and a vault at 0x1111...1111. The vault, placed at that address, must
    /// agree on the domain separator, and must accept ethers' own signature and execute the payment.
    function test_vector_ethersDomainDigestAndSignature() public {
        address fakeVault = 0x1111111111111111111111111111111111111111;
        address vOwner = 0x2222222222222222222222222222222222222222;
        address vPayee = 0x3333333333333333333333333333333333333333;
        address vAgent = 0x45d85674768C2Ef6DB5Ded790d7A9486f44c7a31;
        uint256 vDeadline = 1795000120;
        vm.warp(1795000000);
        vm.chainId(44005);
        vm.etch(fakeVault, address(vault).code); // the token and the registry are immutables inside the code
        AllowanceVault v = AllowanceVault(fakeVault);

        assertEq(v.DOMAIN_SEPARATOR(), 0x368a41c18d9665757d8f60d06b6cb8a7e4817e2b313b5feaf5cb3f73486366ff, "domain separator, from ethers");

        IAllowanceVault.PaymentRequest memory req = IAllowanceVault.PaymentRequest({
            owner: vOwner,
            payee: vPayee,
            amount: 250_000,
            payeeNameHash: ACME, // keccak256("acme data ltd")
            invoiceId: keccak256("invoice-1"),
            reasonHash: 0xb200ea2d9473f0868f13a134774aee675215fdfd4625302d9c52fde559cd4bdc,
            idempotencyKey: 0x3649b8dc92e7f3100a7496aa07d62202930642b58ad0494349ad37fa61d827f0
        });
        bytes32 expectedDigest = 0x2eb473728bad9b7c20f4ba57c37ac1e8bfa67ee5441d0193dd2630c84e1f4b96; // from ethers
        assertEq(_digest(fakeVault, 44005, req, vDeadline), expectedDigest, "the test's own encoding equals ethers");

        // ethers' signature as r, s, v constants (PUSH32 in the bytecode, not a data blob the opcode scan would misread)
        bytes32 r_ = 0x83f3856c69b539a3404f1bcf3595b50e9e51da7853f3885d4d4c4790f500131c;
        bytes32 s_ = 0x5d1c520a0e17e098d56b794b575d0da50a9ebc82b52fd4c8a94a3a1f65866e51;
        uint8 v_ = 27;
        bytes memory sig = abi.encodePacked(r_, s_, v_);
        assertEq(sig.length, 65);
        assertEq(ecrecover(expectedDigest, v_, r_, s_), vAgent, "ethers' signature recovers to the ethers agent, no vault code involved");

        // Set the scene: the name ACME now belongs to the vector payee, the owner has funds, the agent and the payee are set.
        vm.prank(payee);
        reg.transferName(ACME, vPayee);
        tok.mint(vOwner, 5 * ONE);
        vm.startPrank(vOwner);
        tok.approve(fakeVault, type(uint256).max);
        v.deposit(5 * ONE);
        v.setAgent(vAgent, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        v.setPayeeAllowed(vAgent, vPayee, true);
        vm.stopPrank();

        vm.prank(relayer);
        (bytes32 id, IAllowanceVault.PaymentStatus st, IAllowanceVault.BlockReason why) = v.payBySig(req, vDeadline, sig);
        assertEq(uint8(why), uint8(IAllowanceVault.BlockReason.None));
        assertEq(uint8(st), uint8(IAllowanceVault.PaymentStatus.Executed), "ethers' signature executes the payment");
        assertEq(v.getReceipt(id).agent, vAgent);
        assertEq(tok.balanceOf(vPayee), 250_000);
    }

    // ------------------------------------------------------------ a valid signature

    function test_valid_executesAndRecordsTheSignerNotTheRelayer() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes32 expectedId = vault.receiptIdFor(owner, req.idempotencyKey);
        bytes memory sig = _sign(req, dl);

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentExecuted(expectedId, owner, signer, payee, req.amount, req.invoiceId, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason why) = _send(req, dl, sig);

        assertEq(id, expectedId);
        assertTrue(_executed(s));
        assertEq(uint8(why), uint8(IAllowanceVault.BlockReason.None));
        IAllowanceVault.Receipt memory rc = vault.getReceipt(id);
        assertEq(rc.agent, signer, "the agent on the receipt is the signer");
        assertEq(rc.owner, owner);
        assertEq(rc.payee, payee);
        assertEq(rc.amount, req.amount);
        assertEq(tok.balanceOf(payee), 10 * ONE);
        assertEq(vault.balanceOf(owner), 490 * ONE);
        assertEq(vault.spentToday(owner, signer), 10 * ONE, "the signer's budget is used, not the relayer's");
    }

    function test_valid_relayerHasNoRightsAndIsNotRecorded() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        _send(req, dl, sig);
        (, bool exists,) = vault.getAgent(owner, relayer);
        assertFalse(exists, "the relayer is not an agent");
        assertEq(vault.spentToday(owner, relayer), 0);
        assertEq(tok.balanceOf(relayer), 0, "the relayer received nothing");
    }

    function test_valid_signerNeedsNoEthAndNoTokens() public {
        assertEq(signer.balance, 0);
        assertEq(tok.balanceOf(signer), 0);
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        (, IAllowanceVault.PaymentStatus s,) = _send(req, dl, _sign(req, dl));
        assertTrue(_executed(s));
        assertEq(signer.balance, 0, "still no ETH: the relayer paid the gas");
        assertEq(tok.balanceOf(signer), 0);
    }

    function test_valid_anyoneCanRelay_includingTheOwnerAndTheSigner() public {
        IAllowanceVault.PaymentRequest memory r1 = _req(1 * ONE, _key(1));
        IAllowanceVault.PaymentRequest memory r2 = _req(1 * ONE, _key(2));
        IAllowanceVault.PaymentRequest memory r3 = _req(1 * ONE, _key(3));
        uint256 dl = _dl();
        vm.prank(owner);
        (, IAllowanceVault.PaymentStatus a,) = vault.payBySig(r1, dl, _sign(r1, dl));
        vm.prank(signer);
        (, IAllowanceVault.PaymentStatus b,) = vault.payBySig(r2, dl, _sign(r2, dl));
        vm.prank(address(0x1234));
        (, IAllowanceVault.PaymentStatus c,) = vault.payBySig(r3, dl, _sign(r3, dl));
        assertTrue(_executed(a) && _executed(b) && _executed(c));
        assertEq(vault.getReceipt(vault.receiptIdFor(owner, r1.idempotencyKey)).agent, signer);
    }

    function test_valid_aboveThreshold_queues_thenOwnerApproves() public {
        IAllowanceVault.PaymentRequest memory req = _req(30 * ONE, _key(1));
        uint256 dl = _dl();
        bytes32 expectedId = vault.receiptIdFor(owner, req.idempotencyKey);
        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentQueued(expectedId, owner, signer, payee, req.amount, req.invoiceId, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s,) = _send(req, dl, _sign(req, dl));
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.Pending));
        assertEq(tok.balanceOf(payee), 0);
        vm.prank(owner);
        vault.approvePayment(id);
        assertEq(tok.balanceOf(payee), 30 * ONE);
        assertEq(vault.getReceipt(id).agent, signer);
    }

    function test_valid_sameOutcomeAsPay_onTwinVault() public {
        AllowanceVault twin = new AllowanceVault(address(tok), address(reg));
        vm.startPrank(owner);
        tok.approve(address(twin), type(uint256).max);
        twin.deposit(500 * ONE);
        twin.setAgent(signer, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        twin.setPayeeAllowed(signer, payee, true);
        vm.stopPrank();

        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(7));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);

        vm.recordLogs();
        (, IAllowanceVault.PaymentStatus s1, IAllowanceVault.BlockReason r1) = _send(req, dl, sig);
        Vm.Log[] memory viaSig = vm.getRecordedLogs();

        vm.recordLogs();
        vm.prank(signer);
        (, IAllowanceVault.PaymentStatus s2, IAllowanceVault.BlockReason r2) = twin.pay(req);
        Vm.Log[] memory viaPay = vm.getRecordedLogs();

        assertEq(uint8(s1), uint8(s2));
        assertEq(uint8(r1), uint8(r2));
        IAllowanceVault.Receipt memory a = vault.getReceipt(vault.receiptIdFor(owner, req.idempotencyKey));
        IAllowanceVault.Receipt memory b = twin.getReceipt(twin.receiptIdFor(owner, req.idempotencyKey));
        assertEq(a.agent, b.agent);
        assertEq(a.amount, b.amount);
        assertEq(uint8(a.status), uint8(b.status));
        assertEq(a.payee, b.payee);
        assertEq(vault.balanceOf(owner), twin.balanceOf(owner));

        // the vault's own events are the same: same names, same agent, same data (only the receipt id differs, it holds the vault address)
        uint256 matched;
        for (uint256 i = 0; i < viaSig.length; i++) {
            if (viaSig[i].emitter != address(vault)) continue;
            for (uint256 j = 0; j < viaPay.length; j++) {
                if (viaPay[j].emitter != address(twin)) continue;
                if (viaSig[i].topics[0] == viaPay[j].topics[0]) {
                    assertEq(viaSig[i].topics[2], viaPay[j].topics[2], "owner");
                    assertEq(viaSig[i].topics[3], viaPay[j].topics[3], "agent");
                    assertEq(viaSig[i].data, viaPay[j].data, "data");
                    matched++;
                }
            }
        }
        assertEq(matched, 1, "PaymentExecuted from both");
    }

    // ------------------------------------------------------------ signatures that must be refused

    function test_wrongSigner_notConfigured_reverts_UnknownAgent() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _signDigest(0xBADBADBAD, _digest(address(vault), block.chainid, req, dl));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, sig);
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_ownerKeyIsNotAnAgent() public {
        uint256 ownerPk = 0x0123456789;
        address ownerFromKey = vm.addr(ownerPk);
        tok.mint(ownerFromKey, 10 * ONE);
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.owner = ownerFromKey;
        uint256 dl = _dl();
        bytes memory sig = _signDigest(ownerPk, _digest(address(vault), block.chainid, req, dl));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, sig);
    }

    function test_unknownAgent_signerBelongsToAnotherOwner_reverts() public {
        // `signer` is an agent of `owner`. Another owner never configured it, so an intent for that owner is refused.
        address owner2 = address(0x6666);
        tok.mint(owner2, 100 * ONE);
        vm.startPrank(owner2);
        tok.approve(address(vault), type(uint256).max);
        vault.deposit(100 * ONE);
        vm.stopPrank();
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        req.owner = owner2;
        uint256 dl = _dl();
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, _sign(req, dl));
        assertEq(vault.balanceOf(owner2), 100 * ONE, "the other owner is untouched");
    }

    function test_expiredDeadline_reverts_SignatureExpired() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = block.timestamp - 1;
        bytes memory sig = _sign(req, dl);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
        vault.payBySig(req, dl, sig);
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_deadline_boundary_isInclusive() public {
        IAllowanceVault.PaymentRequest memory r1 = _req(1 * ONE, _key(1));
        (, IAllowanceVault.PaymentStatus s,) = _send(r1, block.timestamp, _sign(r1, block.timestamp)); // block.timestamp == deadline is still valid
        assertTrue(_executed(s));
        IAllowanceVault.PaymentRequest memory r2 = _req(1 * ONE, _key(2));
        uint256 dl = block.timestamp;
        bytes memory sig = _sign(r2, dl);
        vm.warp(block.timestamp + 1);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
        vault.payBySig(r2, dl, sig); // one second later it is not
    }

    function test_deadline_isCheckedBeforeTheSignature() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
        vault.payBySig(req, block.timestamp - 1, hex"deadbeef");
    }

    function test_highS_isRefused_whileTheLowSTwinWorks() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes32 digest = _digest(address(vault), block.chainid, req, dl);
        (uint8 v, bytes32 r_, bytes32 s) = vm.sign(SIGNER_PK, digest);
        assertLe(uint256(s), N / 2, "the signer's own signature is low-s");

        bytes32 sHigh = bytes32(N - uint256(s));
        uint8 vHigh = v == 27 ? 28 : 27;
        assertEq(ecrecover(digest, vHigh, r_, sHigh), signer, "the high-s twin really is the same signature for ecrecover");

        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.BadSignature.selector);
        vault.payBySig(req, dl, abi.encodePacked(r_, sHigh, vHigh));
        assertEq(tok.balanceOf(payee), 0, "nothing paid through the malleable form");

        (, IAllowanceVault.PaymentStatus st,) = _send(req, dl, abi.encodePacked(r_, s, v));
        assertTrue(_executed(st), "the canonical form works");
    }

    function test_malformedSignature_reverts_BadSignature() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes32 digest = _digest(address(vault), block.chainid, req, dl);
        (uint8 v, bytes32 r_, bytes32 s) = vm.sign(SIGNER_PK, digest);
        bytes[9] memory bad = [
            bytes(""), // empty
            abi.encodePacked(r_, s), // 64 bytes: compact form without v is not accepted
            abi.encodePacked(r_, s, v, uint8(0)), // 66 bytes
            abi.encodePacked(r_, s, uint8(0)), // v = 0
            abi.encodePacked(r_, s, uint8(1)), // v = 1
            abi.encodePacked(r_, s, uint8(29)), // v = 29
            abi.encodePacked(r_, s, uint8(255)), // v = 255
            new bytes(65), // all zero: ecrecover returns the zero address
            abi.encodePacked(bytes32(0), s, v) // r = 0
        ];
        for (uint256 i = 0; i < bad.length; i++) {
            vm.prank(relayer);
            vm.expectRevert(IAllowanceVault.BadSignature.selector);
            vault.payBySig(req, dl, bad[i]);
        }
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_noContractSignatures_ECDSAOnly() public {
        // A contract cannot be an agent through payBySig: there is no ERC-1271 path. A made-up 65 byte blob is just bad.
        IAllowanceVault.PaymentRequest memory req = _req(1 * ONE, _key(1));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.BadSignature.selector);
        vault.payBySig(req, _dl(), new bytes(65));
    }

    // ------------------------------------------------------------ the domain is part of the signature

    function test_wrongChainId_inTheDomain_reverts_UnknownAgent() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _signDigest(SIGNER_PK, _digest(address(vault), block.chainid + 1, req, dl));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector); // a different domain recovers a different, unknown address
        vault.payBySig(req, dl, sig);
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_wrongVault_inTheDomain_reverts_UnknownAgent() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _signDigest(SIGNER_PK, _digest(address(0xDEAD), block.chainid, req, dl));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, sig);
    }

    function test_signatureForAnotherVault_cannotBeReplayedHere() public {
        AllowanceVault v2 = new AllowanceVault(address(tok), address(reg));
        vm.startPrank(owner);
        tok.approve(address(v2), type(uint256).max);
        v2.deposit(100 * ONE);
        v2.setAgent(signer, _rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)));
        v2.setPayeeAllowed(signer, payee, true);
        vm.stopPrank();
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory forV2 = _signDigest(SIGNER_PK, _digest(address(v2), block.chainid, req, dl));
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, forV2); // the same agent, the same owner, the same fields, a different vault
        vm.prank(relayer);
        (, IAllowanceVault.PaymentStatus s,) = v2.payBySig(req, dl, forV2);
        assertTrue(_executed(s), "and it does work where it was meant for");
    }

    function test_signedOnOneChain_isRefusedAfterTheChainIdChanges() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        vm.chainId(1);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector);
        vault.payBySig(req, dl, sig);
    }

    // ------------------------------------------------------------ the relayer cannot change a single field

    function _assertTamperRefused(IAllowanceVault.PaymentRequest memory tampered, uint256 deadline, bytes memory sig) internal {
        address attacker = address(0xA77AC);
        uint256 attackerBefore = tok.balanceOf(attacker);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.UnknownAgent.selector); // the changed fields recover an unrelated, unknown address
        vault.payBySig(tampered, deadline, sig);
        assertEq(tok.balanceOf(payee), 0);
        assertEq(tok.balanceOf(attacker), attackerBefore);
        assertEq(vault.balanceOf(owner), 500 * ONE);
    }

    /// A real copy. `memory t = req` only copies the reference, so changing t would change req as well.
    function _copy(IAllowanceVault.PaymentRequest memory r) internal pure returns (IAllowanceVault.PaymentRequest memory) {
        return IAllowanceVault.PaymentRequest({
            owner: r.owner, payee: r.payee, amount: r.amount, payeeNameHash: r.payeeNameHash,
            invoiceId: r.invoiceId, reasonHash: r.reasonHash, idempotencyKey: r.idempotencyKey
        });
    }

    function _signedRequest() internal returns (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) {
        req = _req(10 * ONE, _key(1));
        dl = _dl();
        sig = _sign(req, dl);
    }

    function _assertOriginalStillWorks(IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) internal {
        (, IAllowanceVault.PaymentStatus s,) = _send(req, dl, sig);
        assertTrue(_executed(s), "the untouched intent is valid, so the refusal above was about the change");
    }

    function test_tampered_owner() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.owner = address(0x6666);
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_payee() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.payee = address(0xA77AC); // redirecting the money
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_amount() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.amount = req.amount + 1;
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_payeeNameHash() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.payeeNameHash = ACME_LIMITED;
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_invoiceId() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.invoiceId = keccak256("another invoice");
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_reasonHash() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.reasonHash = keccak256("another reason");
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_idempotencyKey() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        IAllowanceVault.PaymentRequest memory t = _copy(req);
        t.idempotencyKey = _key(99);
        _assertTamperRefused(t, dl, sig);
        _assertOriginalStillWorks(req, dl, sig);
    }

    function test_tampered_deadline() public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        _assertTamperRefused(req, dl + 1 hours, sig); // a relayer cannot stretch the deadline
        _assertOriginalStillWorks(req, dl, sig);
    }

    // ------------------------------------------------------------ replay, and the intent that was blocked

    function test_replay_executedIntent_isBlockedAsDuplicate_andPaysOnce() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        (bytes32 id, IAllowanceVault.PaymentStatus s1,) = _send(req, dl, sig);
        assertTrue(_executed(s1));

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentBlocked(owner, signer, req.idempotencyKey, payee, req.amount, IAllowanceVault.BlockReason.DuplicateKey, req.reasonHash);
        vm.prank(address(0xCAFE)); // another relayer
        (bytes32 id2, IAllowanceVault.PaymentStatus s2, IAllowanceVault.BlockReason r2) = vault.payBySig(req, dl, sig);

        assertEq(id2, id);
        assertEq(uint8(s2), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r2), uint8(IAllowanceVault.BlockReason.DuplicateKey));
        assertEq(tok.balanceOf(payee), 10 * ONE, "paid once");
        assertEq(uint8(vault.getReceipt(id).status), uint8(IAllowanceVault.PaymentStatus.Executed), "the receipt is untouched");
    }

    function test_replay_afterTheDeadline_isRefusedBeforeAnythingElse() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        _send(req, dl, sig);
        vm.warp(dl + 1);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
        vault.payBySig(req, dl, sig);
    }

    function test_blockedIntent_isNotConsumed_andWorksAfterTheRuleIsFixed() public {
        IAllowanceVault.PaymentRequest memory req = _req(CAP + 1 * ONE, _key(1)); // above the per payment cap
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);

        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentBlocked(owner, signer, req.idempotencyKey, payee, req.amount, IAllowanceVault.BlockReason.ExceedsPerPaymentCap, req.reasonHash);
        (bytes32 id, IAllowanceVault.PaymentStatus s1, IAllowanceVault.BlockReason r1) = _send(req, dl, sig);
        assertEq(uint8(s1), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r1), uint8(IAllowanceVault.BlockReason.ExceedsPerPaymentCap));
        assertEq(uint8(vault.getReceipt(id).status), 0, "a block stores nothing");

        // the owner raises the cap, the very same signed intent is submitted again
        vm.prank(owner);
        vault.updateRules(signer, _rules(DAILY, CAP + 5 * uint128(ONE), CAP + 5 * uint128(ONE), uint64(block.timestamp + 30 days)));
        (, IAllowanceVault.PaymentStatus s2,) = _send(req, dl, sig);
        assertTrue(_executed(s2), "the blocked intent was not consumed");
        assertEq(tok.balanceOf(payee), req.amount);
    }

    function test_blockedIntent_diesWithItsDeadline() public {
        IAllowanceVault.PaymentRequest memory req = _req(CAP + 1 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        _send(req, dl, sig); // blocked
        vm.prank(owner);
        vault.updateRules(signer, _rules(DAILY, CAP + 5 * uint128(ONE), CAP + 5 * uint128(ONE), uint64(block.timestamp + 30 days)));
        vm.warp(dl + 1);
        vm.prank(relayer);
        vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
        vault.payBySig(req, dl, sig);
    }

    function test_blocked_reasons_followTheSameOrderAsPay() public {
        uint256 dl = _dl();
        // amount zero
        IAllowanceVault.PaymentRequest memory z = _req(0, _key(1));
        (, , IAllowanceVault.BlockReason rz) = _send(z, dl, _sign(z, dl));
        assertEq(uint8(rz), uint8(IAllowanceVault.BlockReason.AmountZero));
        // payee not allowed
        vm.prank(owner);
        vault.setPayeeAllowed(signer, payee, false);
        IAllowanceVault.PaymentRequest memory na = _req(1 * ONE, _key(2));
        (, , IAllowanceVault.BlockReason rn) = _send(na, dl, _sign(na, dl));
        assertEq(uint8(rn), uint8(IAllowanceVault.BlockReason.PayeeNotAllowed));
        // unregistered name
        vm.prank(owner);
        vault.setPayeeAllowed(signer, payee, true);
        IAllowanceVault.PaymentRequest memory nr = _req(1 * ONE, _key(3));
        nr.payeeNameHash = ACME_LIMITED;
        (, , IAllowanceVault.BlockReason rr) = _send(nr, dl, _sign(nr, dl));
        assertEq(uint8(rr), uint8(IAllowanceVault.BlockReason.PayeeNotRegistered));
        // insufficient balance
        vm.prank(owner);
        vault.withdraw(500 * ONE);
        IAllowanceVault.PaymentRequest memory ib = _req(1 * ONE, _key(4));
        (, , IAllowanceVault.BlockReason ri) = _send(ib, dl, _sign(ib, dl));
        assertEq(uint8(ri), uint8(IAllowanceVault.BlockReason.InsufficientBalance));
    }

    // ------------------------------------------------------------ revoked and expired agents

    function test_revokedAgent_isBlockedNotReverted_andBlockedEventNamesTheSigner() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        vm.prank(owner);
        vault.revokeAgent(signer);
        vm.expectEmit(true, true, true, true, address(vault));
        emit PaymentBlocked(owner, signer, req.idempotencyKey, payee, req.amount, IAllowanceVault.BlockReason.AgentRevoked, req.reasonHash);
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _send(req, dl, sig);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.AgentRevoked));
        assertEq(tok.balanceOf(payee), 0);
    }

    function test_revokedAfterSigning_theOldSignatureIsDead() public {
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        vm.prank(owner);
        vault.revokeAgent(signer);
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _send(req, dl, sig);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.AgentRevoked));
    }

    function test_expiredAgent_isBlockedNotReverted() public {
        (IAllowanceVault.Rules memory rules,,) = vault.getAgent(owner, signer);
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = uint256(rules.expiry) + 1 days; // the signature itself stays valid long after the agent expires
        bytes memory sig = _sign(req, dl);
        vm.warp(uint256(rules.expiry) + 1);
        (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _send(req, dl, sig);
        assertEq(uint8(s), uint8(IAllowanceVault.PaymentStatus.None));
        assertEq(uint8(r), uint8(IAllowanceVault.BlockReason.AgentExpired));
        assertEq(tok.balanceOf(payee), 0);
    }

    // ------------------------------------------------------------ reentrancy through the token

    ReentrantToken internal rtok;
    AllowanceVault internal rvault;
    ReentrantActor internal actor;

    function _setupReentrancy() internal {
        rtok = new ReentrantToken();
        rvault = new AllowanceVault(address(rtok), address(reg));
        actor = new ReentrantActor(IAllowanceVault(address(rvault)), rtok);
        rtok.mint(address(actor), 1_000 * ONE);
        // the actor is the owner, the agent is the signer key: it never sends a transaction
        actor.setupWithAgent(_rules(DAILY, CAP, THRESHOLD, uint64(block.timestamp + 30 days)), signer, payee, 500 * ONE);
    }

    function _rIntent(uint256 amount, bytes32 key, uint256 dl) internal returns (IAllowanceVault.PaymentRequest memory req, bytes memory sig) {
        req = _req(amount, key);
        req.owner = address(actor);
        sig = _signDigest(SIGNER_PK, _digest(address(rvault), block.chainid, req, dl));
    }

    function _assertReentryBlocked() internal view {
        assertEq(actor.attempts(), 1, "the hook ran once");
        assertFalse(actor.reentrySucceeded(), "re-entry must not succeed");
        assertEq(actor.lastError(), GUARD, "stopped by the reentrancy guard");
        assertEq(rtok.balanceOf(address(rvault)), rvault.balanceOf(address(actor)), "the vault still holds exactly what it owes");
    }

    function test_reentrancy_payBySigInsidePayBySig_isBlocked() public {
        _setupReentrancy();
        uint256 dl = _dl();
        (IAllowanceVault.PaymentRequest memory outer, bytes memory outerSig) = _rIntent(10 * ONE, _key(1), dl);
        (IAllowanceVault.PaymentRequest memory inner, bytes memory innerSig) = _rIntent(10 * ONE, _key(2), dl);
        actor.prepareSig(inner, dl, innerSig);

        vm.prank(relayer);
        (, IAllowanceVault.PaymentStatus s,) = rvault.payBySig(outer, dl, outerSig);
        assertTrue(_executed(s), "the outer payment goes through");
        _assertReentryBlocked();
        assertEq(uint8(rvault.getReceipt(rvault.receiptIdFor(address(actor), inner.idempotencyKey)).status), 0, "the inner intent never ran");
        assertEq(rtok.balanceOf(payee), 10 * ONE, "paid once");
        assertEq(rvault.spentToday(address(actor), signer), 10 * ONE);
    }

    function test_reentrancy_payBySigInsideWithdraw_isBlocked() public {
        _setupReentrancy();
        uint256 dl = _dl();
        (IAllowanceVault.PaymentRequest memory inner, bytes memory innerSig) = _rIntent(10 * ONE, _key(2), dl);
        actor.prepareSig(inner, dl, innerSig);
        actor.doWithdraw(100 * ONE);
        _assertReentryBlocked();
        assertEq(rtok.balanceOf(payee), 0);
        assertEq(rvault.balanceOf(address(actor)), 400 * ONE, "the withdrawal was debited once");
    }

    function test_reentrancy_withdrawInsidePayBySig_isBlocked() public {
        _setupReentrancy();
        uint256 dl = _dl();
        (IAllowanceVault.PaymentRequest memory outer, bytes memory outerSig) = _rIntent(10 * ONE, _key(1), dl);
        actor.prepare(ReentrantActor.Attack.Withdraw, outer, 0);
        vm.prank(relayer);
        (, IAllowanceVault.PaymentStatus s,) = rvault.payBySig(outer, dl, outerSig);
        assertTrue(_executed(s));
        _assertReentryBlocked();
        assertEq(actor.balanceSeenInHook(), 490 * ONE, "state was already updated when the token called back");
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_amountsAndDeadlines_followTheSameRulesAsPay(uint128 amountRaw, uint256 offsetRaw, uint32 warpRaw) public {
        uint128 amount = uint128(bound(amountRaw, 0, 3 * uint256(CAP)));
        uint256 dl = block.timestamp + bound(offsetRaw, 0, 1 hours);
        uint256 later = bound(warpRaw, 0, 2 hours);
        IAllowanceVault.PaymentRequest memory req = _req(amount, _key(1));
        bytes memory sig = _sign(req, dl);
        vm.warp(block.timestamp + later);

        if (block.timestamp > dl) {
            vm.prank(relayer);
            vm.expectRevert(IAllowanceVault.SignatureExpired.selector);
            vault.payBySig(req, dl, sig);
            assertEq(tok.balanceOf(payee), 0);
        } else {
            (IAllowanceVault.PaymentStatus pStatus, IAllowanceVault.BlockReason pReason) = vault.previewPay(signer, req);
            (, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason r) = _send(req, dl, sig);
            assertEq(uint8(s), uint8(pStatus), "same status as the free preview");
            assertEq(uint8(r), uint8(pReason), "same reason as the free preview");
            assertEq(tok.balanceOf(payee), _executed(s) ? amount : 0);
            assertLe(vault.spentToday(owner, signer), DAILY);
        }
    }

    function testFuzz_anyChangeToTheSignatureNeverPays(uint8 index, uint8 mask) public {
        vm.assume(mask != 0);
        IAllowanceVault.PaymentRequest memory req = _req(10 * ONE, _key(1));
        uint256 dl = _dl();
        bytes memory sig = _sign(req, dl);
        sig[bound(index, 0, 64)] ^= bytes1(mask);
        vm.prank(relayer);
        try vault.payBySig(req, dl, sig) returns (bytes32, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason) {
            // The only way to get a return is to still be recognised as the agent. That must never be a payment.
            assertFalse(_executed(s), "a changed signature must not pay");
            assertEq(tok.balanceOf(payee), 0);
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            assertTrue(sel == IAllowanceVault.BadSignature.selector || sel == IAllowanceVault.UnknownAgent.selector, "refused with a signature error");
        }
    }

    function testFuzz_anyChangeToAnyFieldNeverPays(uint8 which, uint256 delta) public {
        (IAllowanceVault.PaymentRequest memory req, uint256 dl, bytes memory sig) = _signedRequest();
        bytes32 original = keccak256(abi.encode(req, dl));
        uint256 deadline = dl;
        uint8 f = which % 8;
        if (f == 0) req.owner = address(uint160(uint256(uint160(req.owner)) ^ delta));
        else if (f == 1) req.payee = address(uint160(uint256(uint160(req.payee)) ^ delta));
        else if (f == 2) req.amount = uint128(uint256(req.amount) ^ (delta % type(uint128).max));
        else if (f == 3) req.payeeNameHash = bytes32(uint256(req.payeeNameHash) ^ delta);
        else if (f == 4) req.invoiceId = bytes32(uint256(req.invoiceId) ^ delta);
        else if (f == 5) req.reasonHash = bytes32(uint256(req.reasonHash) ^ delta);
        else if (f == 6) req.idempotencyKey = bytes32(uint256(req.idempotencyKey) ^ delta);
        else deadline = dl ^ (delta % 1 hours);
        vm.assume(keccak256(abi.encode(req, deadline)) != original); // only runs where something really changed
        vm.prank(relayer);
        try vault.payBySig(req, deadline, sig) returns (bytes32, IAllowanceVault.PaymentStatus s, IAllowanceVault.BlockReason) {
            assertFalse(_executed(s), "a changed field must not pay");
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            assertTrue(sel == IAllowanceVault.UnknownAgent.selector || sel == IAllowanceVault.SignatureExpired.selector || sel == IAllowanceVault.BadSignature.selector);
        }
        assertEq(tok.balanceOf(payee), 0);
    }
}
