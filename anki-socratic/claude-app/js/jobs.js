// Read-only tasks. The worker runs the same parser and renderer as the UI.
// If workers are unavailable (e.g. a sandboxed viewer), keep the local path.
(function (G) {
  "use strict";
  var K = G.OSRCore, thread, disabled, seq = 0, pending = new Map(), owner, gen, crashes = 0;
  function runner() {
    var data, C, cancelled = new Set();
    self.onmessage = function (ev) {
      var x = ev.data, out;
      try {
        if (x.kind === "cancel") { cancelled.add(x.id); return; }
        if (x.kind === "fit") {
          self.OSRCore.fsrsOptimize(x.value.seqs, x.value.weights,
            function (progress) { self.postMessage({ id: x.id, progress: progress }); },
            function () { return cancelled.has(x.id); }
          ).then(function (value) { self.postMessage({ id: x.id, out: value }); },
            function (e) { self.postMessage({ id: x.id, error: e.message }); }
          ).finally(function () { cancelled.delete(x.id); });
          return;
        }
        if (x.kind === "begin") { data = x.value; C = null; return; }
        if (x.kind === "part") { data[x.name].push.apply(data[x.name], x.value); return; }
        if (x.kind === "rows") {
          if (!C) C = new self.OSRCore.Col(data);
          out = C.browseRows.apply(C, x.value);
        } else if (x.kind === "json") out = JSON.stringify(x.value);
        else if (x.kind === "parse") out = JSON.parse(x.value);
        else if (x.kind === "summary") out = self.OSRCore.summary(x.value);
        else if (x.kind === "sync") out = new self.OSRSync({ col: new self.OSRCore.Col(x.value) }).changes();
        self.postMessage({ id: x.id, out: out });
      } catch (e) { self.postMessage({ id: x.id, error: String(e.message || e) }); }
    };
  }
  // stop(true): workers can't run here at all. stop(): this worker failed; a fresh one starts
  // on the next task (one error used to turn the worker off for the rest of the session),
  // until it has failed 3 times.
  function stop(forGood) {
    if (forGood === true || ++crashes >= 3) disabled = true;
    owner = null;
    if (thread) thread.terminate();
    thread = null; pending.forEach(function (p) { p.reject(Error("Worker unavailable")); }); pending.clear();
  }
  function start() {
    if (!thread && !disabled && G.Worker) {
      var url;
      try {
        var code = [K.install, K.installTools, K.installSync, runner].filter(Boolean)
          .map(function (fn) { return "(" + fn.toString() + ")(self);"; }).join("\n");
        url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        thread = new Worker(url); thread.onerror = function () { stop(); };
        thread.onmessage = function (ev) {
          var x = ev.data, p = pending.get(x.id); if (!p) return;
          if ("progress" in x) {
            if (p.progress) p.progress(x.progress);
            if (p.cancel && p.cancel()) thread.postMessage({ kind: "cancel", id: x.id });
            return;
          }
          pending.delete(x.id);
          if (x.error) p.reject(Error(x.error)); else p.resolve(x.out);
        };
      } catch (_) { stop(true); }
      finally { if (url) URL.revokeObjectURL(url); }
    }
    return thread;
  }
  function task(kind, value, fallback, progress, cancel) {
    return new Promise(function (resolve, reject) {
      if (!start()) return reject(Error("Local"));
      var id = ++seq;
      thread.postMessage({ id: id, kind: kind, value: value });
      pending.set(id, { resolve: resolve, reject: reject, progress: progress, cancel: cancel });
    }).catch(fallback);
  }
  // Only replace the host entry point. The worker installs the pure optimizer.
  var fit = K.fsrsOptimize;
  if (fit) K.fsrsOptimize = function (seqs, weights, progress, cancel) {
    return task("fit", { seqs: seqs, weights: weights }, function (err) {
      if (err.message === "cancelled" || (cancel && cancel())) throw Error("cancelled");
      return fit(seqs, weights, progress, cancel);
    }, progress, cancel).then(function (value) {
      if (cancel && cancel()) throw Error("cancelled");
      return value;
    });
  };
  var ticket = 0;
  async function rows(C, args) {
    var id = ++ticket, v = C.gen;
    function local() { return C.browseRows.apply(C, args); }
    if (!start()) return local();
    if (owner !== C || gen !== v) {
      owner = null;
      var d = Object.assign({}, C.d), lists = ["cards", "notes", "revlog"];
      lists.forEach(function (k) { d[k] = []; });
      d.sources = []; d.tutorLog = []; d.exams = null;
      try {
        thread.postMessage({ kind: "begin", value: d });
        var since = performance.now();
        for (var k of lists) {
          for (var i = 0; i < C.d[k].length; i += 800) {
            if (performance.now() - since > 5) {
              await new Promise(function (r) { setTimeout(r, 0); });
              if (id !== ticket) return [];
              if (v !== C.gen) return rows(C, args);
              since = performance.now();
            }
            thread.postMessage({ kind: "part", name: k, value: C.d[k].slice(i, i + 800) });
          }
        }
        owner = C; gen = v;
      } catch (_) { return local(); }
    }
    var result = await task("rows", args, local);
    return id === ticket && v !== C.gen ? rows(C, args) : result;
  }
  G.OSRJobs = { rows: rows, task: task, active: function () { return !!thread; } };
})(window);
