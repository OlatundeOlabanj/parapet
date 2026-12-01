#!/usr/bin/env node
// Engine process. `npm start`. Live when the deployed addresses, deploy blocks and AGENT_PRIVATE_KEY are present,
// otherwise a loudly labelled mock. Never prints a secret.
import { applyNetworkFix } from 'parapet-sdk';
import { ConfigError, loadConfig, redact } from './config.js';
import { buildApp } from './app.js';
import { channelSummary } from './notify.js';

const log = (...a) => console.log(new Date().toISOString(), ...a);
const net = applyNetworkFix();
log(`network: ipv4 first ${net.ipv4first ? 'on' : 'off'}, address auto selection ${net.autoSelectFamily === false ? 'off' : 'default'}`);
let config;
try {
  config = loadConfig(process.env);
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`Configuration problem: ${e.message}`);
    process.exit(2);
  }
  throw e;
}
const app = await buildApp({ config, log });
const { enginePort, merchantPort } = await app.start();
const safe = redact(config);
log(`engine listening on http://${config.host}:${enginePort}`);
if (merchantPort) log(`embedded mock merchant on http://${config.host}:${merchantPort}`);
if (config.mode === 'mock') {
  log('*** MOCK MODE: a simulated chain. Nothing here is on the Aevum testnet. Every result is simulated. ***');
  for (const r of config.modeReasons) log(`    why: ${r}`);
} else {
  log(`live mode: chain ${config.chainId}, rpc host ${new URL(config.rpc).host}, secondary RPC ${config.rpcSecondary ? 'configured' : 'not configured'}`);
  log(`agent address ${app.wallet.address}, tx type ${config.txType}, finality ${config.finalityMode}`);
}
log(channelSummary(app.notifier.enabled()));
for (const w of config.warnings) log(`warning: ${w}`);
log('config', JSON.stringify({ mode: safe.mode, secrets: safe.secrets, vault: safe.vault, registry: safe.registry, token: safe.token }));

const stop = async (sig) => {
  log(`${sig} received, finishing in flight payments (state is saved)`);
  await app.stop();
  process.exit(0);
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
