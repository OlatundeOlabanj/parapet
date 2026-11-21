#!/usr/bin/env node
// Merchant process for live mode (reads receipts from the real chain). In mock mode the engine process embeds the
// merchant, because only it owns the simulated chain. Never prints a secret.
import { ConfigError, hostOf, loadConfig } from '../../engine/src/config.js';
import { defaultProviderFactory } from '../../engine/src/app.js';
import { Rpc } from '../../engine/src/rpc.js';
import { VaultClient } from '../../engine/src/vault.js';
import { Store } from '../../engine/src/store.js';
import { Merchant } from './merchant.js';

try {
  const c = loadConfig(process.env);
  if (c.mode !== 'live') {
    console.error('The standalone merchant needs live configuration (VAULT_ADDRESS, REGISTRY_ADDRESS, deploy blocks, AGENT_PRIVATE_KEY unused here but MODE must resolve to live).');
    console.error('For the mock stack, run the engine: it embeds the mock merchant.');
    process.exit(2);
  }
  if (!c.merchantPayee) throw new ConfigError('MERCHANT_PAYEE_ADDRESS is required for the merchant.', ['MERCHANT_PAYEE_ADDRESS']);
  const rpc = new Rpc({ primary: defaultProviderFactory(c.rpc, c.chainId), secondary: c.rpcSecondary ? defaultProviderFactory(c.rpcSecondary, c.chainId) : null });
  const vault = new VaultClient({ address: c.vault, chainId: c.chainId, rpc });
  const merchant = new Merchant({ vault, store: new Store({ file: c.merchantStateFile }), config: { name: c.merchantName, payee: c.merchantPayee, chainId: c.chainId, token: c.token, corsOrigin: c.corsOrigin } });
  const server = merchant.server();
  server.listen(c.merchantPort, c.host, () => console.log(`merchant "${c.merchantName}" listening on http://${c.host}:${c.merchantPort} (chain ${c.chainId}, rpc host ${hostOf(c.rpc)})`));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`Configuration problem: ${e.message}`);
    process.exit(2);
  }
  throw e;
}
