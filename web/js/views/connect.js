/* Connect screen: says what connecting does and does not do, then connects and checks the network. */
(function (root) {
  'use strict';
  var UI = root.UI, W = root.Wallet, cfg = root.PARAPET_CONFIG, chain = cfg.chain;

  function render(el) {
    el.innerHTML = '<h1>Connect your wallet</h1><div id="c" class="stack"></div>';
    var box = el.querySelector('#c');

    function paint() {
      var s = W.state, html = '';
      html += '<p>Connecting does not let this app move your funds. Connecting only shares your account address. ' +
        'Every deposit, rule change, approval and revoke opens its own wallet prompt, and you read it and confirm it there.</p>';
      if (cfg.mode === 'mock') html += '<p class="small"><span class="pill">Demo data</span> This build runs on demo data. The demo owner is used for every screen. Connecting a real wallet here only tests the connection steps.</p>';
      if (!s.available) {
        html += '<div class="card"><h3>No wallet found</h3><p class="small">Open this page in your wallet app\'s browser, or install a browser wallet, then reload.</p></div>';
      } else if (!s.address) {
        html += '<button class="btn primary block" type="button" id="connect">Connect wallet</button>';
      } else {
        html += '<ul class="list"><li><div class="row"><span>Wallet</span>' + UI.status('ok', 'Connected') + '</div><div class="small num" style="word-break:break-all">' + UI.esc(s.address) + '</div></li>';
        if (W.onRightChain()) {
          html += '<li><div class="row"><span>Network</span>' + UI.status('ok', chain.name) + '</div><div class="small muted">Chain ' + chain.chainId + '</div></li>';
          var g = W.formatGas(s.gas);
          html += '<li><div class="row"><span>Gas balance</span><span class="num">' + UI.esc(g || 'Unknown') + '</span></div>' +
            (s.gas === 0n ? '<div class="small">This wallet has no ' + chain.nativeSymbol + ' for gas. The QDay testnet faucet gives ' + chain.nativeSymbol + '.</div>' : '') + '</li></ul>';
          html += '<a class="btn primary block" href="#/home">Continue</a>';
        } else {
          html += '<li><div class="row"><span>Network</span>' + UI.status('stop', 'Wrong network') + '</div><div class="small">Your wallet is on chain ' + UI.esc(s.chainId) + '. Parapet runs on ' + UI.esc(chain.name) + ' (chain ' + chain.chainId + ').</div></li></ul>';
          html += '<button class="btn primary block" type="button" id="switch">Switch to ' + UI.esc(chain.name) + '</button>' +
            '<p class="small muted">If your wallet does not know this network, it will ask you to add it first.</p>';
        }
        html += '<button class="btn link" type="button" id="forget">Stop using this wallet in this page</button>';
      }
      if (cfg.mode === 'mock') html += '<a class="btn block" href="#/home">Use the demo owner</a>';
      if (s.error) html += '<p class="err" role="alert">' + UI.esc(s.error) + '</p>';
      box.innerHTML = html;
      var c = box.querySelector('#connect'); if (c) c.onclick = function () { W.connect(); };
      var sw = box.querySelector('#switch'); if (sw) sw.onclick = function () { W.switchChain(); };
      var f = box.querySelector('#forget'); if (f) f.onclick = function () { W.forget(); };
    }
    var unsub = W.subscribe(paint);
    paint();
    return unsub;
  }

  root.App.register('connect', { title: 'Connect wallet', render: render });
})(window);
