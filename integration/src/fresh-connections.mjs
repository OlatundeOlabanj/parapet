// A new connection for every RPC request, used by the live run.
// ethers sends requests through Node's http and https modules, which since Node 19 keep connections open and reuse them.
// If something between this machine and the RPC silently drops an idle connection, the next request on it gets no answer,
// and ethers waits its default 300 seconds before it fails. Opening a new connection each time costs a little per call.
import http from 'node:http';
import https from 'node:https';

export function freshGetUrl(Fetch) {
  const over = {
    http: Fetch.createGetUrlFunc({ agent: new http.Agent({ keepAlive: false }) }),
    https: Fetch.createGetUrlFunc({ agent: new https.Agent({ keepAlive: false }) }),
  };
  return (req, signal) => over[req.url.split(':')[0].toLowerCase()](req, signal);
}

/** Applies it to every ethers provider created from the same ethers install as `Fetch` (ethers' FetchRequest). */
export function useFreshConnections(Fetch) {
  Fetch.registerGetUrl(freshGetUrl(Fetch));
}
