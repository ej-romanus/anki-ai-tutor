// Read-only tasks. The worker runs the same parser and renderer as the UI.
// If workers are unavailable (e.g. a sandboxed viewer), keep the local path.
(function (G) {
  "use strict";
  var K = G.OSRCore, thread, disabled, seq = 0, pending = new Map(), owner, gen;
  function runner() {
    var data, C;
    self.onmessage = function (ev) {
      var x = ev.data, out;
      try {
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
  // Safari loads a worker's script after new Worker() returns, so the blob
  // URL must live until the worker has answered (revoking it at once killed
  // the worker there, and every job ran on the page instead).
  var blobUrl;
  function release() { if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; } }
  function stop(e) {
    if (e && G.osrTrace) G.osrTrace("job worker stopped: " + (e.message || e.type || e) + (e.filename ? " (" + e.filename.slice(-40) + ":" + e.lineno + ")" : "") + " after " + seq + " jobs" + (blobUrl ? "" : ", script URL already released"));
    release();
    disabled = true; owner = null;
    if (thread) thread.terminate();
    thread = null; pending.forEach(function (p) { p.reject(Error("Worker unavailable")); }); pending.clear();
  }
  function start() {
    if (!thread && !disabled && G.Worker) {
      try {
        var code = [K.install, K.installTools, K.installSync, runner].filter(Boolean)
          .map(function (fn) { return "(" + fn.toString() + ")(self);"; }).join("\n");
        // Report a failure inside the worker in words, not as a bare error event.
        code = "self.addEventListener('error',function(e){self.postMessage({fatal:'error: '+e.message+' line '+e.lineno})});\n" +
          "try{" + code + "}catch(e){self.postMessage({fatal:'start: '+e+' '+String(e.stack||'').slice(0,300)})}";
        blobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        thread = new Worker(blobUrl); thread.onerror = stop;
        if (G.osrTrace) G.osrTrace("job worker started");
        thread.onmessage = function (ev) {
          release();
          var x = ev.data;
          if (x && x.fatal) { stop({ message: x.fatal }); return; }
          var p = pending.get(x.id); if (!p) return;
          pending.delete(x.id);
          if (x.error) p.reject(Error(x.error)); else p.resolve(x.out);
        };
      } catch (err) { stop(err); }
    }
    return thread;
  }
  function task(kind, value, fallback) {
    return new Promise(function (resolve, reject) {
      if (!start()) return reject(Error("Local"));
      var id = ++seq;
      if (G.osrTrace && seq < 5) G.osrTrace("job worker task " + kind);
      thread.postMessage({ id: id, kind: kind, value: value });
      pending.set(id, { resolve: resolve, reject: reject });
    }).catch(fallback);
  }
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
