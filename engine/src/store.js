// Tiny JSON state store. In memory, or backed by a file that is rewritten atomically on every put.
// The file holds payment records (including signed raw transactions, which are not secret) and run
// records. It never holds private keys. The file is created with mode 0600.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class Store {
  constructor({ file = null } = {}) {
    this.file = file;
    this.data = { payments: {}, runs: {}, meta: {} };
    if (file && existsSync(file)) {
      this.data = { ...this.data, ...JSON.parse(readFileSync(file, 'utf8')) };
    }
  }

  get(ns, key) {
    return this.data[ns]?.[key] ?? null;
  }

  put(ns, key, value) {
    if (!this.data[ns]) this.data[ns] = {};
    this.data[ns][key] = value;
    this.save();
    return value;
  }

  all(ns) {
    return Object.values(this.data[ns] ?? {});
  }

  save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  /** Deep copy of the data, used by tests to model a process restart with an in memory store. */
  snapshot() {
    return JSON.parse(JSON.stringify(this.data));
  }

  static fromSnapshot(snap) {
    const s = new Store();
    s.data = { payments: {}, runs: {}, meta: {}, ...JSON.parse(JSON.stringify(snap)) };
    return s;
  }
}
