#!/usr/bin/env node
// Registers MERCHANT_NAME in the PayeeRegistry for the merchant address. The merchant key is read from the
// environment variable PAYEE_PRIVATE_KEY, used once to sign, and never printed or stored.
import { Interface, JsonRpcProvider, Wallet } from 'ethers';
import { ConfigError, loadConfig } from '../src/config.js';
import { REGISTRY_ABI } from '../src/abi.js';
import { nameHash } from '../src/names.js';

try {
  const c = loadConfig({ ...process.env, MODE: 'mock' }); // only reading addresses and the RPC here
  const key = process.env.PAYEE_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new ConfigError('Set PAYEE_PRIVATE_KEY (0x plus 64 hex) in the environment for this one command.', ['PAYEE_PRIVATE_KEY']);
  if (!c.registry) throw new ConfigError('The registry address is not set (REGISTRY_ADDRESS or config/addresses.json).', ['REGISTRY_ADDRESS']);
  const provider = new JsonRpcProvider(c.rpc, c.chainId, { staticNetwork: true, batchMaxCount: 1 });
  const wallet = new Wallet(key, provider);
  const iface = new Interface(REGISTRY_ABI);
  const hash = nameHash(c.merchantName);
  const call = async (name, args) => iface.decodeFunctionResult(name, await provider.call({ to: c.registry, data: iface.encodeFunctionData(name, args) }))[0];
  const holder = await call('payeeOf', [hash]);
  if (holder.toLowerCase() === wallet.address.toLowerCase()) {
    console.log(`"${c.merchantName}" is already registered to ${wallet.address}. Nothing to do.`);
    process.exit(0);
  }
  if (holder !== '0x0000000000000000000000000000000000000000') {
    console.error(`"${c.merchantName}" is registered to a different address (${holder}). Pick another MERCHANT_NAME.`);
    process.exit(3);
  }
  const data = iface.encodeFunctionData('register', [hash, c.merchantName]);
  const gas = (BigInt(await provider.estimateGas({ from: wallet.address, to: c.registry, data })) * 120n) / 100n;
  const gasPrice = BigInt((await provider.getFeeData()).gasPrice) * 125n / 100n;
  const tx = await wallet.sendTransaction({ type: 0, to: c.registry, data, gasLimit: gas, gasPrice });
  console.log(`sent ${tx.hash}`);
  console.log(`${c.explorer}/tx/${tx.hash}`);
  const r = await tx.wait(1);
  console.log(r.status === 1 ? `registered "${c.merchantName}" to ${wallet.address}` : 'the transaction reverted');
  process.exit(r.status === 1 ? 0 : 1);
} catch (e) {
  console.error(e instanceof ConfigError ? `Configuration problem: ${e.message}` : `Failed: ${e?.shortMessage ?? e?.message ?? 'unknown error'}`);
  process.exit(e instanceof ConfigError ? 2 : 1);
}
