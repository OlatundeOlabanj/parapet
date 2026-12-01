// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {PayeeKeys} from "../src/PayeeKeys.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";

/// @notice Deploys PayeeKeys against an existing PayeeRegistry. Touches nothing else, the vault is not involved.
/// @dev Env names: REGISTRY_ADDRESS (required), CHANGE_DELAY in seconds (default 172800 = 48 h; use 120 for a testnet
///      demo and say so), EXPECTED_CHAIN_ID (default 44005). Signer comes from forge flags (--account or --private-key).
contract DeployPayeeKeys is Script {
    function run() external returns (PayeeKeys keys) {
        uint256 expected = vm.envOr("EXPECTED_CHAIN_ID", uint256(44005));
        address registry = vm.envAddress("REGISTRY_ADDRESS");
        uint256 delay = vm.envOr("CHANGE_DELAY", uint256(172800));
        require(block.chainid == expected, "wrong chain id, refusing to deploy");
        require(registry.code.length > 0, "REGISTRY_ADDRESS has no code on this chain");
        require(delay <= type(uint64).max, "delay too large");
        vm.startBroadcast();
        keys = new PayeeKeys(IPayeeRegistry(registry), uint64(delay));
        vm.stopBroadcast();
        require(address(keys.registry()) == registry, "registry mismatch");
        console.log("chain id", block.chainid);
        console.log("PayeeRegistry", registry);
        console.log("PayeeKeys", address(keys));
        console.log("CHANGE_DELAY seconds", delay);
    }
}
