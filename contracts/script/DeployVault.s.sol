// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {PayeeKeys} from "../src/PayeeKeys.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";

/// @notice Deploys a second AllowanceVault (with the hash lock) and PayeeKeys against the EXISTING PayeeRegistry and token.
///         The first vault and its history are left untouched.
/// @dev Env names: TOKEN_ADDRESS, REGISTRY_ADDRESS (both required), CHANGE_DELAY seconds for PayeeKeys
///      (default 172800 = 48 h; use 120 for a testnet demo and say so), EXPECTED_CHAIN_ID (default 44005).
///      Signer comes from forge flags (--account or --private-key). Two deploy transactions.
contract DeployVault is Script {
    function run() external returns (AllowanceVault vault, PayeeKeys keys) {
        uint256 expected = vm.envOr("EXPECTED_CHAIN_ID", uint256(44005));
        address token = vm.envAddress("TOKEN_ADDRESS");
        address registry = vm.envAddress("REGISTRY_ADDRESS");
        uint256 delay = vm.envOr("CHANGE_DELAY", uint256(172800));
        require(block.chainid == expected, "wrong chain id, refusing to deploy");
        require(token.code.length > 0, "TOKEN_ADDRESS has no code on this chain");
        require(registry.code.length > 0, "REGISTRY_ADDRESS has no code on this chain");
        require(delay <= type(uint64).max, "delay too large");
        vm.startBroadcast();
        vault = new AllowanceVault(token, registry);
        keys = new PayeeKeys(IPayeeRegistry(registry), uint64(delay));
        vm.stopBroadcast();
        require(vault.token() == token, "vault token mismatch");
        require(vault.registry() == registry, "vault registry mismatch");
        require(address(keys.registry()) == registry, "keys registry mismatch");
        console.log("chain id", block.chainid);
        console.log("token", token);
        console.log("PayeeRegistry (reused)", registry);
        console.log("AllowanceVault (v2, hash lock)", address(vault));
        console.log("PayeeKeys", address(keys));
        console.log("CHANGE_DELAY seconds", delay);
    }
}
