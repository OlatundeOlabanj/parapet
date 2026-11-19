// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Trivial contract for the first testnet deploy. Not part of Parapet.
/// @dev It touches the same kinds of opcodes the real contracts use: an immutable, storage writes,
///      a mapping, an event, a custom error and keccak. If this deploys and ping() works on the
///      chain, the shanghai target is accepted.
contract SmokePing {
    error TooMany();

    event Pinged(address indexed who, uint256 count, bytes32 digest);

    address public immutable deployer;
    uint256 public pings;
    mapping(address => uint256) public pingsBy;

    constructor() {
        deployer = msg.sender;
    }

    function ping() external returns (bytes32 digest) {
        if (pings >= 1000) revert TooMany();
        unchecked {
            pings += 1;
            pingsBy[msg.sender] += 1;
        }
        digest = keccak256(abi.encode(block.chainid, msg.sender, pings));
        emit Pinged(msg.sender, pings, digest);
    }
}
