// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Local stand in for tUSD8: 6 decimals, anyone can mint. For the example only, never deploy it for real.
contract ExampleToken is ERC20 {
    constructor() ERC20("Example tUSD8", "xUSD8") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
