// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {SmokePing} from "../script/SmokePing.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {AllowanceVault} from "../src/AllowanceVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract DeployScriptTest is Test {
    Deploy internal script;
    MockERC20 internal tok;

    function setUp() public {
        script = new Deploy();
        tok = new MockERC20();
    }

    function test_deploy_wiresVaultToRegistryAndToken() public {
        (PayeeRegistry r, AllowanceVault v) = script.deploy(address(tok), 31337, false);
        assertEq(v.token(), address(tok));
        assertEq(v.registry(), address(r));
        assertGt(address(r).code.length, 0);
        assertGt(address(v).code.length, 0);
    }

    function test_deploy_refusesWrongChain() public {
        vm.chainId(1);
        vm.expectRevert(bytes("wrong chain id, refusing to deploy"));
        script.deploy(address(tok), 44005, false);
    }

    function test_deploy_works_onTheExpectedChain44005() public {
        vm.chainId(44005);
        (, AllowanceVault v) = script.deploy(address(tok), 44005, false);
        assertEq(v.token(), address(tok));
    }

    function test_deploy_refusesTokenWithoutCode() public {
        vm.expectRevert(bytes("TOKEN_ADDRESS has no code on this chain"));
        script.deploy(address(0x1234), 31337, false);
    }

    function test_deploy_refusesZeroToken() public {
        vm.expectRevert(bytes("TOKEN_ADDRESS is zero"));
        script.deploy(address(0), 31337, false);
    }

    function test_smoke_pingWorks() public {
        SmokePing p = new SmokePing();
        bytes32 d = p.ping();
        assertEq(p.pings(), 1);
        assertEq(p.pingsBy(address(this)), 1);
        assertEq(d, keccak256(abi.encode(block.chainid, address(this), uint256(1))));
    }
}
