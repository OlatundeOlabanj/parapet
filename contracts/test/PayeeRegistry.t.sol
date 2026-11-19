// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {IPayeeRegistry} from "../src/interfaces/IPayeeRegistry.sol";

contract PayeeRegistryTest is Test {
    PayeeRegistry internal reg;

    // Fake addresses and the baseline vector from docs/test-vectors.json.
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCA201);
    bytes32 internal constant ACME = 0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d;
    bytes32 internal constant ACME_LIMITED = 0x1aaa72493e1bad81e1cbf3cf58e3c3359f1a7363f2083aac1c3e3f38649c9ffd;

    event PayeeRegistered(bytes32 indexed nameHash, address indexed payee, string displayName);
    event PayeeTransferred(bytes32 indexed nameHash, address indexed from, address indexed to);

    function setUp() public {
        reg = new PayeeRegistry();
    }

    // ------------------------------------------------------------ register

    function test_register_storesPayeeAndEmits() public {
        vm.expectEmit(true, true, false, true, address(reg));
        emit PayeeRegistered(ACME, alice, "Acme Data Ltd");
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        assertEq(reg.payeeOf(ACME), alice);
    }

    function test_register_nameTaken_sameCaller() public {
        vm.startPrank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.expectRevert(IPayeeRegistry.NameTaken.selector);
        reg.register(ACME, "Acme Data Ltd");
        vm.stopPrank();
    }

    function test_register_nameTaken_otherCaller() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(bob);
        vm.expectRevert(IPayeeRegistry.NameTaken.selector);
        reg.register(ACME, "Acme Data Ltd");
        assertEq(reg.payeeOf(ACME), alice, "first registrant keeps the name");
    }

    function test_register_differentHashesAreIndependent() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(bob);
        reg.register(ACME_LIMITED, "Acme Data Limited");
        assertEq(reg.payeeOf(ACME), alice);
        assertEq(reg.payeeOf(ACME_LIMITED), bob);
    }

    function test_register_emptyName_zeroHash() public {
        vm.prank(alice);
        vm.expectRevert(IPayeeRegistry.EmptyName.selector);
        reg.register(bytes32(0), "Acme Data Ltd");
    }

    function test_register_emptyName_emptyDisplay() public {
        vm.prank(alice);
        vm.expectRevert(IPayeeRegistry.EmptyName.selector);
        reg.register(ACME, "");
        assertEq(reg.payeeOf(ACME), address(0), "nothing stored on revert");
    }

    // ------------------------------------------------------------ transferName

    function test_transferName_movesAndEmits() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");

        vm.expectEmit(true, true, true, true, address(reg));
        emit PayeeTransferred(ACME, alice, bob);
        vm.prank(alice);
        reg.transferName(ACME, bob);

        assertEq(reg.payeeOf(ACME), bob);
    }

    function test_transferName_oldOwnerLosesControl() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(alice);
        reg.transferName(ACME, bob);

        vm.prank(alice);
        vm.expectRevert(IPayeeRegistry.NotNameOwner.selector);
        reg.transferName(ACME, carol);

        vm.prank(bob);
        reg.transferName(ACME, carol);
        assertEq(reg.payeeOf(ACME), carol);
    }

    function test_transferName_notNameOwner() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(bob);
        vm.expectRevert(IPayeeRegistry.NotNameOwner.selector);
        reg.transferName(ACME, bob);
        assertEq(reg.payeeOf(ACME), alice);
    }

    function test_transferName_unregisteredNameIsNotNameOwner() public {
        vm.prank(alice);
        vm.expectRevert(IPayeeRegistry.NotNameOwner.selector);
        reg.transferName(ACME, bob);
    }

    function test_transferName_zeroAddress() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(alice);
        vm.expectRevert(IPayeeRegistry.ZeroAddress.selector);
        reg.transferName(ACME, address(0));
        assertEq(reg.payeeOf(ACME), alice);
    }

    function test_transferName_authCheckedBeforeZeroAddress() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(bob);
        vm.expectRevert(IPayeeRegistry.NotNameOwner.selector);
        reg.transferName(ACME, address(0));
    }

    function test_transferName_toSelfIsHarmless() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(alice);
        reg.transferName(ACME, alice);
        assertEq(reg.payeeOf(ACME), alice);
    }

    // ------------------------------------------------------------ views

    function test_payeeOf_unregisteredIsZero() public view {
        assertEq(reg.payeeOf(ACME), address(0));
    }

    function test_check_noRecord() public view {
        assertEq(uint8(reg.check(ACME, alice)), uint8(IPayeeRegistry.PayeeStatus.NoRecord));
        assertEq(uint8(reg.check(ACME, address(0))), uint8(IPayeeRegistry.PayeeStatus.NoRecord));
    }

    function test_check_match() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        assertEq(uint8(reg.check(ACME, alice)), uint8(IPayeeRegistry.PayeeStatus.Match));
    }

    function test_check_mismatch() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        assertEq(uint8(reg.check(ACME, bob)), uint8(IPayeeRegistry.PayeeStatus.Mismatch));
        assertEq(uint8(reg.check(ACME, address(0))), uint8(IPayeeRegistry.PayeeStatus.Mismatch));
    }

    function test_check_followsTransfer() public {
        vm.prank(alice);
        reg.register(ACME, "Acme Data Ltd");
        vm.prank(alice);
        reg.transferName(ACME, bob);
        assertEq(uint8(reg.check(ACME, alice)), uint8(IPayeeRegistry.PayeeStatus.Mismatch));
        assertEq(uint8(reg.check(ACME, bob)), uint8(IPayeeRegistry.PayeeStatus.Match));
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_firstComeFirstServed(bytes32 nameHash, address first, address second) public {
        vm.assume(nameHash != bytes32(0));
        vm.assume(first != address(0) && second != address(0));
        vm.prank(first);
        reg.register(nameHash, "x");
        vm.prank(second);
        vm.expectRevert(IPayeeRegistry.NameTaken.selector);
        reg.register(nameHash, "y");
        assertEq(reg.payeeOf(nameHash), first);
    }

    function testFuzz_onlyHolderCanTransfer(bytes32 nameHash, address holder, address attacker, address to) public {
        vm.assume(nameHash != bytes32(0));
        vm.assume(holder != address(0) && attacker != holder && to != address(0));
        vm.prank(holder);
        reg.register(nameHash, "x");
        vm.prank(attacker);
        vm.expectRevert(IPayeeRegistry.NotNameOwner.selector);
        reg.transferName(nameHash, to);
        assertEq(reg.payeeOf(nameHash), holder);
    }
}
