// Chaos switch. A simulation made inside our own engine. It does not touch the real RPC and does
// not claim a real outage. Every response that comes from it carries simulated: true.
import { AppError } from './util.js';

export const CHAOS_MODES = ['drop_after_broadcast', 'timeout_before_broadcast'];

export class Chaos {
  constructor() {
    this.enabled = false;
    this.mode = null;
  }

  set({ enabled, mode } = {}) {
    if (typeof enabled !== 'boolean') {
      throw new AppError('invalid_request', 'enabled must be true or false.', { simulated: true });
    }
    if (enabled && !CHAOS_MODES.includes(mode)) {
      throw new AppError('invalid_chaos_mode', `mode must be one of: ${CHAOS_MODES.join(', ')}.`, { simulated: true });
    }
    this.enabled = enabled;
    this.mode = enabled ? mode : null;
    return this.state();
  }

  /** The response shape of POST /api/chaos and the chaos block of /api/health. */
  state() {
    return { enabled: this.enabled, mode: this.mode, simulated: true };
  }

  /** Mode to inject on the FIRST send of a payment, once per payment. Null when off or already injected. */
  takeFor(rec) {
    if (!this.enabled || rec.simulatedFailures.length > 0) return null;
    return this.mode;
  }
}
