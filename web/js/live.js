/* Live backend: the same methods as js/mock.js, but backed by the real vault and registry on chain 44005
   (reads over HTTPS from the public RPC, writes through the owner's wallet) and by the engine HTTP API.
   Reads page eth_getLogs in chunks of at most 1,000 blocks and never open a push connection (INTERFACES.md 1.3).
   Owner transactions are sent as legacy transactions (type 0) after an eth_call dry run, so a revert is
   explained in plain words before the wallet prompt opens. */
(function (root) {
  'use strict';
  var Core = (typeof module !== 'undefined' && module.exports && typeof require === 'function') ? require('./core.js') : root.Core;
  var Abi = (typeof module !== 'undefined' && module.exports && typeof require === 'function') ? require('./abi.js') : root.ParapetAbi;
  var REASONS = Core.BLOCK_REASONS;

  function EngineError(code, message, status) { var e = new Error(message); e.code = code; e.status = status; return e; }

  function create(cfg, deps) {
    deps = deps || {};
    var ethers = deps.ethers || root.ethers;
    if (!ethers) throw new Error('The wallet library did not load, so live mode cannot start. Check your connection and reload the page.');
    if (!cfg.vault.address || !cfg.registry.address) throw new Error('Live mode needs the vault and registry addresses. Put them in web/config.js, or add ?vault=0x...&registry=0x... to the page address.');
    var chain = cfg.chain, fetchFn = deps.fetch || (root.fetch && root.fetch.bind(root));
    var read = deps.readProvider || new ethers.JsonRpcProvider(chain.rpc, ethers.Network.from(chain.chainId), { staticNetwork: ethers.Network.from(chain.chainId), batchMaxCount: 1 });
    var vaultI = new ethers.Interface(Abi.VAULT), regI = new ethers.Interface(Abi.REGISTRY);
    var vaultR = new ethers.Contract(cfg.vault.address, Abi.VAULT, read), tokenR = new ethers.Contract(cfg.token.address, Abi.ERC20, read);
    var B = {};
    B.info = { mode: 'live', demo: false, chainId: chain.chainId, vault: cfg.vault.address, registry: cfg.registry.address, token: cfg.token.address, tokenSymbol: cfg.token.symbol, explorer: chain.explorer };

    /* ---------------------------------------------------------------- errors in plain words */
    function mapError(e) {
      if (!e) return new Error('Something went wrong.');
      var inner = e.info && e.info.error, c = e.code;
      if (c === 'ACTION_REJECTED' || c === 4001 || (inner && inner.code === 4001)) { var r = new Error('You closed the wallet request.'); r.code = 4001; return r; }
      var name = (e.revert && e.revert.name) || e.errorName;
      if (name) {
        var args = (e.revert && e.revert.args) || e.errorArgs || [], out = new Error(name); out.code = name; out.args = {};
        if (name === 'ApprovalBlocked') out.args.reason = REASONS[Number(args[0])];
        return out;
      }
      if (e.code === 'WRONG_NETWORK') return e;
      var m = new Error(e.shortMessage || e.message || 'Something went wrong.'); m.code = e.code; return m;
    }

    /* ---------------------------------------------------------------- owner transactions */
    function getSigner(owner) {
      if (deps.getSigner) return deps.getSigner(owner);
      var eth = root.ethereum; if (!eth) return Promise.reject(Object.assign(new Error('No wallet was found in this browser.'), { code: 'NO_WALLET' }));
      var bp = new ethers.BrowserProvider(eth);
      return bp.getNetwork().then(function (n) {
        if (Number(n.chainId) !== chain.chainId) throw Object.assign(new Error('Your wallet is on another network. Switch to ' + chain.name + ' on the Connect screen.'), { code: 'WRONG_NETWORK' });
        return bp.getSigner();
      }).then(function (s) {
        if (owner && s.address.toLowerCase() !== String(owner).toLowerCase()) throw Object.assign(new Error('The account in your wallet changed. Reconnect and try again.'), { code: 'WRONG_ACCOUNT' });
        return s;
      });
    }
    function send(address, abi, fn, args, owner) {
      return getSigner(owner).then(function (signer) {
        var c = new ethers.Contract(address, abi, signer);
        return c[fn].staticCall.apply(c[fn], args).then(function () { return c[fn].apply(c, args.concat([{ type: 0 }])); });
      }).then(function (tx) { return tx.wait().then(function (rc) { if (!rc || rc.status !== 1) throw Object.assign(new Error('The transaction failed on chain.'), { code: 'tx_failed' }); return { txHash: tx.hash }; }); })
        .catch(function (e) { throw mapError(e); });
    }
    function vaultSend(fn, args, owner) { return send(cfg.vault.address, Abi.VAULT, fn, args, owner); }
    function ruleTuple(r) { return [r.dailyBudget, r.perPaymentCap, r.approvalThreshold, r.expiry]; }

    B.approveToken = function (owner, amount) { return send(cfg.token.address, Abi.ERC20, 'approve', [cfg.vault.address, amount], owner); };
    B.deposit = function (owner, amount) { return vaultSend('deposit', [amount], owner); };
    B.withdraw = function (owner, amount) { return vaultSend('withdraw', [amount], owner); };
    B.setAgent = function (owner, agent, rules) { return vaultSend('setAgent', [agent, ruleTuple(rules)], owner); };
    B.updateRules = function (owner, agent, rules) { return vaultSend('updateRules', [agent, ruleTuple(rules)], owner); };
    B.revokeAgent = function (owner, agent) { return vaultSend('revokeAgent', [agent], owner); };
    B.setPayeeAllowed = function (owner, agent, payee, allowed) { return vaultSend('setPayeeAllowed', [agent, payee, !!allowed], owner); };
    B.approvePayment = function (owner, id) { return vaultSend('approvePayment', [id], owner); };
    B.rejectPayment = function (owner, id) { return vaultSend('rejectPayment', [id], owner); };
    B.approvePaymentWithCode = function (owner, id, code) { return vaultSend('approvePaymentWithCode', [id, code], owner); };
    B.withdrawWithCode = function (owner, amount, code) { return vaultSend('withdrawWithCode', [amount, code], owner); };
    B.setHashLock = function (owner, anchor, length, threshold, code) { return vaultSend('setHashLock', [anchor, length, threshold, code], owner); };

    /* ---------------------------------------------------------------- reads */
    function str(v) { return v.toString(); }
    function rulesOut(r) { return { dailyBudget: str(r.dailyBudget), perPaymentCap: str(r.perPaymentCap), approvalThreshold: str(r.approvalThreshold), expiry: str(r.expiry) }; }
    /* The window is a public constant in the vault. If it cannot be read, the documented 24 hours is used. */
    var windowSec = null;
    B.approvalWindow = function () { if (windowSec != null) return Promise.resolve(windowSec); return vaultR.APPROVAL_WINDOW().then(function (v) { windowSec = Number(v); return windowSec; }, function () { return Core.APPROVAL_WINDOW; }); };
    B.balanceOf = function (owner) { return vaultR.balanceOf(owner).then(str); };
    /* A vault deployed before T1.15 has no hashLockOf. Then the lock is reported as not supported and nothing else changes. */
    var NO_LOCK = { supported: false, head: '0x' + '0'.repeat(64), remaining: 0, threshold: '0' };
    B.hashLockOf = function (owner) { return vaultR.hashLockOf(owner).then(function (r) { return { supported: true, head: String(r[0]).toLowerCase(), remaining: Number(r[1]), threshold: str(r[2]) }; }, function () { return NO_LOCK; }); };
    B.walletToken = function (owner) { return Promise.all([tokenR.balanceOf(owner), tokenR.allowance(owner, cfg.vault.address)]).then(function (r) { return { balance: str(r[0]), allowance: str(r[1]) }; }); };
    B.getAgent = function (owner, agent) { return vaultR.getAgent(owner, agent).then(function (r) { return { rules: rulesOut(r[0]), exists: r[1], revoked: r[2] }; }); };
    B.spentToday = function (owner, agent) { return vaultR.spentToday(owner, agent).then(str); };
    B.isPayeeAllowed = function (owner, agent, payee) { return vaultR.isPayeeAllowed(owner, agent, payee); };
    B.receiptIdFor = function (owner, key) { return Core.receiptId(chain.chainId, cfg.vault.address, owner, key); };
    B.getReceipt = function (id) {
      return vaultR.getReceipt(id).then(function (r) {
        return { owner: r.owner, agent: r.agent, payee: r.payee, amount: str(r.amount), status: Abi.PAYMENT_STATUS[Number(r.status)], createdAt: Number(r.createdAt), executedAt: Number(r.executedAt), payeeNameHash: r.payeeNameHash, invoiceId: r.invoiceId, reasonHash: r.reasonHash };
      });
    };
    B.previewPay = function (agent, req) {
      return vaultR.previewPay(agent, [req.owner, req.payee, req.amount, req.payeeNameHash, req.invoiceId, req.reasonHash, req.idempotencyKey]).then(function (r) { return { status: Abi.PAYMENT_STATUS[Number(r[0])], reason: REASONS[Number(r[1])] }; });
    };

    /* ---------------------------------------------------------------- logs: paged, incremental, HTTPS only */
    var vaultScan = { last: null, events: [], pending: null }, regScan = { last: null, names: {}, pending: null }, blockTimes = {};
    function blockTime(n) {
      if (blockTimes[n] != null) return Promise.resolve(blockTimes[n]);
      return read.getBlock(n).then(function (b) { blockTimes[n] = Number(b.timestamp); return blockTimes[n]; });
    }
    /* ---- explorer first log reader (T2.16 spec): the explorer has no block range cap and returns pages of 1,000, but it can
       lag a few blocks, so the newest blocks are filled over RPC. If the explorer is down, empty or answers with something
       unexpected, the caller falls back to plain RPC paging. The response shape assumed is the Blockscout etherscan style
       {status, message, result:[{address, topics, data, blockNumber, timeStamp, transactionHash, logIndex}]}. */
    var stats = { explorerCalls: 0, rpcLogCalls: 0 };
    var rpcLogs = function (f) { stats.rpcLogCalls++; return read.getLogs(f); };
    function explorerOn() { return !!chain.explorerApi && chain.explorerApi !== 'off' && !!fetchFn; }
    function explorerGet(url) {
      stats.explorerCalls++;
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, deps.explorerTimeoutMs || 8000) : null;
      return fetchFn(url, ctl ? { signal: ctl.signal } : undefined).then(function (res) { if (timer) clearTimeout(timer); if (!res.ok) throw new Error('explorer ' + res.status); return res.json(); }, function (e) { if (timer) clearTimeout(timer); throw e; });
    }
    function normExplorerLog(l) {
      var n = function (v) { return Number(v); };
      return { address: l.address, topics: l.topics, data: l.data, blockNumber: n(l.blockNumber), transactionHash: l.transactionHash, index: n(l.logIndex), time: l.timeStamp != null ? n(l.timeStamp) : null };
    }
    function explorerHistory(address, fromBlock) {
      var all = [], seen = {}, from = fromBlock;
      function page() {
        return explorerGet(chain.explorerApi.replace(/\/$/, '') + '/api?module=logs&action=getLogs&fromBlock=' + from + '&toBlock=latest&address=' + address).then(function (body) {
          if (!body || !Array.isArray(body.result)) throw new Error('explorer answered with an unexpected shape');
          var fresh = 0, top = from;
          body.result.forEach(function (raw) {
            var l = normExplorerLog(raw), k = l.transactionHash + ':' + l.index;
            if (!Array.isArray(l.topics) || seen[k]) return;
            seen[k] = 1; fresh++; all.push(l); if (l.blockNumber > top) top = l.blockNumber;
          });
          if (body.result.length >= 1000) { if (!fresh) throw new Error('explorer page did not advance'); from = top; return page(); }
          return all;
        });
      }
      return page();
    }
    /* Returns { logs, tip, via } or null when the explorer cannot be used (the caller then pages over RPC). */
    /* early(logs, deployBlock), when given, receives the explorer's history before the RPC fill of the newer blocks starts. */
    function explorerFirst(address, deployBlock, early) {
      if (!explorerOn()) return Promise.resolve(null);
      return explorerHistory(address, deployBlock).then(function (logs) {
        if (!logs.length) return null;
        logs.forEach(function (l) { if (l.time != null) blockTimes[l.blockNumber] = l.time; });
        var top = logs.reduce(function (m, l) { return l.blockNumber > m ? l.blockNumber : m; }, deployBlock);
        if (early) early(logs, top);
        return read.getBlockNumber().then(function (tip) {
          var fill = top > tip ? Promise.resolve([]) : Core.pagedLogs(function (f) { return rpcLogs(f); }, { address: address }, { fromBlock: top, toBlock: tip, chunk: Core.MAX_LOG_RANGE });
          return fill.then(function (extra) {
            var seen = {}, out = [];
            logs.concat(extra.map(function (l) { return { address: l.address, topics: l.topics, data: l.data, blockNumber: l.blockNumber, transactionHash: l.transactionHash, index: l.index }; })).forEach(function (l) { var k = l.transactionHash + ':' + l.index; if (!seen[k]) { seen[k] = 1; out.push(l); } });
            return { logs: out, tip: tip, via: 'explorer' };
          });
        });
      }).catch(function () { return null; });
    }
    function fetchLogs(address, scan, deployBlock) {
      var first = scan.last == null ? explorerFirst(address, deployBlock) : Promise.resolve(null);
      return first.then(function (viaExplorer) {
        if (viaExplorer) return { logs: viaExplorer.logs, tip: viaExplorer.tip };
        return read.getBlockNumber().then(function (tip) {
          var from = scan.last == null ? deployBlock : scan.last + 1;
          if (from > tip) return { logs: [], tip: tip };
          return Core.pagedLogs(function (f) { return rpcLogs(f); }, { address: address }, { fromBlock: from, toBlock: tip, chunk: Core.MAX_LOG_RANGE }).then(function (logs) { return { logs: logs, tip: tip }; });
        });
      });
    }
    B.readerStats = function () { return { explorerCalls: stats.explorerCalls, rpcLogCalls: stats.rpcLogCalls }; };
    function eventArgs(parsed) {
      var out = {};
      parsed.fragment.inputs.forEach(function (inp, i) {
        var v = parsed.args[i];
        out[inp.name] = inp.name === 'reason' ? REASONS[Number(v)] : inp.name === 'expiry' ? Number(v) : typeof v === 'bigint' ? v.toString() : v;
      });
      return out;
    }
    function decodeLog(l) {
      var p; try { p = vaultI.parseLog({ topics: l.topics, data: l.data }); } catch (e) { return null; }
      return p ? { name: p.name, args: eventArgs(p), txHash: l.transactionHash, blockNumber: l.blockNumber, time: blockTimes[l.blockNumber], logIndex: l.index } : null;
    }
    /* Newest first, one page of at most 1,000 blocks per call, resumable. Used by the read-only proof page so
       it can show the latest items at once and only read further back when someone asks. */
    B.recentScanner = function () {
      var st = { end: null, tip: null, done: false, deploy: cfg.vault.deployBlock, tried: false };
      function rpcPage() {
        var first = st.end == null ? read.getBlockNumber().then(function (t) { st.tip = t; st.end = t; }) : Promise.resolve();
        return first.then(function () {
          var end = st.end, start = Math.max(st.deploy, end - Core.MAX_LOG_RANGE + 1);
          if (end < st.deploy) { st.done = true; return { events: [], done: true, tip: st.tip, deploy: st.deploy, via: 'rpc' }; }
          return rpcLogs({ address: cfg.vault.address, fromBlock: start, toBlock: end }).then(function (logs) {
            var blocks = {}; logs.forEach(function (l) { blocks[l.blockNumber] = 1; });
            return Promise.all(Object.keys(blocks).map(function (n) { return blockTime(Number(n)); })).then(function () {
              var evs = logs.map(decodeLog).filter(Boolean).sort(function (a, b) { return b.blockNumber - a.blockNumber || b.logIndex - a.logIndex; });
              st.end = start - 1; if (start <= st.deploy) st.done = true;
              return { events: evs, done: st.done, from: start, to: end, tip: st.tip, deploy: st.deploy, via: 'rpc' };
            });
          });
        });
      }
      return {
        next: function () {
          if (st.done) return Promise.resolve({ events: [], done: true, tip: st.tip, deploy: st.deploy });
          if (st.rest) return st.rest();
          if (st.tried) return rpcPage();
          st.tried = true;
          var e0 = stats.explorerCalls, r0 = stats.rpcLogCalls, shown = {};
          function decode(logs) {
            var blocks = {}; logs.forEach(function (l) { if (blockTimes[l.blockNumber] == null) blocks[l.blockNumber] = 1; });
            return Promise.all(Object.keys(blocks).map(function (n) { return blockTime(Number(n)); })).then(function () {
              return logs.map(decodeLog).filter(Boolean).sort(function (a, b) { return b.blockNumber - a.blockNumber || b.logIndex - a.logIndex; });
            });
          }
          /* Two steps: hand back the explorer's history at once, then the next call fills the newer blocks over RPC. */
          return new Promise(function (resolve, reject) {
            var full, handed = false;
            full = explorerFirst(cfg.vault.address, st.deploy, function (logs, top) {
              handed = true;
              logs.forEach(function (l) { shown[l.transactionHash + ':' + l.index] = 1; });
              st.rest = function () {
                return full.then(function (r) {
                  /* the fill failed: read newest first over RPC instead; the page drops events it already has */
                  if (!r) { st.rest = null; return rpcPage(); }
                  return decode(r.logs.filter(function (l) { return !shown[l.transactionHash + ':' + l.index]; })).then(function (evs) {
                    st.rest = null; st.done = true; st.tip = r.tip;
                    return { events: evs, done: true, from: st.deploy, to: r.tip, tip: r.tip, deploy: st.deploy, via: 'explorer', explorerCalls: stats.explorerCalls - e0, rpcCalls: stats.rpcLogCalls - r0 };
                  });
                });
              };
              decode(logs).then(function (evs) { resolve({ events: evs, done: false, partial: true, from: st.deploy, to: top, tip: top, deploy: st.deploy, via: 'explorer' }); }, reject);
            });
            full.then(function (r) { if (!handed) { if (r) reject(new Error('no history')); else rpcPage().then(resolve, reject); } }, reject);
          });
        }
      };
    };
    function scanVault() {
      if (vaultScan.pending) return vaultScan.pending;
      vaultScan.pending = fetchLogs(cfg.vault.address, vaultScan, cfg.vault.deployBlock).then(function (r) {
        var blocks = {}; r.logs.forEach(function (l) { blocks[l.blockNumber] = 1; });
        return Promise.all(Object.keys(blocks).map(function (n) { return blockTime(Number(n)); })).then(function () {
          r.logs.forEach(function (l) { var e = decodeLog(l); if (e) vaultScan.events.push(e); });
          vaultScan.last = r.tip; vaultScan.pending = null; return vaultScan.events;
        });
      }).catch(function (e) { vaultScan.pending = null; throw e; });
      return vaultScan.pending;
    }
    function scanRegistry() {
      if (regScan.pending) return regScan.pending;
      regScan.pending = fetchLogs(cfg.registry.address, regScan, cfg.registry.deployBlock).then(function (r) {
        r.logs.forEach(function (l) { var p; try { p = regI.parseLog({ topics: l.topics, data: l.data }); } catch (e) { return; } if (p && p.name === 'PayeeRegistered') regScan.names[p.args.payee.toLowerCase()] = p.args.displayName; });
        regScan.last = r.tip; regScan.pending = null; return regScan.names;
      }).catch(function (e) { regScan.pending = null; throw e; });
      return regScan.pending;
    }
    B.getPayeeNames = function () { return scanRegistry().then(function (n) { return Object.assign({}, n); }); };
    B.getEvents = function (owner) {
      var o = String(owner).toLowerCase();
      return scanVault().then(function (all) {
        var rcOwner = {}; all.forEach(function (e) { if (e.args.receiptId && e.args.owner) rcOwner[e.args.receiptId] = e.args.owner.toLowerCase(); });
        return all.filter(function (e) { var w = e.args.owner ? e.args.owner.toLowerCase() : null; return w === o; })
          .sort(function (a, b) { return a.blockNumber - b.blockNumber || a.logIndex - b.logIndex; }).map(function (e) { return JSON.parse(JSON.stringify(e)); });
      });
    };
    B.getAgents = function (owner) {
      return B.getEvents(owner).then(function (ev) {
        var seen = {}, list = []; ev.forEach(function (e) { if (e.name === 'AgentSet' && !seen[e.args.agent.toLowerCase()]) { seen[e.args.agent.toLowerCase()] = 1; list.push(e.args.agent); } });
        return Promise.all(list.map(function (a) { return Promise.all([B.getAgent(owner, a), B.spentToday(owner, a)]).then(function (r) { return { agent: a, rules: r[0].rules, exists: r[0].exists, revoked: r[0].revoked, spentToday: r[1] }; }); }));
      });
    };
    B.getAllowlist = function (owner, agent) {
      return Promise.all([B.getEvents(owner), B.getPayeeNames()]).then(function (r) {
        var seen = {}, payees = []; r[0].forEach(function (e) { if (e.name === 'PayeeAllowed' && e.args.agent.toLowerCase() === agent.toLowerCase() && !seen[e.args.payee.toLowerCase()]) { seen[e.args.payee.toLowerCase()] = 1; payees.push(e.args.payee); } });
        return Promise.all(payees.map(function (p) { return B.isPayeeAllowed(owner, agent, p).then(function (ok) { return { payee: p, allowed: ok, displayName: r[1][p.toLowerCase()] || null }; }); }));
      });
    };

    /* ---------------------------------------------------------------- engine HTTP */
    function call(base, path, opts) {
      if (!fetchFn) return Promise.reject(EngineError('no_fetch', 'This browser cannot reach the engine.'));
      return fetchFn(base.replace(/\/$/, '') + path, opts).then(function (res) {
        return res.text().then(function (t) {
          var body = null; try { body = t ? JSON.parse(t) : null; } catch (e) { /* not json */ }
          if (!res.ok) throw EngineError(body && body.error && body.error.code || 'http_' + res.status, body && body.error && body.error.message || 'The engine answered with an error (' + res.status + ').', res.status);
          return body;
        });
      }, function () { throw EngineError('unreachable', 'The engine at ' + base + ' is not reachable. Start it, or check the address in web/config.js.'); });
    }
    function post(base, path, body) { return call(base, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    var engine = cfg.engineUrl;
    B.health = function () { return call(engine, '/api/health'); };
    B.config = function () { return call(engine, '/api/config'); };
    B.checkPayee = function (name, address) { return call(engine, '/api/payee/check?name=' + encodeURIComponent(name) + '&address=' + encodeURIComponent(address)); };
    B.setChaos = function (c) { return post(engine, '/api/chaos', c); };
    /* The engine's Shield (T2.19) is not on main yet, so the answer shape is assumed to be { verdict, flags, sentence }. Anything else, a 404 or an unreachable engine gives null and the page checks by itself. */
    B.shieldCheck = function (address, owner) {
      return call(engine, '/api/shield/check?address=' + encodeURIComponent(address) + (owner ? '&owner=' + encodeURIComponent(owner) : '')).then(function (r) { return r && ['safe', 'caution', 'block'].indexOf(r.verdict) >= 0 && Array.isArray(r.flags) && r.sentence ? r : null; }, function () { return null; });
    };
    B.notifyConfig = function () { return call(engine, '/api/notify/config'); };
    B.notifySubscribe = function (sub) { return post(engine, '/api/notify/subscribe', sub); };
    B.notifyUnsubscribe = function (endpoint) { return call(engine, '/api/notify/subscribe', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: endpoint }) }); };
    B.notifyTest = function () { return post(engine, '/api/notify/test', {}); };
    B.catalog = function () { return call(cfg.merchantUrl, '/api/catalog'); };
    B.startRun = function (r) { return post(engine, '/api/agent/runs', { owner: r.owner, merchantUrl: r.merchantUrl || cfg.merchantUrl, resource: r.resource, hostile: !!r.hostile }); };
    B.getRun = function (id) { return call(engine, '/api/agent/runs/' + encodeURIComponent(id)); };
    B.getPayment = function (key) { return call(engine, '/api/payments/' + encodeURIComponent(key)); };
    B.attacks = function () { return call(engine, '/api/redteam/attacks'); };
    B.runAttack = function (id, owner) { return post(engine, '/api/redteam/run', { attack: id, owner: owner }); };

    /* The reason sentences live off chain, in the engine's own log. Missing engine means the UI shows the reason hash. */
    var notes = { owner: null, at: 0, map: {}, pending: null };
    B.getNote = function (idOrKey) {
      var owner = root.Api && root.Api.owner ? root.Api.owner() : null; if (!owner) return Promise.resolve(null);
      var fresh = notes.owner === owner && Date.now() - notes.at < 4000;
      var p = fresh ? Promise.resolve() : (notes.pending && notes.owner === owner ? notes.pending : (notes.owner = owner, notes.pending = call(engine, '/api/payments?owner=' + encodeURIComponent(owner) + '&limit=200').then(function (rows) {
        notes.map = {};
        if (Array.isArray(rows)) rows.forEach(function (row) { if (!row) return; var n = { reason: row.reason || null, payeeName: null }; if (row.receiptId) notes.map[row.receiptId] = n; if (row.idempotencyKey) notes.map[row.idempotencyKey] = n; });
      }).catch(function () { notes.map = {}; }).then(function () { notes.at = Date.now(); notes.pending = null; })));
      return p.then(function () { return notes.map[idOrKey] || null; });
    };
    B._mapError = mapError;
    return B;
  }

  var api = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LiveBackend = api;
})(typeof window !== 'undefined' ? window : globalThis);
