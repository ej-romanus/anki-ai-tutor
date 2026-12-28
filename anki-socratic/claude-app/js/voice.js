/* Socratic Review — voice answers.
   Speak an answer to the tutor and hear its reply. Listening uses, in order:
   the Claude app's dictation (window.claude, when the app runs there), then
   the browser's own speech recognition (Safari, Chrome, Edge). Where neither
   works (Home Screen apps on iOS block it, and native web views lack it), the
   mic button points to the keyboard's own dictation key, which works
   everywhere. Replies are read with the device's voices (speechSynthesis).
   Shared by both tutors (tabs-review.js and the continuous tutor) through
   OSR.voice.attach(). Runs in the host page. */
(function (G) {
  "use strict";
  var app = G.OSR; if (!app) return;
  var SR = G.SpeechRecognition || G.webkitSpeechRecognition || null;
  var synth = G.speechSynthesis || null;
  var V = {}; app.voice = V;
  var st = { rec: null, sink: null, srBlocked: false, unlocked: false, sayToken: 0, speaking: false, q: /** @type {{text: string, done: ((ok: any) => void)|null}[]} */ ([]) };

  function settings() { try { return app.settings() || {}; } catch (e) { return {}; } }
  function lang() { var s = settings(); return s.voiceLang || s.readLang || (G.navigator && G.navigator.language) || "en-GB"; }

  // ------------------------------------------------------------ what works here
  V.canListen = function () { return !!app.dict || (!!SR && !st.srBlocked); };
  V.canSpeak = function () { return !!(synth && G.SpeechSynthesisUtterance); };
  V.on = function () { return !!settings().voiceMode; };
  V.listening = function () { return !!st.sink; };
  V.speaking = function () { return st.speaking; };

  // ------------------------------------------------------------ speaking
  // Markdown and markup out, so the voice doesn't read asterisks aloud.
  function plain(/** @type {string} */ text) {
    return String(text || "").replace(/<[^>]+>/g, " ").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(^|[^*\w])\*([^*\n]+)\*/g, "$1$2")
      .replace(/`([^`]+)`/g, "$1").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, " ").trim();
  }
  V.plain = plain;
  // The device's best voice for the language: the one chosen in Settings,
  // else an enhanced or premium voice, else any that matches.
  V.voices = function () {
    var all = (synth && synth.getVoices()) || [], l = lang().toLowerCase().slice(0, 2);
    return all.filter(function (v) { return v.lang.toLowerCase().slice(0, 2) === l; });
  };
  function pickVoice() {
    var want = settings().tutorVoice, all = (synth && synth.getVoices()) || [];
    if (want) { var w = all.filter(function (v) { return v.voiceURI === want; })[0]; if (w) return w; }
    var l = lang().toLowerCase().replace("_", "-"), same = all.filter(function (v) { return v.lang.toLowerCase().replace("_", "-") === l; });
    var near = same.length ? same : V.voices();
    var good = /premium|enhanced|neural|natural|siri|google uk|google us/i;
    return near.filter(function (v) { return good.test(v.name); })[0] || near.filter(function (v) { return v.localService; })[0] || near[0] || null;
  }
  // A sentence at a time: Chrome stops long utterances after about 15
  // seconds, and stopping between sentences is quicker.
  function sentences(/** @type {string} */ t) { return (t.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [t]).map(function (x) { return x.trim(); }).filter(Boolean); }
  // queue: after whatever is being read now (the tutor's last words on one
  // card, then its first on the next), rather than in its place.
  V.say = function (/** @type {string} */ text, /** @type {boolean} */ queue) {
    var t = plain(text);
    if (!queue) V.hush();
    if (!t || !V.canSpeak()) return Promise.resolve(false);
    return new Promise(function (res) {
      var parts = sentences(t);
      parts.forEach(function (p, i) { st.q.push({ text: p, done: i === parts.length - 1 ? res : null }); });
      if (!st.speaking) run(st.sayToken);
    });
  };
  function run(token) {
    var item = st.q.shift();
    if (!item || token !== st.sayToken) { if (st.speaking) { st.speaking = false; fire(); } return; }
    if (!st.speaking) { st.speaking = true; fire(); }
    var voice = pickVoice(), u = new G.SpeechSynthesisUtterance(item.text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = lang();
    u.rate = Math.max(0.5, Math.min(2, +settings().tutorRate || 1));
    var done = false, guard = setTimeout(end, 4000 + item.text.length * 140 / u.rate); // iOS sometimes drops onend
    function end() {
      if (done) return; done = true; clearTimeout(guard);
      if (token !== st.sayToken) return;
      if (item.done) item.done(true);
      run(token);
    }
    u.onend = u.onerror = end;
    try { synth.speak(u); } catch (e) { end(); }
  }
  V.hush = function () {
    st.sayToken++;
    var q = st.q; st.q = [];
    q.forEach(function (x) { if (x.done) x.done(false); });
    if (st.speaking) { st.speaking = false; fire(); }
    if (synth) try { synth.cancel(); } catch (e) {}
  };
  // iOS speaks only after a tap has spoken once: call this from a tap.
  V.unlock = function () {
    if (st.unlocked || !V.canSpeak()) return;
    st.unlocked = true;
    try { var u = new G.SpeechSynthesisUtterance(" "); u.volume = 0; synth.speak(u); } catch (e) {}
  };

  // ------------------------------------------------------------ listening
  // sink(kind, value): "partial"/"final" with text, "state" with
  // "listening"/"idle", "error" with a message for the student.
  // auto: started without a tap (hands-free), so a refusal is quiet: the
  // browser may want a tap first, which says nothing about later taps.
  V.listen = function (sink, /** @type {boolean} */ auto) {
    V.stop(true); V.hush();
    st.sink = sink;
    if (app.dict) {
      app.dictSink = function (/** @type {string} */ kind, v) {
        if (st.sink !== sink) return;
        if (kind === "state" && v !== "listening") { st.sink = null; app.dictSink = null; }
        sink(kind, v);
      };
      sink("state", "listening");
      app.dict.start().catch(function (e) {
        if (st.sink !== sink) return;
        st.sink = null; app.dictSink = null;
        if (e && e.code === "not_granted") app.hasDictation = false;
        sink("state", "idle"); sink("error", "The microphone isn't allowed here.");
      });
      return;
    }
    if (!SR || st.srBlocked) { st.sink = null; sink("error", keyboardHint()); return; }
    var r = new SR(), heard = "", /** @type {any} */ quiet = null, gotAny = false;
    st.rec = r;
    r.lang = lang(); r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
    // Stop after a pause, as a person would take it: the answer is finished.
    function pause() { clearTimeout(quiet); quiet = setTimeout(function () { if (st.rec === r) try { r.stop(); } catch (e) {} }, (+settings().voicePause >= 1 && +settings().voicePause <= 6 ? +settings().voicePause : 2.8) * 1000); }
    r.onstart = function () { if (st.sink === sink) sink("state", "listening"); pause(); };
    r.onresult = function (e) {
      if (st.sink !== sink) return;
      var interim = "";
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var x = e.results[i], t = x[0] ? x[0].transcript : "";
        if (x.isFinal) { heard += t; sink("final", t.trim()); } else interim += t;
      }
      gotAny = true;
      if (interim) sink("partial", interim.trim());
      pause();
    };
    r.onerror = function (e) {
      var code = e && e.error;
      if (auto && !gotAny) return;
      if (code === "service-not-allowed" || code === "not-allowed" && !gotAny && isStandaloneIOS()) { st.srBlocked = true; sink("error", keyboardHint()); }
      else if (code === "not-allowed") sink("error", "The microphone isn't allowed for this page. Allow it in the browser's settings, or use the keyboard's microphone key.");
      else if (code === "audio-capture") sink("error", "No microphone was found.");
      else if (code === "network") sink("error", "Speech recognition needs a connection here. Use the keyboard's microphone key instead.");
      else if (code === "language-not-supported") sink("error", "Speech recognition doesn't support " + r.lang + ". Change the voice language in Settings.");
      // no-speech and aborted: just stop
    };
    r.onend = function () {
      clearTimeout(quiet);
      if (st.rec === r) st.rec = null;
      if (st.sink === sink) { st.sink = null; sink("state", "idle"); }
    };
    try { r.start(); } catch (e) { st.rec = null; st.sink = null; sink("state", "idle"); sink("error", keyboardHint()); }
    void heard;
  };
  // quiet: don't tell the sink (a new listen replaces it).
  V.stop = function (quiet) {
    var sink = st.sink;
    if (quiet) st.sink = null;
    if (app.dict && app.dictSink) try { app.dict.stop().catch(function () {}); } catch (e) {}
    if (st.rec) try { st.rec.stop(); } catch (e) {}
    if (quiet && sink) sink("state", "cancel");
  };
  function isStandaloneIOS() {
    var n = G.navigator; if (!n) return false;
    return (n.standalone === true || (G.matchMedia && G.matchMedia("(display-mode: standalone)").matches)) && /iP(hone|ad|od)|Macintosh/.test(n.userAgent || "") && "ontouchend" in G.document;
  }
  function keyboardHint() {
    var touch = G.matchMedia && G.matchMedia("(pointer: coarse)").matches;
    return touch ? "Speech recognition isn't available in this app. Tap the answer box, then the microphone key on the keyboard." : "Speech recognition isn't available in this browser. Use your computer's dictation (on a Mac, press the Globe or Fn key twice).";
  }

  // ------------------------------------------------------------ one tutor's controls
  // ui: { root, ta, mic, speaker, send(), resize(), open() -> bool, toast(msg) }
  // Wires the mic and speaker buttons and returns hooks for the tutor:
  // reply(text) when the tutor answers, done() when the card is finished,
  // spoken() whether the answer box holds dictated words.
  /** @type {any[]} */ var listeners = [];
  function fire() {
    listeners = listeners.filter(function (l) { return l.ta.isConnected; });
    listeners.forEach(function (l) { try { l.fn(); } catch (e) {} });
  }
  // A microphone for any answer box (Exam practice, Sandbox): dictation into
  // the text, never sent by itself. send(), when given, runs in voice mode
  // after a pause, as the tutor does. Returns the button, or null when this
  // device has no way to listen (the keyboard's own dictation key still works).
  V.micFor = function (ta, opts) {
    opts = opts || {};
    if (!ta || !V.canListen()) return null;
    var doc = ta.ownerDocument, b = doc.createElement("button");
    b.type = "button"; b.className = "osr-icon-btn osr-tt-mic osr-dictate";
    b.setAttribute("aria-label", "Speak your answer"); b.title = "Speak your answer";
    b.innerHTML = (G.OSRIcon || doc.defaultView.OSRIcon)("mic");
    V.attach({ root: ta.parentNode, ta: ta, mic: b, send: opts.send || function () {}, open: function () { return !!opts.send && ta.isConnected; },
      resize: function () { try { ta.dispatchEvent(new (doc.defaultView.Event)("input", { bubbles: true })); } catch (e) {} }, toast: opts.toast });
    return b;
  };
  V.attach = function (ui) {
    var ta = ui.ta, spoken = false, base = "", said = "", lastWords = false;
    function paint() {
      if (ui.mic) { ui.mic.classList.toggle("rec", st.sink === sink); ui.mic.setAttribute("aria-pressed", st.sink === sink ? "true" : "false"); ui.mic.title = st.sink === sink ? "Stop listening" : "Speak your answer"; }
      if (ui.speaker) {
        var on = V.on();
        ui.speaker.classList.toggle("on", on); ui.speaker.classList.toggle("talking", on && st.speaking);
        ui.speaker.setAttribute("aria-pressed", on ? "true" : "false");
        ui.speaker.title = on ? (st.speaking ? "Stop reading aloud" : "Voice on: the tutor reads its replies aloud") : "Voice off: turn on to hear the tutor";
      }
    }
    function sink(/** @type {string} */ kind, /** @type {string} */ v) {
      if (!ta.isConnected) { V.stop(true); return; }
      if (kind === "partial") { ta.value = base + said + v; spoken = true; }
      else if (kind === "final") { said += v + " "; ta.value = base + said; spoken = true; }
      else if (kind === "error") { if (ui.toast) ui.toast(v); if (st.srBlocked && ui.mic && !app.dict) ui.mic.classList.add("kbd"); try { ta.focus(); } catch (e) {} }
      else if (kind === "state") {
        paint();
        if (v === "idle") {
          // finished talking: send it, in voice mode, as a spoken turn would be
          if (V.on() && settings().voiceAutoSend !== false && said.trim() && ui.open()) { ui.send(); }
          else try { ta.focus({ preventScroll: true }); } catch (e) {}
        }
      }
      if (ui.resize) ui.resize();
    }
    function start(/** @type {boolean} */ auto) {
      if (!auto) V.unlock();
      base = ta.value ? ta.value.replace(/\s*$/, " ") : ""; said = "";
      V.listen(sink, !!auto); paint();
    }
    if (ui.mic) ui.mic.onclick = function (/** @type {Event} */ e) {
      if (e) e.preventDefault();
      if (st.sink === sink) { V.stop(); return; }
      if (!V.canListen()) { if (ui.toast) ui.toast(keyboardHint()); try { ta.focus(); } catch (x) {} return; }
      start(false);
    };
    if (ui.speaker) ui.speaker.onclick = function (/** @type {Event} */ e) {
      if (e) e.preventDefault();
      var s = settings();
      if (s.voiceMode && st.speaking) { V.hush(); return; }
      s.voiceMode = !s.voiceMode;
      try { app.col.touch(); app.save(); } catch (x) {}
      if (s.voiceMode) { V.unlock(); if (ui.toast) ui.toast(V.canListen() ? "Voice on. The tutor reads its replies aloud and listens for your answer." : "Voice on. The tutor reads its replies aloud; answer with the keyboard's microphone key."); }
      else { V.hush(); V.stop(); }
      fire();
    };
    // Typing over dictated words makes them typed.
    ta.addEventListener("input", function (/** @type {Event} */ e) { if (e.isTrusted && !ta.value.trim()) spoken = false; });
    listeners = listeners.filter(function (l) { return l.ta.isConnected; }); listeners.push({ ta: ta, fn: paint });
    paint();
    return {
      spoken: function () { var s = spoken; spoken = false; return s; },
      reply: function (/** @type {string} */ text, finished) {
        if (!V.on() || !ui.open()) return;
        lastWords = !!finished;
        V.say(text, true).then(function (ok) {
          if (finished) lastWords = false;
          // hands-free: listen for the next answer once the tutor has spoken
          if (ok && !finished && V.on() && ui.open() && settings().voiceHandsFree !== false && V.canListen() && ta.isConnected && st.sink == null) start(true);
        });
      },
      // A new card: stop listening, and stop reading unless it's the last
      // card's closing words (they finish, then the next card's are read).
      next: function () { if (st.sink === sink) V.stop(true); if (!lastWords) V.hush(); },
      // The tutor closed: silence.
      quiet: function () { lastWords = false; V.hush(); if (st.sink === sink) V.stop(true); },
      paint: paint
    };
  };
})(window);
