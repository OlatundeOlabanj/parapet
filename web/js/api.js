/* One door to the data. Screens call window.Api.backend and never know whether it is the mock
   or the live contracts and engine. Both implement the same methods (see js/mock.js).
   Mode comes from config.js. */
(function (root) {
  'use strict';
  var cfg = root.PARAPET_CONFIG;
  var backend = null, error = null;
  if (cfg.mode === 'mock') {
    backend = root.MockBackend.create({ stepDelay: cfg.mockStepDelay, latency: cfg.mockLatency });
  } else if (root.LiveBackend) {
    try { backend = root.LiveBackend.create(cfg); } catch (e) { error = e.message; }
  } else {
    error = 'Live mode is not available in this build.';
  }
  root.Api = {
    backend: backend,
    error: error,
    isMock: cfg.mode === 'mock',
    /* The account the screens act for. Mock: the demo owner. Live: the connected wallet. */
    owner: function () {
      if (cfg.mode === 'mock') return backend && backend.info.demoOwner;
      if (root.App && root.App.wallet && root.App.wallet.address) return root.App.wallet.address;
      if (cfg.viewOwner) return cfg.viewOwner;
      return backend && backend.info.demoOwner ? backend.info.demoOwner : null;
    },
    /* True when the person can send owner transactions: always on the mock, a connected wallet when live. */
    canAct: function () { return cfg.mode === 'mock' || !!(root.App && root.App.wallet && root.App.wallet.address); }
  };
})(window);
