// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";

/// @notice T1.7 step 2. Deploys PayeeRegistry, then AllowanceVault pointing at it and at the token.
/// @dev Env names read (values live only on the owner's machine, never in the repo):
///        TOKEN_ADDRESS    required, the ERC-20 the vault holds (tUSD8 on the testnet)
///        EXPECTED_CHAIN_ID optional, defaults to 44005. Set to 31337 for a local anvil rehearsal.
///      The signer comes from forge flags (--account for a keystore, or --private-key). The script
///      never reads a private key itself.
///      Output: console log plus contracts/deployments/<chainId>.json with addresses and blocks.
///      Copy those into config/addresses.json by pull request (T1.8).
contract Deploy is Script {
    uint256 internal constant DEFAULT_CHAIN_ID = 44005;

    /// @notice Entry point for `forge script`. Reads the env names listed above.
    function run() external returns (PayeeRegistry registry, AllowanceVault vault) {
        uint256 expected = vm.envOr("EXPECTED_CHAIN_ID", DEFAULT_CHAIN_ID);
        address token = vm.envAddress("TOKEN_ADDRESS");
        bool writeFile = vm.envOr("WRITE_DEPLOYMENT_FILE", false);
        return deploy(token, expected, writeFile);
    }

    /// @notice Same logic with plain arguments, so tests do not depend on process wide env vars.
    function deploy(address token, uint256 expectedChainId, bool writeFile)
        public
        returns (PayeeRegistry registry, AllowanceVault vault)
    {
        require(block.chainid == expectedChainId, "wrong chain id, refusing to deploy");
        require(token != address(0), "TOKEN_ADDRESS is zero");
        require(token.code.length > 0, "TOKEN_ADDRESS has no code on this chain");

        vm.startBroadcast();
        registry = new PayeeRegistry();
        vault = new AllowanceVault(token, address(registry));
        vm.stopBroadcast();

        // Sanity checks on what was just built.
        require(vault.token() == token, "vault token mismatch");
        require(vault.registry() == address(registry), "vault registry mismatch");

        console.log("chain id", block.chainid);
        console.log("token", token);
        console.log("PayeeRegistry", address(registry));
        console.log("AllowanceVault", address(vault));

        _writeJson(token, address(registry), address(vault), writeFile);
    }

    function _writeJson(address token, address registry, address vault, bool writeFile) internal {
        // The deploy block is read from the receipts by `cast receipt` or the broadcast file.
        // Forge cannot know the mined block inside the script, so it is written as 0 here and
        // filled from contracts/broadcast/Deploy.s.sol/<chainId>/run-latest.json in T1.8.
        string memory key = "deploy";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeAddress(key, "token", token);
        vm.serializeAddress(key, "PayeeRegistry", registry);
        string memory out = vm.serializeAddress(key, "AllowanceVault", vault);
        // Only writes when really broadcasting, so `forge test` and dry runs leave no file.
        if (writeFile) {
            vm.writeJson(out, string.concat("./contracts/deployments/", vm.toString(block.chainid), ".json"));
        }
    }
}
