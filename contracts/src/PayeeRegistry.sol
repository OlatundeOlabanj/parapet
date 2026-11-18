// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPayeeRegistry} from "./interfaces/IPayeeRegistry.sol";

/// @title PayeeRegistry
/// @notice Minimal Parapet registry that maps a normalised name hash to one payee address.
///         First come, first served. This is NOT ERC-8004.
/// @dev Honest limits:
///      - Anyone can register an unclaimed name, so the registry alone does not prove who a
///        name belongs to. The vault therefore also keeps an owner-controlled allowlist.
///      - The contract cannot normalise names. It trusts the hash. `displayName` in the event
///        is advisory only and is never stored or compared.
///      - Only exact matching is done here. Close matching is an off-chain job.
///      There is no admin, no owner, no upgrade path and no way to delete a name.
contract PayeeRegistry is IPayeeRegistry {
    mapping(bytes32 nameHash => address payee) private _payeeOf;

    /// @inheritdoc IPayeeRegistry
    /// @dev EmptyName is raised for a zero hash or an empty display name.
    function register(bytes32 nameHash, string calldata displayName) external {
        if (nameHash == bytes32(0) || bytes(displayName).length == 0) revert EmptyName();
        if (_payeeOf[nameHash] != address(0)) revert NameTaken();
        _payeeOf[nameHash] = msg.sender;
        emit PayeeRegistered(nameHash, msg.sender, displayName);
    }

    /// @inheritdoc IPayeeRegistry
    /// @dev Authorisation is checked before the zero address check. Reverts NotNameOwner for
    ///      an unregistered name too, because nobody owns it.
    function transferName(bytes32 nameHash, address newPayee) external {
        if (_payeeOf[nameHash] != msg.sender) revert NotNameOwner();
        if (newPayee == address(0)) revert ZeroAddress();
        _payeeOf[nameHash] = newPayee;
        emit PayeeTransferred(nameHash, msg.sender, newPayee);
    }

    /// @inheritdoc IPayeeRegistry
    function payeeOf(bytes32 nameHash) external view returns (address) {
        return _payeeOf[nameHash];
    }

    /// @inheritdoc IPayeeRegistry
    function check(bytes32 nameHash, address payee) external view returns (PayeeStatus) {
        address registered = _payeeOf[nameHash];
        if (registered == address(0)) return PayeeStatus.NoRecord;
        return registered == payee ? PayeeStatus.Match : PayeeStatus.Mismatch;
    }
}
