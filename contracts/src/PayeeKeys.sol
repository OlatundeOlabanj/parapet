// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPayeeRegistry} from "./interfaces/IPayeeRegistry.sol";

/// @title PayeeKeys
/// @notice Lets the owner of a registered payee name commit the hash of a post-quantum public key
///         (ML-DSA-65, FIPS 204, 1,952 bytes) for that name. It stores 32 bytes and verifies nothing.
/// @dev WHAT THIS IS. A public, on-chain anchor. A payer's software (the Parapet engine) holds a statement
///      signed with the matching ML-DSA secret key, "name N pays to address A until time T", checks the signature
///      OFF CHAIN, and compares keccak256(publicKey) with the hash stored here. The chain does not verify
///      ML-DSA (QDay has no verifier or precompile today; native ML-DSA-65 accounts are planned for Q2 2027).
///      The vault does not read this contract. It adds no immutable to the vault and changes no payment rule.
///
///      WHAT IT DOES NOT DO. It cannot stop the holder of the payee's ordinary wallet key from committing a
///      different key. The defence is layered: the first commit is permanent history (a block and a time that
///      anyone can read), a change of an existing key only takes effect after CHANGE_DELAY (visible as a pending
///      change in `keyOf` and in the KeyChangeProposed event), and the owner of the name can call `lock` to make the key
///      permanent. After `lock` nobody, including the owner's own key, can change it.
///      A payee that never commits a key is not protected by any of this.
contract PayeeKeys {
    IPayeeRegistry public immutable registry;
    /// @notice Seconds between proposing a new key and it becoming the active key. 172800 (48 h) in production.
    uint64 public immutable CHANGE_DELAY;

    struct Key {
        bytes32 active; // the key hash in force now (zero if none)
        bytes32 pending; // a proposed replacement (zero if none)
        uint64 pendingAt; // time the pending key takes over
        uint64 committedAt; // time the active key was first committed
        bool locked; // true: the key can never change
    }

    mapping(bytes32 nameHash => Key) private _keys;

    event KeyCommitted(bytes32 indexed nameHash, address indexed by, bytes32 keyHash);
    event KeyChangeProposed(bytes32 indexed nameHash, address indexed by, bytes32 newKeyHash, uint64 activeAt);
    event KeyChangeCancelled(bytes32 indexed nameHash, address indexed by);
    event KeyLocked(bytes32 indexed nameHash, address indexed by, bytes32 keyHash);

    error NotNameOwner();
    error ZeroKeyHash();
    error KeyLockedForever();
    error NothingToLock();
    error NoPendingChange();
    error SameKey();

    constructor(IPayeeRegistry registry_, uint64 changeDelay_) {
        registry = registry_;
        CHANGE_DELAY = changeDelay_;
    }

    /// @notice Commits a key hash for a name. First commit is active at once. Later calls propose a replacement that
    ///         takes over after CHANGE_DELAY. Only the address the registry lists for the name may call.
    function commit(bytes32 nameHash, bytes32 keyHash) external {
        if (registry.payeeOf(nameHash) != msg.sender) revert NotNameOwner();
        if (keyHash == bytes32(0)) revert ZeroKeyHash();
        Key storage k = _keys[nameHash];
        if (k.locked) revert KeyLockedForever();
        _settle(k);
        if (k.active == bytes32(0)) {
            k.active = keyHash;
            k.committedAt = uint64(block.timestamp);
            emit KeyCommitted(nameHash, msg.sender, keyHash);
            return;
        }
        if (keyHash == k.active) revert SameKey();
        k.pending = keyHash;
        k.pendingAt = uint64(block.timestamp) + CHANGE_DELAY;
        emit KeyChangeProposed(nameHash, msg.sender, keyHash, k.pendingAt);
    }

    /// @notice Drops a proposed replacement before it takes over.
    function cancelChange(bytes32 nameHash) external {
        if (registry.payeeOf(nameHash) != msg.sender) revert NotNameOwner();
        Key storage k = _keys[nameHash];
        _settle(k);
        if (k.pending == bytes32(0)) revert NoPendingChange();
        k.pending = bytes32(0);
        k.pendingAt = 0;
        emit KeyChangeCancelled(nameHash, msg.sender);
    }

    /// @notice Makes the active key permanent. A pending change is dropped. Cannot be undone.
    function lock(bytes32 nameHash) external {
        if (registry.payeeOf(nameHash) != msg.sender) revert NotNameOwner();
        Key storage k = _keys[nameHash];
        _settle(k);
        if (k.active == bytes32(0)) revert NothingToLock();
        if (k.locked) revert KeyLockedForever();
        k.pending = bytes32(0);
        k.pendingAt = 0;
        k.locked = true;
        emit KeyLocked(nameHash, msg.sender, k.active);
    }

    /// @notice The key in force now, any pending change, when the first key was committed, and whether it is locked.
    function keyOf(bytes32 nameHash)
        external
        view
        returns (bytes32 active, bytes32 pending, uint64 pendingAt, uint64 committedAt, bool locked)
    {
        Key memory k = _keys[nameHash];
        if (k.pending != bytes32(0) && block.timestamp >= k.pendingAt) {
            k.active = k.pending;
            k.pending = bytes32(0);
            k.pendingAt = 0;
        }
        return (k.active, k.pending, k.pendingAt, k.committedAt, k.locked);
    }

    function _settle(Key storage k) private {
        if (k.pending != bytes32(0) && block.timestamp >= k.pendingAt) {
            k.active = k.pending;
            k.pending = bytes32(0);
            k.pendingAt = 0;
        }
    }
}
