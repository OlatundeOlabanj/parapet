// Five minute quickstart, runs against the SDK's simulated chain. Run it with:  npm run quickstart
// Swap MockProvider for `new JsonRpcProvider(RPC_URL)` and the mock owner setup for a real owner to use it on a network.
import { Wallet } from 'ethers';
import { MockProvider } from 'parapet-sdk/mock';
import { buildPayment, explainBlock, nameHash, previewPay, pay, waitForReceipt } from 'parapet-sdk';

// 0. A simulated chain, and a simulated owner who already did their part: deposited tUSD8, set up our agent key
//    (daily budget 3, per payment cap 1, approval above 0.50) and allowlisted one registered merchant.
const chain = new MockProvider();
const agent = new Wallet(Wallet.createRandom().privateKey, chain); // a throwaway key
const owner = '0x2222222222222222222222222222222222222222';
const merchant = '0x3333333333333333333333333333333333333333';
chain.registerDirect(merchant, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
chain.vault.deposit(owner, 3_000_000n);
chain.vault.setAgent(owner, agent.address, { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(chain.time + 86400) });
chain.vault.setPayeeAllowed(owner, agent.address, merchant, true);
const vault = chain.vault.address;
const chainId = Number(chain.chainId);
const mineOnWait = async () => chain.mine(); // the simulated chain only moves when told to

async function attempt(label, input) {
  console.log(`\n${label}`);
  // 1. Build: checks the input, hashes the name and the reason, makes an idempotency key.
  const payment = buildPayment(input);
  // 2. Preview: ask the vault what it would do. Free, sends nothing.
  const preview = await previewPay({ provider: chain, vault, agent: agent.address, payment });
  console.log(`  preview: ${preview.allowed ? 'allowed' : 'would be blocked'}. ${preview.explanation}`);
  // 3. Pay: one transaction from the agent key. A blocked payment is still a mined transaction.
  const sent = await pay({ signer: agent, vault, chainId, payment });
  // 4. Wait: the outcome is read from the vault's own event, not from "the transaction succeeded".
  const result = await waitForReceipt({ provider: chain, vault, chainId, txHash: sent.txHash, payment, sleep: mineOnWait });
  console.log(`  outcome: ${result.outcome}${result.blockReason !== 'None' ? ` (${result.blockReason})` : ''}. ${result.explanation}`);
  return result;
}

await attempt('Pay 0.25 tUSD8 to the registered, allowlisted merchant', { owner, payee: merchant, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'market brief' });
await attempt('Same merchant, but under a look-alike name', { owner, payee: merchant, amount: '250000', payeeName: 'Acme Data Limited', reason: 'look-alike name' });
await attempt('Pay 1.50 tUSD8, above the per-payment cap', { owner, payee: merchant, amount: '1500000', payeeName: 'Acme Data Ltd', reason: 'too much' });
console.log(`\nAny block reason has a plain sentence: ${explainBlock('ExceedsDailyBudget')}`);
