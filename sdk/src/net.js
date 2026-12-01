// Node network fix (INTERFACES 1.11). On some machines Node's fetch to https://rpc-test.qday.info times out (ETIMEDOUT)
// while curl and cast work. The cause is the IPv6 first lookup combined with Node's "happy eyeballs" address
// selection. The fix is the same as running with
//   NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"
// done from code, so nobody has to remember it. Calling it twice is harmless. It changes only how Node picks an address.
import dns from 'node:dns';
import net from 'node:net';

export const NETWORK_HINT =
  'The connection timed out. On some machines Node needs: export NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection" (then run the command again). curl and cast working while Node times out is the sign of this problem.';

let applied = null;

/** Prefers IPv4 and turns off address auto selection. Returns what was set, for tests and for a startup log line. */
export function applyNetworkFix() {
  if (applied) return applied;
  const done = { ipv4first: false, autoSelectFamily: null };
  try {
    dns.setDefaultResultOrder('ipv4first');
    done.ipv4first = true;
  } catch {
    // very old Node: nothing to set
  }
  try {
    if (typeof net.setDefaultAutoSelectFamily === 'function') {
      net.setDefaultAutoSelectFamily(false);
      done.autoSelectFamily = false;
    }
  } catch {
    // not available: nothing to set
  }
  applied = done;
  return done;
}

/** True when the error looks like a connect timeout, which is the symptom this fix is for. */
export function isConnectTimeout(e) {
  if (!e) return false;
  const text = [e.code, e.cause?.code, e.errors?.[0]?.code, e.message, e.shortMessage, e.cause?.message].map((t) => String(t ?? '')).join(' ');
  return /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|ENETUNREACH|connect timeout|timed? ?out/i.test(text);
}

/** Adds the plain hint to a connect timeout error once. Never changes an error that is not a connect timeout. */
export function withNetworkHint(e) {
  if (!isConnectTimeout(e) || e.parapetHint) return e;
  try {
    e.parapetHint = NETWORK_HINT;
    e.message = `${e.message} (${NETWORK_HINT})`;
  } catch {
    // frozen error object: leave it alone
  }
  return e;
}
