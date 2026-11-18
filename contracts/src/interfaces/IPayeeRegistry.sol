// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IPayeeRegistry
/// @notice Parapet interface v1.0, FROZEN 2026-11-17. Do not change without the controller.
/// @dev Our own minimal registry that maps a normalised payee name hash to one address.
///      It is NOT ERC-8004. If an ERC-8004 registry is confirmed on the Aevum testnet, it is
///      added later as an adapter that implements this same interface.
///      The name hash is keccak256 of the UTF-8 bytes of the normalised name, see
///      docs/INTERFACES.md section 6. The contract cannot normalise names itself, so the
///      displayName in the event is advisory only. Off-chain code must recompute the hash.
interface IPayeeRegistry {
    enum PayeeStatus {
        NoRecord, // nothing is registered under this name hash
        Match, // the name hash is registered to exactly this address
        Mismatch // the name hash is registered to a different address
    }

    event PayeeRegistered(bytes32 indexed nameHash, address indexed payee, string displayName);
    event PayeeTransferred(bytes32 indexed nameHash, address indexed from, address indexed to);

    error NameTaken();
    error NotNameOwner();
    error EmptyName();
    error ZeroAddress();

    /// @notice Registers an unclaimed name hash to msg.sender. First come, first served.
    function register(bytes32 nameHash, string calldata displayName) external;

    /// @notice Moves a name hash to a new address. Only the current payee may call.
    function transferName(bytes32 nameHash, address newPayee) external;

    /// @notice Returns the address registered for the name hash, or address(0).
    function payeeOf(bytes32 nameHash) external view returns (address);

    /// @notice Compares the registered address with the given address.
    function check(bytes32 nameHash, address payee) external view returns (PayeeStatus);
}
