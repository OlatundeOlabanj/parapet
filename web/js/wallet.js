/* Wallet connection with plain EIP-1193 calls. Connecting only asks for the account address and
   the network. This file never asks the wallet to sign anything. Deposits, rule changes, approvals
   and revokes are separate wallet prompts made in js/live.js. */
(function (root) {
  'use strict';
  var cfg = root.PARAPET_CONFIG, chain = cfg.chain;
  var listeners = [];
  var lastAddress;
  var W = { state: { available: false, address: null, chainId: null, gas: null, error: null } };

  W.subscribe = function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; };
  function emit() {
    var s = W.state;
    if (root.App) { root.App.wallet = s.address ? { address: s.address, chainId: s.chainId } : null; root.App.paintWallet(); }
    listeners.slice().forEach(function (f) { try { f(s); } catch (e) { /* screen gone */ } });
    /* In live mode the data belongs to the connected account, so a new account means reading everything again. */
    if (cfg.mode === 'live' && root.Store && s.address !== lastAddress) { lastAddress = s.address; root.Store.snap = null; root.Store.load(); }
  }
  W.provider = function () { return root.ethereum || null; };
  W.onRightChain = function () { return W.state.chainId === chain.chainId; };

  function plainError(e) {
    var code = e && e.code;
    if (code === 4001) return 'You closed the wallet request. Nothing happened.';
    if (code === -32002) return 'Your wallet already has a request open. Open your wallet and answer it.';
    return (e && e.message) ? 'The wallet said: ' + e.message : 'The wallet did not answer.';
  }

  function readGas() {
    var p = W.provider(); if (!p || !W.state.address || !W.onRightChain()) { W.state.gas = null; return Promise.resolve(); }
    return p.request({ method: 'eth_getBalance', params: [W.state.address, 'latest'] }).then(function (hex) { W.state.gas = BigInt(hex); }).catch(function () { W.state.gas = null; });
  }
  function refresh(accounts, chainIdHex) {
    var s = W.state;
    s.address = accounts && accounts.length ? accounts[0] : null;
    s.chainId = chainIdHex ? parseInt(chainIdHex, 16) : s.chainId;
    return readGas().then(emit);
  }

  /* Called once at start. Uses eth_accounts, which never opens a wallet prompt. */
  W.init = function () {
    var p = W.provider(); W.state.available = !!p;
    if (!p) { emit(); return Promise.resolve(); }
    if (p.on) {
      p.on('accountsChanged', function (a) { refresh(a, null); });
      p.on('chainChanged', function (c) { refresh(W.state.address ? [W.state.address] : [], c); });
    }
    return Promise.all([p.request({ method: 'eth_accounts' }), p.request({ method: 'eth_chainId' })]).then(function (r) { return refresh(r[0], r[1]); }).catch(function () { emit(); });
  };

  W.connect = function () {
    var p = W.provider(); W.state.error = null;
    if (!p) { W.state.error = 'No wallet was found in this browser.'; emit(); return Promise.resolve(); }
    return p.request({ method: 'eth_requestAccounts' }).then(function (accounts) {
      return p.request({ method: 'eth_chainId' }).then(function (c) { return refresh(accounts, c); });
    }).catch(function (e) { W.state.error = plainError(e); emit(); });
  };

  /* Switch to chain 44005, adding it first when the wallet does not know it (error 4902). */
  W.switchChain = function () {
    var p = W.provider(); W.state.error = null; if (!p) return Promise.resolve();
    function add() {
      return p.request({ method: 'wallet_addEthereumChain', params: [{
        chainId: chain.chainIdHex, chainName: chain.name, rpcUrls: [chain.rpc],
        nativeCurrency: { name: chain.nativeSymbol, symbol: chain.nativeSymbol, decimals: 18 }, blockExplorerUrls: [chain.explorer]
      }] });
    }
    return p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainIdHex }] })
      .catch(function (e) { if (e && (e.code === 4902 || e.code === -32603)) return add(); throw e; })
      .then(function () { return p.request({ method: 'eth_chainId' }); })
      .then(function (c) { return refresh(W.state.address ? [W.state.address] : [], c); })
      .catch(function (e) { W.state.error = plainError(e); emit(); });
  };

  /* The wallet cannot be disconnected from a page. This only makes the page forget the address. */
  W.forget = function () { W.state.address = null; W.state.gas = null; W.state.error = null; emit(); };

  W.formatGas = function (wei) {
    if (wei == null) return null;
    var whole = wei / 1000000000000000000n, frac = (wei % 1000000000000000000n).toString().padStart(18, '0').slice(0, 4).replace(/0+$/, '');
    return whole.toString() + (frac ? '.' + frac : '') + ' ' + chain.nativeSymbol;
  };

  root.Wallet = W;
})(window);
