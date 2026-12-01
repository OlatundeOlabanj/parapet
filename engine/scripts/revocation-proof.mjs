#!/usr/bin/env node
// READ ONLY. Proves from vault events that a revoked agent could not pay afterwards. Needs no key, sends nothing.
//   node scripts/revocation-proof.mjs 0xAgentAddress          plain text
//   node scripts/revocation-proof.mjs 0xAgentAddress --json   the same data as JSON
// Uses the vault, RPC, explorer and vault deploy block from the same config as the engine (config/addresses.json, or
// ADDRESSES_FILE to point at another file, and the usual VAULT_ADDRESS, RPC_URL, EXPLORER_URL overrides).
import { JsonRpcProvider } from 'ethers';
import { applyNetworkFix, LogReader } from 'parapet-sdk';
import { loadConfig, ConfigError } from '../src/config.js';
import { Rpc } from '../src/rpc.js';
import { VaultClient } from '../src/vault.js';
import { revocationProof, formatProof } from '../src/revocation.js';

applyNetworkFix();
const args = process.argv.slice(2);
const json = args.includes('--json');
const agent = args.find((a) => !a.startsWith('--'));
if (!agent) {
  console.error('Usage: node scripts/revocation-proof.mjs <agentAddress> [--json]');
  process.exit(2);
}
let config;
try {
  config = loadConfig(process.env, { addressesPath: process.env.ADDRESSES_FILE || undefined });
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`Configuration problem: ${e.message}`);
    process.exit(2);
  }
  throw e;
}
if (!config.vault || !config.rpc) {
  console.error('No vault address or RPC is configured (deployed addresses file or VAULT_ADDRESS and RPC_URL). Nothing to read.');
  process.exit(2);
}
const rpc = new Rpc({ primary: new JsonRpcProvider(config.rpc, config.chainId, { staticNetwork: true, batchMaxCount: 1 }), retry: { attempts: config.rpcRetryAttempts, baseMs: config.rpcRetryBaseMs } });
const logReader = new LogReader({ rpc, explorerUrl: config.explorerLogs === 'on' ? config.explorer : null, fillBlocks: config.explorerFillBlocks, retry: { attempts: 3 } });
const vault = new VaultClient({ address: config.vault, chainId: config.chainId, rpc });
try {
  const result = await revocationProof({ vault, rpc, logReader, agent, explorer: config.explorer, fromBlock: config.vaultDeployBlock ?? 0 });
  console.log(json ? JSON.stringify(result, null, 2) : formatProof(result));
} catch (e) {
  console.error(e?.code === 'invalid_request' ? e.message : 'Could not read the chain. Nothing was sent. Try again in a moment.');
  process.exit(1);
}
