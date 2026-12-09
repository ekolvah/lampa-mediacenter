(function () {
  'use strict';

  var SDK = {
    src: 'https://cdn.jsdelivr.net/npm/@grafana/faro-web-sdk@2.16.0/dist/bundle/faro-web-sdk.iife.js',
    integrity: 'sha384-y8vfAPTjhqhgMNl9LU48ZSrBce8RRUKTU43nTOdPdGyUQEd/jDXweJ3lFqSaK3Qn'
  };

  function notImplemented() { throw new Error('not implemented'); }
  function polyfill() { notImplemented(); }
  function isExternal() { notImplemented(); }
  function cleanPath() { notImplemented(); }
  function wrap() { notImplemented(); }
  function start() { notImplemented(); }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      SDK: SDK, polyfill: polyfill, isExternal: isExternal, cleanPath: cleanPath, wrap: wrap, start: start
    };
    return;
  }

  start({ window: window, document: document, Lampa: window.Lampa, console: console });
})();
