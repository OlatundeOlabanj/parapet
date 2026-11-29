// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

/// @notice Spike. Runs the third party ML-DSA-65 verifier bytecode (eth-act/ml-dsa-fv, MlDsaOpt/65/v3, Apache-2.0,
///         the same bytes Signatory deployed on Aevum) under evm_version = "shanghai" against the upstream vectors,
///         and prints the gas. Nothing in Parapet depends on this file. See docs/PQ_ONCHAIN_SPIKE.md.
contract PqVerifierCompatTest is Test {
    address internal verifier;

    function setUp() public {
        string memory hexCode = vm.readFile("contracts/test/fixtures/pq/mldsa65-v3.hex");
        bytes memory code = vm.parseBytes(string.concat("0x", _trim(hexCode)));
        verifier = address(uint160(0x3066));
        vm.etch(verifier, code);
    }

    function _trim(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 n = b.length;
        while (n > 0 && (b[n - 1] == 0x0a || b[n - 1] == 0x0d || b[n - 1] == 0x20)) n--;
        bytes memory out = new bytes(n);
        for (uint256 i; i < n; i++) out[i] = b[i];
        return string(out);
    }

    function test_pinnedBytes() public view {
        assertEq(verifier.code.length, 23422);
        assertEq(sha256(verifier.code), 0x20b7b62dbeccab0b5255fb8202c37233611b10aeb7bb9dd4010d2f2817ee291a);
    }

    function test_upstreamVectorsOnShanghai() public {
        string memory path = "contracts/test/fixtures/pq/mldsa65-calldata.txt";
        uint256 valid;
        uint256 invalid;
        uint256 maxGas;
        while (true) {
            string memory row = vm.readLine(path);
            if (bytes(row).length == 0) break;
            string[] memory fields = vm.split(row, " ");
            bytes memory input = bytes(fields[0]).length < 2 ? bytes("") : vm.parseBytes(string.concat("0x", fields[0]));
            bool expected = keccak256(bytes(fields[1])) == keccak256("1");
            uint256 g = gasleft();
            (bool ok, bytes memory out) = verifier.staticcall(input);
            uint256 used = g - gasleft();
            if (used > maxGas) maxGas = used;
            bool accepted = ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
            assertEq(accepted, expected, row);
            expected ? ++valid : ++invalid;
        }
        assertEq(valid, 15);
        assertEq(invalid, 42);
        emit log_named_uint("max gas over the 57 vectors (staticcall, measured here)", maxGas);
    }
}
