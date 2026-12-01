// Starts a local chain (anvil, shanghai hardfork) and deploys the real contracts with the real
// deploy script, plus a 6 decimal mock token that behaves like tUSD8 for these tests.
// Nothing here touches a real network. All keys are throwaway and created at run time.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { JsonRpcProvider, Wallet, Contract, Interface } from 'ethers';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const ONE = 1_000_000n; // 1 token, 6 decimals

export const artifact = (sol, name) => JSON.parse(readFileSync(`${ROOT}/contracts/out/${sol}.sol/${name}.json`, 'utf8'));

function sh(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ').replace(/--private-key \S+/, '--private-key ***')} failed:\n${r.stdout}\n${r.stderr}`);
  return `${r.stdout}\n${r.stderr}`;
}

export async function startAnvil({ port = 18545, blockTime = 1 } = {}) {
  // blockTime 0 means instant mining (one block per transaction, no waiting), used by the attack corpus rehearsal.
  const timing = blockTime > 0 ? ['--block-time', String(blockTime)] : [];
  const proc = spawn('anvil', ['--port', String(port), '--chain-id', '31337', '--hardfork', 'shanghai', ...timing, '--silent'], {
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
      if (r.ok) return { url, proc, stop: () => new Promise((res) => { proc.once('exit', res); proc.kill('SIGTERM'); setTimeout(res, 3000); }) };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  proc.kill('SIGTERM');
  throw new Error('anvil did not start. Is Foundry installed? https://getfoundry.sh');
}

export async function deployAll(url) {
  const provider = new JsonRpcProvider(url, undefined, { staticNetwork: true });
  const fund = (addr) => provider.send('anvil_setBalance', [addr, '0x' + (1000n * 10n ** 18n).toString(16)]);
  const deployer = Wallet.createRandom();
  await fund(deployer.address);

  // The real build, with the shanghai opcode scan in front of it.
  sh('bash', ['contracts/script/check-opcodes.sh']);

  const tokenOut = JSON.parse(
    sh('forge', ['create', 'contracts/test/mocks/MockERC20.sol:MockERC20', '--rpc-url', url, '--private-key', deployer.privateKey, '--legacy', '--broadcast', '--json']).replace(/^[^{]*/, '').replace(/\}[^}]*$/, '}'),
  );
  const token = tokenOut.deployedTo;

  const out = sh(
    'forge',
    ['script', 'contracts/script/Deploy.s.sol', '--rpc-url', url, '--private-key', deployer.privateKey, '--legacy', '--broadcast'],
    { TOKEN_ADDRESS: token, EXPECTED_CHAIN_ID: '31337', WRITE_DEPLOYMENT_FILE: 'false' },
  );
  const grab = (label) => {
    const m = new RegExp(`${label}\\s+(0x[0-9a-fA-F]{40})`).exec(out);
    if (!m) throw new Error(`could not find ${label} in the deploy output:\n${out}`);
    return m[1];
  };
  return { provider, fund, token, registry: grab('PayeeRegistry'), vault: grab('AllowanceVault'), deployerAddress: deployer.address };
}

export const abis = () => ({
  vault: artifact('AllowanceVault', 'AllowanceVault').abi,
  registry: artifact('PayeeRegistry', 'PayeeRegistry').abi,
  token: artifact('MockERC20', 'MockERC20').abi,
});

export { Contract, Interface, Wallet, JsonRpcProvider };
