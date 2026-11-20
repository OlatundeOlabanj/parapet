// Proof feed (T2.14). Lets a judge read what the contract did, with no wallet and no login:
//   - the latest result of each of the five red team attacks
//   - the last 20 receipts (executed and blocked) with transaction hashes and explorer links
// Receipts come from vault events (read in chunks of at most 1,000 blocks over HTTPS), so they survive engine restarts.
// Red team results are kept in the state store and in a public file, because an attack's own words (its reason text) are
// hashed on chain and cannot be read back from events.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { formatUnits } from 'ethers';
import { ATTACKS } from './attacks.js';
import { BLOCK_REASON } from './abi.js';

const RECEIPT_LIMIT = 20;

export class ProofFeed {
  /**
   * @param {object} o
   * @param {import('./store.js').Store} o.store
   * @param {import('./vault-events.js').VaultEvents} [o.vaultEvents]
   * @param {object} o.config {chainId, explorer, vault, backend, proofDir}
   */
  constructor({ store, vaultEvents = null, config, clock = { now: () => Date.now() } }) {
    Object.assign(this, { store, vaultEvents, config, clock });
    this.live = config.backend === 'live';
    // A simulation never overwrites a committed live proof: mock results go to their own file.
    this.file = config.proofDir ? join(config.proofDir, this.live ? 'redteam-latest.json' : 'redteam-latest.mock.json') : null;
    this._restoreFromFile();
  }

  /** After a restart with an empty state store, take the latest results back from the public file. */
  _restoreFromFile() {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8'));
      if (j.chainId !== undefined && Number(j.chainId) !== Number(this.config.chainId)) return;
      for (const a of j.attacks ?? []) {
        if (a?.attack && a.status !== 'never_run' && !this.store.get('proof', a.attack)) {
          const { attack, expectedReason, result, passed, simulated, note, error, ranAt } = a;
          this.store.put('proof', attack, { attack, expectedReason, result, passed, simulated, note, error, ranAt });
        }
      }
    } catch {
      /* an unreadable file is ignored, the next run rewrites it */
    }
  }

  /** Called after every red team run. */
  recordRedTeam(out) {
    this.store.put('proof', out.attack, { ...out, ranAt: Math.floor(this.clock.now() / 1000) });
    this._writeFile();
  }

  _status(last) {
    if (!last) return 'never_run';
    if (last.passed) return 'passed';
    return last.simulated ? 'simulated' : 'failed';
  }

  redTeam() {
    return ATTACKS.map((a) => {
      const last = this.store.get('proof', a.id);
      const entry = { attack: a.id, title: a.title, description: a.description, expectedReason: a.expectedReason, status: this._status(last) };
      if (last) {
        entry.ranAt = last.ranAt;
        entry.passed = last.passed;
        entry.simulated = last.simulated;
        entry.result = last.result;
        if (last.note) entry.note = last.note;
        if (last.error) entry.error = last.error;
      }
      return entry;
    });
  }

  _writeFile() {
    if (!this.file) return;
    try {
      mkdirSync(join(this.file, '..'), { recursive: true });
      const body = {
        generatedAt: Math.floor(this.clock.now() / 1000),
        backend: this.config.backend,
        simulated: !this.live,
        chainId: this.config.chainId,
        vault: this.config.vault,
        explorer: this.config.explorer,
        about: this.live
          ? 'Latest result of each red team attack against the deployed vault. passed is true only with a transaction hash the engine re-read from the chain.'
          : 'SIMULATED. These results came from a mock chain and cannot count as passed.',
        attacks: this.redTeam(),
      };
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`);
      renameSync(tmp, this.file);
    } catch {
      /* a full disk must not break a red team run */
    }
  }

  async receipts() {
    if (!this.vaultEvents) return { chainReadable: false, receipts: [] };
    try {
      const rows = await this.vaultEvents.list({ owner: null, reasonNames: BLOCK_REASON, limit: 5000 });
      const keep = rows.filter((r) => r.status === 'Executed' || r.status === 'Blocked').slice(0, RECEIPT_LIMIT);
      return {
        chainReadable: true,
        receipts: keep.map((r) => ({
          receiptId: r.receiptId,
          status: r.status,
          blockReason: r.status === 'Blocked' ? r.blockReason : 'None',
          reason: r.reason,
          owner: r.owner,
          payee: r.payee,
          amount: r.amount,
          amountDisplay: `${formatUnits(BigInt(r.amount), 6)} tUSD8`,
          txHash: r.txHash,
          explorerUrl: r.txHash ? `${this.config.explorer}/tx/${r.txHash}` : null,
          blockNumber: r.blockNumber,
          createdAt: r.createdAt,
        })),
      };
    } catch {
      return { chainReadable: false, receipts: [] };
    }
  }

  async build() {
    const { chainReadable, receipts } = await this.receipts();
    return {
      generatedAt: Math.floor(this.clock.now() / 1000),
      backend: this.config.backend,
      simulated: !this.live,
      chainId: this.config.chainId,
      vault: this.config.vault,
      explorer: this.config.explorer,
      chainReadable,
      redTeam: this.redTeam(),
      receipts,
    };
  }
}
