// Small shared helpers: errors, bigint json, id formatting.

/** Error with a stable snake_case code, used for HTTP error bodies. */
export class AppError extends Error {
  constructor(code, message, { status = 400, simulated = false, details } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.simulated = simulated;
    this.details = details;
  }
}

/** A failure the chaos switch made up. Always labelled simulated. */
export class SimulatedFailure extends Error {
  constructor(mode) {
    super(
      mode === 'drop_after_broadcast'
        ? 'simulated: connection dropped after the transaction was sent'
        : 'simulated: the send timed out before the transaction was broadcast',
    );
    this.name = 'SimulatedFailure';
    this.mode = mode;
    this.simulated = true;
  }
}

export const nowSeconds = (clock) => Math.floor(clock.now() / 1000);

/** x * pct / 100 rounded up. */
export const ceilPercent = (x, pct) => (x * BigInt(pct) + 99n) / 100n;

export function isNetworkError(e) {
  if (!e) return false;
  if (e.simulated) return true;
  const code = String(e.code ?? '');
  if (['NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) return true;
  return /ECONN|ETIMEDOUT|timeout|timed out|fetch failed|network|socket|connection (dropped|reset|closed)|502|503|504|429/i.test(String(e.message ?? ''));
}

export function isRevertError(e) {
  return String(e?.code ?? '') === 'CALL_EXCEPTION' || /execution reverted|reverted/i.test(String(e?.message ?? ''));
}
