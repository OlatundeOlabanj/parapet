// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPayeeRegistry} from "../../src/interfaces/IPayeeRegistry.sol";

/// @dev A registry whose answer to check() the test can change at will. The real registry can never lose a
///      record, but approval has to cope with it anyway. Tests only.
contract MockToggleRegistry {
    IPayeeRegistry.PayeeStatus public mode = IPayeeRegistry.PayeeStatus.Match;

    function set(IPayeeRegistry.PayeeStatus m) external {
        mode = m;
    }

    function check(bytes32, address) external view returns (IPayeeRegistry.PayeeStatus) {
        return mode;
    }
}
