# Run from anywhere: make -C contracts <target>
ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))/..)

.PHONY: build test check-opcodes verify-bytecode

build:
	cd $(ROOT) && forge build

test:
	cd $(ROOT) && forge test

# Fails if any artifact has a Cancun-only opcode or was not compiled for shanghai. Run before every deploy.
check-opcodes:
	bash $(ROOT)/contracts/script/check-opcodes.sh

# Compare the deployed code on chain with the local build (needs RPC_URL and deployed addresses).
verify-bytecode:
	bash $(ROOT)/contracts/script/verify-bytecode.sh
