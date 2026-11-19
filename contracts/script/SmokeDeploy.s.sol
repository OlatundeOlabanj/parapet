// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {SmokePing} from "./SmokePing.sol";

/// @notice T1.7 step 1. Deploys SmokePing and calls ping() once. Run it before the real deploy.
/// @dev Reads no secrets. The signer comes from the forge flags (a keystore account is best).
///      Env names read: none. See contracts/DEPLOY.md for the exact owner command.
contract SmokeDeploy is Script {
    function run() external {
        console.log("chain id", block.chainid);
        vm.startBroadcast();
        SmokePing p = new SmokePing();
        bytes32 digest = p.ping();
        vm.stopBroadcast();
        console.log("SmokePing deployed at", address(p));
        console.log("deployer", p.deployer());
        console.log("pings", p.pings());
        console.logBytes32(digest);
    }
}
