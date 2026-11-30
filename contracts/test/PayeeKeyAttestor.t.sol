// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeKeys} from "../src/PayeeKeys.sol";
import {PayeeKeyAttestor, IPayeeKeysView} from "../src/PayeeKeyAttestor.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";

contract ConstVerifier {
    uint256 internal immutable ANSWER;

    constructor(uint256 a) {
        ANSWER = a;
    }

    fallback() external {
        uint256 a = ANSWER;
        assembly {
            mstore(0, a)
            return(0, 32)
        }
    }
}

contract RevertingVerifier {
    fallback() external {
        revert("boom");
    }
}

/// @notice Tests the optional on-chain attestor with (a) the REAL third party ML-DSA-65 verifier bytecode and a REAL
///         signature made by the SDK (empty context), and (b) stand-in verifiers for the failure paths.
contract PayeeKeyAttestorTest is Test {
    address internal constant REG = address(uint160(0xc0ffee)); // the registry address the fixture was signed for
    address internal constant ALICE = address(uint160(0xA11CE)); // the payee the fixture was signed for
    address internal constant VERIFIER = address(uint160(0x3066));
    bytes32 internal constant ACME = 0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d;

    PayeeRegistry internal reg;
    PayeeKeys internal keys;
    PayeeKeyAttestor internal att;
    bytes internal pk;
    bytes internal sig;
    bytes32 internal keyHash;
    uint64 internal nb;
    uint64 internal na;

    event PayeeKeyAttested(
        bytes32 indexed nameHash, address indexed payee, bytes32 keyHash, uint64 notBefore, uint64 notAfter, address submitter
    );

    function setUp() public {
        vm.chainId(44005);
        vm.warp(1_800_000_100);
        string memory fx = vm.readFile("contracts/test/fixtures/pq/attest-fixture.json");
        pk = vm.parseJsonBytes(fx, ".publicKey");
        sig = vm.parseJsonBytes(fx, ".signature");
        keyHash = vm.parseJsonBytes32(fx, ".keyHash");
        nb = uint64(vm.parseJsonUint(fx, ".statement.notBefore"));
        na = uint64(vm.parseJsonUint(fx, ".statement.notAfter"));

        deployCodeTo("PayeeRegistry.sol:PayeeRegistry", REG);
        reg = PayeeRegistry(REG);
        keys = new PayeeKeys(IPayeeRegistry(REG), 2 days);
        vm.startPrank(ALICE);
        reg.register(ACME, "Acme Data Ltd");
        keys.commit(ACME, keyHash);
        vm.stopPrank();

        string memory hexCode = vm.readFile("contracts/test/fixtures/pq/mldsa65-v3.hex");
        vm.etch(VERIFIER, vm.parseBytes(string.concat("0x", _trim(hexCode))));
        att = new PayeeKeyAttestor(IPayeeRegistry(REG), IPayeeKeysView(address(keys)), VERIFIER);
    }

    function _trim(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 n = b.length;
        while (n > 0 && (b[n - 1] == 0x0a || b[n - 1] == 0x0d || b[n - 1] == 0x20)) n--;
        bytes memory out = new bytes(n);
        for (uint256 i; i < n; i++) out[i] = b[i];
        return string(out);
    }

    function _withVerifier(address v) internal returns (PayeeKeyAttestor a) {
        a = new PayeeKeyAttestor(IPayeeRegistry(REG), IPayeeKeysView(address(keys)), v);
    }

    // ---------- the real verifier, a real signature ----------

    function test_digestMatchesSdk() public view {
        string memory fx = vm.readFile("contracts/test/fixtures/pq/attest-fixture.json");
        assertEq(att.statementDigest(ACME, ALICE, nb, na), vm.parseJsonBytes32(fx, ".digest"));
    }

    function test_realSignature_attests_and_reports_gas() public {
        vm.expectEmit(true, true, false, true);
        emit PayeeKeyAttested(ACME, ALICE, keyHash, nb, na, address(this));
        uint256 g = gasleft();
        att.attest(ACME, nb, na, pk, sig);
        emit log_named_uint("gas used by attest() with the real verifier (measured here)", g - gasleft());
        (PayeeKeyAttestor.Attestation memory a, bool current) = att.attestationOf(ACME);
        assertTrue(current);
        assertEq(a.keyHash, keyHash);
        assertEq(a.payee, ALICE);
        assertEq(a.attestedAtBlock, uint64(block.number));
    }

    function test_realSignature_anyoneMaySubmit() public {
        vm.prank(address(0xDEAD));
        att.attest(ACME, nb, na, pk, sig);
        (, bool current) = att.attestationOf(ACME);
        assertTrue(current);
    }

    function test_realVerifier_rejects_flippedSignatureByte() public {
        bytes memory bad = sig;
        bad[100] = bytes1(uint8(bad[100]) ^ 0x01);
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        att.attest(ACME, nb, na, pk, bad);
    }

    function test_realVerifier_rejects_wrongWindow() public {
        // a different (still current) window changes the digest, so the signature no longer matches
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        att.attest(ACME, nb, na + 1, pk, sig);
    }

    function test_realVerifier_rejects_afterNameTransfer() public {
        vm.prank(ALICE);
        reg.transferName(ACME, address(0xB0B));
        // the registered payee is now Bob, so the digest names Bob and Alice's signature does not match
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        att.attest(ACME, nb, na, pk, sig);
    }

    function test_attestation_stopsBeingCurrent_afterNameTransfer() public {
        att.attest(ACME, nb, na, pk, sig);
        vm.prank(ALICE);
        reg.transferName(ACME, address(0xB0B));
        (, bool current) = att.attestationOf(ACME);
        assertFalse(current);
    }

    function test_attestation_stopsBeingCurrent_afterKeyChange() public {
        att.attest(ACME, nb, na, pk, sig);
        vm.startPrank(ALICE);
        keys.commit(ACME, keccak256("another key"));
        vm.stopPrank();
        vm.warp(block.timestamp + 2 days + 1);
        (, bool current) = att.attestationOf(ACME);
        assertFalse(current);
    }

    function test_attestation_stopsBeingCurrent_afterWindow() public {
        att.attest(ACME, nb, na, pk, sig);
        vm.warp(na);
        (, bool current) = att.attestationOf(ACME);
        assertFalse(current);
    }

    function test_sameStatementTwice_reverts_NotNewer() public {
        att.attest(ACME, nb, na, pk, sig);
        vm.expectRevert(PayeeKeyAttestor.NotNewer.selector);
        att.attest(ACME, nb, na, pk, sig);
    }

    // ---------- guards that run before the verifier ----------

    function test_wrongKey_reverts_KeyHashMismatch() public {
        bytes memory other = pk;
        other[0] = bytes1(uint8(other[0]) ^ 0x01);
        vm.expectRevert(PayeeKeyAttestor.KeyHashMismatch.selector);
        att.attest(ACME, nb, na, other, sig);
    }

    function test_noCommittedKey_reverts() public {
        bytes32 other = keccak256("Other Ltd");
        vm.prank(address(0xCAFE));
        reg.register(other, "Other Ltd");
        vm.expectRevert(PayeeKeyAttestor.NoCommittedKey.selector);
        att.attest(other, nb, na, pk, sig);
    }

    function test_unregisteredName_reverts() public {
        vm.expectRevert(PayeeKeyAttestor.NoRegisteredPayee.selector);
        att.attest(keccak256("nobody"), nb, na, pk, sig);
    }

    function test_badLengths_revert() public {
        vm.expectRevert(PayeeKeyAttestor.BadLength.selector);
        att.attest(ACME, nb, na, new bytes(10), sig);
        vm.expectRevert(PayeeKeyAttestor.BadLength.selector);
        att.attest(ACME, nb, na, pk, new bytes(10));
    }

    function test_windowNotCurrent_reverts() public {
        vm.warp(na);
        vm.expectRevert(PayeeKeyAttestor.StatementNotCurrent.selector);
        att.attest(ACME, nb, na, pk, sig);
    }

    function test_badWindow_reverts() public {
        vm.expectRevert(PayeeKeyAttestor.BadWindow.selector);
        att.attest(ACME, na, nb, pk, sig);
    }

    // ---------- the verifier misbehaves: fail closed ----------

    function test_verifierAnswersZero_reverts() public {
        PayeeKeyAttestor a = _withVerifier(address(new ConstVerifier(0)));
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        a.attest(ACME, nb, na, pk, sig);
    }

    function test_verifierAnswersTwo_reverts() public {
        PayeeKeyAttestor a = _withVerifier(address(new ConstVerifier(2)));
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        a.attest(ACME, nb, na, pk, sig);
    }

    function test_verifierReverts_reverts() public {
        PayeeKeyAttestor a = _withVerifier(address(new RevertingVerifier()));
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        a.attest(ACME, nb, na, pk, sig);
    }

    function test_noVerifierCode_reverts() public {
        PayeeKeyAttestor a = _withVerifier(address(0x1234));
        vm.expectRevert(PayeeKeyAttestor.SignatureRejected.selector);
        a.attest(ACME, nb, na, pk, sig);
    }

    function test_standInVerifierAnswersOne_attests() public {
        PayeeKeyAttestor a = _withVerifier(address(new ConstVerifier(1)));
        a.attest(ACME, nb, na, pk, sig);
        (, bool current) = a.attestationOf(ACME);
        assertTrue(current);
    }
}
