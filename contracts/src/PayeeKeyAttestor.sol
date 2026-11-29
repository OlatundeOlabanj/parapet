// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPayeeRegistry} from "./interfaces/IPayeeRegistry.sol";

interface IPayeeKeysView {
    function keyOf(bytes32 nameHash)
        external
        view
        returns (bytes32 active, bytes32 pending, uint64 pendingAt, uint64 committedAt, bool locked);
}

/// @title PayeeKeyAttestor
/// @notice OPTIONAL, SPIKE. Proves ON CHAIN that the ML-DSA-65 public key whose hash a payee committed in PayeeKeys
///         really signed "name N pays to address A, valid from T0 to T1". The check is done by a separate,
///         third party ML-DSA-65 verifier contract (EIP-8355 calling convention: `publicKey ‖ signature ‖ message`
///         in, one word out: 1 if FIPS 204 ML-DSA.Verify accepts with an EMPTY context string).
/// @dev WHAT THIS ADDS. PayeeKeys only stores keccak256(publicKey). Anyone who wants to know that the hash belongs
///      to a real ML-DSA-65 key that signed this payee's statement had to check off chain. Here a transaction does
///      it and leaves a public record (block, time, key hash, validity window) that explorers and judges can read.
///
///      WHAT THIS DOES NOT DO. It does not touch AllowanceVault, PayeeRegistry or PayeeKeys. The vault does not read
///      this contract, so no payment rule changes and nothing can be blocked or allowed by it. The chain itself still
///      uses ECDSA: this does not make the chain, the vault, or any owner key quantum safe. The verifier is third
///      party bytecode (eth-act/ml-dsa-fv, Apache-2.0) that Parapet did not write and has not audited. If the verifier
///      misbehaves the call reverts or returns something other than 1 and `attest` reverts: it fails closed.
///      The signature must be made over the 32 byte statement digest with an EMPTY context, which differs from the
///      off chain statement (context "parapet-payee-v1"). The SDK `signStatementOnChain` makes it.
contract PayeeKeyAttestor {
    uint256 public constant PUBLIC_KEY_BYTES = 1952;
    uint256 public constant SIGNATURE_BYTES = 3309;
    /// @dev Same tag as sdk/src/pq.js STATEMENT_TAG so the signed digest is identical to the off chain one.
    string public constant STATEMENT_TAG = "parapet-payee-statement-v1";

    IPayeeRegistry public immutable registry;
    IPayeeKeysView public immutable keys;
    address public immutable verifier;

    struct Attestation {
        bytes32 keyHash; // keccak256 of the public key that signed
        address payee; // the address the statement names
        uint64 notBefore;
        uint64 notAfter;
        uint64 attestedAtBlock;
        uint64 attestedAt;
    }

    mapping(bytes32 nameHash => Attestation) private _att;

    event PayeeKeyAttested(
        bytes32 indexed nameHash, address indexed payee, bytes32 keyHash, uint64 notBefore, uint64 notAfter, address submitter
    );

    error NoRegisteredPayee();
    error NoCommittedKey();
    error KeyHashMismatch();
    error BadLength();
    error BadWindow();
    error StatementNotCurrent();
    error NotNewer();
    error SignatureRejected();

    constructor(IPayeeRegistry registry_, IPayeeKeysView keys_, address verifier_) {
        registry = registry_;
        keys = keys_;
        verifier = verifier_;
    }

    /// @notice The 32 byte digest the payee signs. Identical to sdk statementDigest().
    function statementDigest(bytes32 nameHash, address payee, uint64 notBefore, uint64 notAfter)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(STATEMENT_TAG, block.chainid, address(registry), nameHash, payee, notBefore, notAfter)
        );
    }

    /// @notice Anyone may submit. The signature, not the sender, is the authority. Reverts unless the ML-DSA-65 key
    ///         hashing to the key hash committed for `nameHash` signed the statement for the CURRENT registered payee.
    function attest(
        bytes32 nameHash,
        uint64 notBefore,
        uint64 notAfter,
        bytes calldata publicKey,
        bytes calldata signature
    ) external {
        if (publicKey.length != PUBLIC_KEY_BYTES || signature.length != SIGNATURE_BYTES) revert BadLength();
        if (notAfter <= notBefore) revert BadWindow();
        if (block.timestamp < notBefore || block.timestamp >= notAfter) revert StatementNotCurrent();

        Attestation memory n;
        n.payee = registry.payeeOf(nameHash);
        if (n.payee == address(0)) revert NoRegisteredPayee();
        n.keyHash = keccak256(publicKey);
        _checkCommitted(nameHash, n.keyHash);
        n.notBefore = notBefore;
        n.notAfter = notAfter;

        Attestation storage a = _att[nameHash];
        // A later, longer lived statement replaces an earlier one. An old statement cannot replace a newer one.
        if (a.keyHash == n.keyHash && a.payee == n.payee && notAfter <= a.notAfter) revert NotNewer();

        _verify(publicKey, signature, statementDigest(nameHash, n.payee, notBefore, notAfter));

        n.attestedAtBlock = uint64(block.number);
        n.attestedAt = uint64(block.timestamp);
        _att[nameHash] = n;
        emit PayeeKeyAttested(nameHash, n.payee, n.keyHash, notBefore, notAfter, msg.sender);
    }

    function _checkCommitted(bytes32 nameHash, bytes32 keyHash) private view {
        (bytes32 active,,,,) = keys.keyOf(nameHash);
        if (active == bytes32(0)) revert NoCommittedKey();
        if (keyHash != active) revert KeyHashMismatch();
    }

    function _verify(bytes calldata publicKey, bytes calldata signature, bytes32 digest) private view {
        (bool ok, bytes memory out) = verifier.staticcall(abi.encodePacked(publicKey, signature, digest));
        if (!ok || out.length != 32 || abi.decode(out, (uint256)) != 1) revert SignatureRejected();
    }

    /// @notice The stored attestation and whether it still holds right now: same registered payee, same active key,
    ///         inside its validity window. A client must still use `current`, never the stored fields alone.
    function attestationOf(bytes32 nameHash)
        external
        view
        returns (Attestation memory att, bool current)
    {
        att = _att[nameHash];
        if (att.keyHash == bytes32(0)) return (att, false);
        (bytes32 active,,,,) = keys.keyOf(nameHash);
        current = active == att.keyHash && registry.payeeOf(nameHash) == att.payee && block.timestamp >= att.notBefore
            && block.timestamp < att.notAfter;
    }
}
