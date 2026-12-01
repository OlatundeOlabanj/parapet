// Post-quantum payee statements, checked off chain. A payee signs "name N pays to address A until T" with ML-DSA-65.
// The engine keeps the statement and, when asked about a payee, verifies it against the key hash the payee committed in
// the PayeeKeys contract. This never moves money and the vault does not read it: it only makes the answer to
// "who am I paying" stronger for payees that opted in. A payee with no committed key is reported as 'none', not as a problem.
import { getAddress } from 'ethers';
import { verifyStatement, pqKeyHash } from 'parapet-sdk';
import { AppError } from './util.js';

const NS = 'pqStatements';
const keyFor = (nameHash, payee) => `${String(nameHash).toLowerCase()}:${getAddress(payee)}`;

export class PqAttestations {
  /** @param {{keys: {keyOf: Function}, store: object, registry: string, chainId: number, clock: {nowSeconds?: Function, now?: Function}}} o */
  constructor({ keys, store, registry, chainId, clock }) {
    Object.assign(this, { keys, store, registry: getAddress(registry), chainId, clock });
  }

  now() {
    if (this.clock?.nowSeconds) return Math.floor(this.clock.nowSeconds());
    return Math.floor((this.clock?.now ? this.clock.now() : Date.now()) / 1000);
  }

  /** Verifies a statement against the chain and stores it if good. Throws AppError(400) if not. */
  async submit({ statement, publicKey } = {}) {
    if (!statement || !publicKey) throw new AppError('invalid_request', 'statement and publicKey are required.');
    const k = await this.keys.keyOf(statement.nameHash);
    if (!k.active) throw new AppError('no_key_committed', 'No post-quantum key hash is committed on chain for this name, so a statement cannot be checked.');
    const r = verifyStatement({ statement, publicKey }, { chainId: this.chainId, registry: this.registry, nameHash: statement.nameHash, payee: statement.payee, keyHash: k.active, now: this.now() });
    if (!r.ok) throw new AppError('statement_rejected', `The statement was not accepted: ${r.reason}.`);
    this.store.put(NS, keyFor(statement.nameHash, statement.payee), { statement, publicKey, receivedAt: this.now() });
    return { accepted: true, status: r.status, nameHash: statement.nameHash, payee: getAddress(statement.payee), notAfter: Number(statement.notAfter), keyHash: pqKeyHash(publicKey) };
  }

  /**
   * What a payer should know about this name and address.
   * level: 'none'     no key committed, nothing to report
   *        'attested' a valid statement, signed by the committed key, covers this address now
   *        'warning'  a key is committed but there is no valid statement for this address (or a key change is pending)
   */
  async status(nameHash, payee) {
    const k = await this.keys.keyOf(nameHash);
    if (!k.active) return { level: 'none', status: 'no_key', keyCommitted: false };
    const base = { keyCommitted: true, keyHash: k.active, committedAt: k.committedAt, locked: k.locked, pendingChange: k.pending ? { keyHash: k.pending, activeAt: k.pendingAt } : null };
    const rec = this.store.get(NS, keyFor(nameHash, payee));
    let r = { ok: false, status: 'no_statement', reason: 'no signed statement has been received for this address' };
    if (rec) r = verifyStatement(rec, { chainId: this.chainId, registry: this.registry, nameHash, payee, keyHash: k.active, now: this.now() });
    if (r.ok && !k.pending) return { level: 'attested', status: 'attested', ...base, notAfter: Number(rec.statement.notAfter) };
    return { level: 'warning', status: r.ok ? 'key_change_pending' : r.status, reason: r.ok ? 'the payee has proposed a new post-quantum key that has not taken over yet' : r.reason, ...base };
  }
}
