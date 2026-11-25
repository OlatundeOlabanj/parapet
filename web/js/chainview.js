/* Data sources shared by the proof page and the guided tour. Both read the chain's public events without a wallet.
   "demo" is the in-page mock, labelled wherever it is shown. "live" reads the vault over HTTPS, newest first, in
   pages of at most 1,000 blocks. */
(function (root) {
  'use strict';
  var ATTACK_IDS = ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay'];
  function makeDemo() {
    var M = root.MockBackend.create({ latency: 0, stepDelay: 0 }), o = M.info.demoOwner;
    return ATTACK_IDS.reduce(function (p, id) { return p.then(function () { return M.runAttack(id, o); }); }, Promise.resolve()).then(function () {
      return M.getEvents(o).then(function (ev) {
        var all = ev.slice().sort(function (a, b) { return b.blockNumber - a.blockNumber || b.logIndex - a.logIndex; }), given = false;
        return { kind: 'demo', info: M.info, tip: M._state().block, deploy: 0,
          scanner: function () { return { next: function () { var d = given; given = true; return Promise.resolve(d ? { events: [], done: true } : { events: all, done: true, tip: M._state().block, deploy: 0, from: 0, to: M._state().block }); } }; },
          getReceipt: function (id) { return M.getReceipt(id); }, names: function () { return M.getPayeeNames(); }, checkPayee: function (n, a) { return M.checkPayee(n, a); } };
      });
    });
  }
  function makeLive(cfg) {
    if (root.__ethersFailed || !root.ethers) return Promise.reject(new Error('The library that reads the chain did not load. Check your connection and reload the page.'));
    var c = JSON.parse(JSON.stringify(cfg)); c.registry.deployBlock = c.registry.deployBlock || c.vault.deployBlock;
    var live = root.LiveBackend.create(c);
    return Promise.resolve({ kind: 'live', info: live.info, scanner: live.recentScanner, getReceipt: live.getReceipt, names: live.getPayeeNames, checkPayee: live.checkPayee });
  }
  root.ChainView = { open: function (cfg, demo) { return demo ? makeDemo() : makeLive(cfg); } };
})(window);
