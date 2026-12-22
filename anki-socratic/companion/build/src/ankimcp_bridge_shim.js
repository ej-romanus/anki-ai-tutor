/* AnkiMCP through the Socratic Bridge (built into every page as <script id="osr-ankimcp-bridge">).
   Outside Claude there is no AnkiMCP connector, so when the page is served by a Node bridge that has
   ankimcp-proxy.mjs (the Tailscale cloud VM), claudeUse("mcp") falls back to the bridge's /api/mcp/*
   routes. Anywhere else (Mac/Windows apps, iPad socrates://, Claude, no proxy) it changes nothing:
   the status check fails or the page is not http(s), and claudeUse answers as before.
   This replaces the copy that used to be hand-injected into the VM's page. */
(function (w) {
  if (!/^https?:$/i.test(location.protocol)) return;
  // The Mac and Windows apps sync with AnkiWeb and don't offer AnkiMCP (sync_adapters.js, desktopApp).
  if (w.osrWindowsSetup || (w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.socrates)) return;
  var askedAt = 0, lastAct = 0;
  ["click", "change", "keydown", "touchend"].forEach(function (t) {
    w.addEventListener(t, function () { lastAct = Date.now(); }, true);
  });
  function userAsked() { return Date.now() - lastAct < 5000; }
  // The hardened bridge wants this device's pairing token (see bridge_auth.js); older bridges ignore it.
  function headers(json) {
    var h = {};
    if (json) h["Content-Type"] = "application/json";
    try { var t = w.localStorage.getItem("osr.bridgeToken:" + location.origin); if (t) h["X-OSR-Token"] = t; } catch (e) {}
    return h;
  }
  function bridgeMcp() {
    return {
      callTool: function (server, tool, args) {
        return fetch("/api/mcp/call", { method: "POST", headers: headers(true), body: JSON.stringify({ server: server, tool: tool, args: args || {} }) })
          .then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
              if (!r.ok) {
                if (j && j.needsLogin && userAsked() && Date.now() - askedAt > 8000) { askedAt = Date.now(); offerLogin(j.error); }
                throw new Error((j && j.error) || ("AnkiMCP via bridge failed (HTTP " + r.status + ")"));
              }
              return j.result;
            });
          });
      }
    };
  }
  // New bridges hand out the sign-in address to a paired device; older ones redirect from /start.
  function connect() {
    return fetch("/api/mcp/oauth/begin", { method: "POST", headers: headers(true), body: "{}" })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (j) { location.href = (j && j.url) || "/api/mcp/oauth/start"; });
  }
  function offerLogin(msg) {
    try {
      if (w.confirm((msg ? msg + "\n\n" : "") + "Connect AnkiMCP now? You'll sign in with your ankimcp.ai account, then come back here.")) connect();
    } catch (e) {}
  }
  function wrap(orig) {
    return function (mode) {
      var inner = (typeof orig === "function") ? orig.apply(this, arguments) : Promise.resolve(null);
      return Promise.resolve(inner).then(function (v) {
        if (v || mode !== "mcp") return v;
        return fetch("/api/mcp/status", { cache: "no-store", headers: headers(false) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (s) {
            if (!s || typeof s.connected !== "boolean") return null;
            if (s.connected) return bridgeMcp();
            if (userAsked() && Date.now() - askedAt > 8000) { askedAt = Date.now(); offerLogin("AnkiMCP isn't connected on this bridge yet."); }
            return null;
          }, function () { return null; });
      });
    };
  }
  var cur = wrap(w.claudeUse);
  try {
    Object.defineProperty(w, "claudeUse", {
      configurable: true, enumerable: true,
      get: function () { return cur; },
      set: function (f) { cur = wrap(f); }
    });
  } catch (e) {}
  w.OSRAnkiMcpBridge = {
    connect: connect,
    disconnect: function () { return fetch("/api/mcp/oauth/logout", { method: "POST", headers: headers(true), body: "{}" }); }
  };
})(window);
