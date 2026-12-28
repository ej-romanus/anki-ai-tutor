/* Socratic Review — voice answers.
   Speak an answer to the tutor and hear its reply. Listening uses, in order:
   the Claude app's dictation (window.claude, when the app runs there), the
   fast speech to text on this device (js/speech.js), then the browser's own
   speech recognition (Safari, Chrome, Edge). Where none works, the mic button
   points to the keyboard's own dictation key, which works everywhere. Replies
   are read by the natural voice when one is installed (js/natural_voice.js),
   else with the device's voices (speechSynthesis).
   Speak mode is the same two put together as a conversation: the tutor asks out
   loud, listens, takes the answer when the student stops, and goes on.
   Shared by both tutors (tabs-review.js and the continuous tutor) through
   OSR.voice.attach(). Loads with the screens that use it (js/pages.js). */
(function (G) {
  "use strict";
  var app = G.OSR; if (!app || app.voice) return;
  var SR = G.SpeechRecognition || G.webkitSpeechRecognition || null;
  var synth = G.speechSynthesis || null;
  /** @type {any} */ var V = {}; app.voice = V;
  var st = { rec: /** @type {any} */ (null), fast: /** @type {{stop: () => void, cancel: () => void}|null} */ (null), sink: /** @type {any} */ (null), srBlocked: false, ending: false, open: "", slow: false, unlocked: false, sayToken: 0, speaking: false, q: /** @type {{text: string, done: ((ok: any) => void)|null}[]} */ ([]), made: /** @type {{stop: () => void}|null} */ (null) };

  function settings() { try { return app.settings() || {}; } catch (e) { return {}; } }
  function lang() { var s = settings(); return s.voiceLang || s.readLang || (G.navigator && G.navigator.language) || "en-GB"; }
  V.lang = lang;
  // How long a silence ends the answer. The browser's recognition reports words
  // late, so it needs longer than one that hears the silence itself.
  V.pause = function () { var v = +settings().voicePause; return v >= 1 && v <= 6 ? v : V.fast && V.fast.state() === "ready" ? 1.8 : 2.8; };

  // ------------------------------------------------------------ what works here
  /** The browser's or the Claude app's own recognition. */
  V.hears = function () { return !!app.dict || (!!SR && !st.srBlocked); };
  V.canListen = function () { return V.hears() || !!V.fast && V.fast.state() !== "none"; };
  V.canSpeak = function () { return !!(synth && G.SpeechSynthesisUtterance) || natural(); };
  /** Whether the installed natural voice speaks (js/natural_voice.js). */
  function natural() { return !!V.natural && V.natural.ready(); }
  V.on = function () { return !!settings().voiceMode || V.talking; };
  V.talking = false;  // speak mode is on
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
  V.say = function (/** @type {string} */ text, /** @type {boolean|undefined} */ queue) {
    var t = plain(text);
    if (!queue) V.hush();
    if (!t || !V.canSpeak()) return Promise.resolve(false);
    return new Promise(function (res) {
      var parts = natural() ? [t] : sentences(t);
      parts.forEach(function (p, i) { st.q.push({ text: p, done: i === parts.length - 1 ? res : null }); });
      if (!st.speaking) run(st.sayToken);
    });
  };
  function run(token) {
    var item = /** @type {{text: string, done: ((ok: any) => void)|null}} */ (st.q.shift());
    if (!item || token !== st.sayToken) { if (st.speaking) { st.speaking = false; fire(); } return; }
    if (!st.speaking) { st.speaking = true; fire(); }
    var pace = Math.max(0.5, Math.min(2, +settings().tutorRate || 1));
    if (natural()) {
      var made = st.made = V.natural.say(item.text, pace);
      made.done.then(function (/** @type {boolean} */ ok) {
        if (token !== st.sayToken) return;
        st.made = null; if (item.done) item.done(ok); run(token);
      }, function () {  // it couldn't start: the device's own voice says it
        if (token !== st.sayToken) return;
        st.made = null; device(token, item, pace);
      });
      return;
    }
    device(token, item, pace);
  }
  /** @param {number} token @param {{text: string, done: ((ok: any) => void)|null}} item @param {number} pace */
  function device(token, item, pace) {
    if (!synth || !G.SpeechSynthesisUtterance) { if (item.done) item.done(false); run(token); return; }
    var voice = pickVoice(), u = new G.SpeechSynthesisUtterance(item.text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = lang();
    u.rate = pace;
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
    if (st.made) { st.made.stop(); st.made = null; }
    if (synth) try { synth.cancel(); } catch (e) {}
  };
  // iOS speaks only after a tap has spoken once: call this from a tap.
  V.unlock = function () {
    if (V.fast) V.fast.unlock();
    if (V.natural) V.natural.unlock();
    if (st.unlocked || !synth || !G.SpeechSynthesisUtterance) return;
    st.unlocked = true;
    try { var u = new G.SpeechSynthesisUtterance(" "); u.volume = 0; synth.speak(u); } catch (e) {}
  };

  // ------------------------------------------------------------ listening
  // sink(kind, value): "partial"/"final" with text, "state" with
  // "listening"/"idle", "error" with a message for the student.
  // auto: started without a tap (hands-free), so a refusal is quiet: the
  // browser may want a tap first, which says nothing about later taps.
  V.listen = function (/** @type {(kind: string, value: string) => void} */ sink, /** @type {boolean|undefined} */ auto) {
    V.stop(true); V.hush();
    st.sink = sink;
    st.ending = false; st.open = "";
    var last = "", /** @type {any} */ stuck = 0;
    // Words that stop coming end the answer, even when the engine takes the noise in
    // the room for talking. An installed model sees to that itself: its words can be slow.
    /** @param {string} kind @param {string} v */
    function tell(kind, v) {
      if (kind === "partial" || kind === "final") {
        st.open = kind === "partial" ? v : "";
        var now = v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        if (now && now !== last && !st.slow) {
          last = now; clearTimeout(stuck);
          stuck = setTimeout(function () { if (st.sink === sink && !st.ending) V.stop(); }, (V.pause() + 2) * 1000);
        }
      } else if (kind === "state" && v !== "listening") clearTimeout(stuck);
      sink(kind, v);
    }
    st.slow = false;
    if (app.dict) {
      app.dictSink = function (/** @type {string} */ kind, v) {
        if (st.sink !== sink) return;
        if (kind === "state" && v !== "listening") { st.sink = null; app.dictSink = null; }
        tell(kind, v);
      };
      tell("state", "listening");
      app.dict.start().catch(function (e) {
        if (st.sink !== sink) return;
        st.sink = null; app.dictSink = null;
        if (e && e.code === "not_granted") app.hasDictation = false;
        tell("state", "idle"); tell("error", "The microphone isn't allowed here.");
      });
      return;
    }
    var fast = V.fast && V.fast.pick(!!SR && !st.srBlocked);
    if (fast) {
      st.slow = fast.name === "own";
      tell("state", "listening");
      st.fast = fast.start(function (/** @type {string} */ kind, /** @type {string} */ v) {
        if (st.sink !== sink) return;
        if (kind === "state") { st.sink = null; st.fast = null; }
        tell(kind, v);
      }, V.pause(), !!auto);
      return;
    }
    if (!SR || st.srBlocked) { st.sink = null; tell("error", keyboardHint()); return; }
    var r = new SR(), heard = "", /** @type {any} */ quiet = null, gotAny = false;
    st.rec = r;
    r.lang = lang(); r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
    // Stop after a pause, as a person would take it: the answer is finished.
    function pause() { clearTimeout(quiet); quiet = setTimeout(function () { if (st.rec === r) try { r.stop(); } catch (e) {} }, V.pause() * 1000); }
    r.onstart = function () { if (st.sink === sink) tell("state", "listening"); pause(); };
    r.onresult = function (e) {
      if (st.sink !== sink) return;
      var interim = "";
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var x = e.results[i], t = x[0] ? x[0].transcript : "";
        if (x.isFinal) { heard += t; tell("final", t.trim()); } else interim += t;
      }
      gotAny = true;
      if (interim) tell("partial", interim.trim());
      pause();
    };
    r.onerror = function (e) {
      var code = e && e.error;
      if (auto && !gotAny) return;
      if (code === "service-not-allowed" || code === "not-allowed" && !gotAny && isStandaloneIOS()) { st.srBlocked = true; tell("error", keyboardHint()); }
      else if (code === "not-allowed") tell("error", "The microphone isn't allowed for this page. Allow it in the browser's settings, or use the keyboard's microphone key.");
      else if (code === "audio-capture") tell("error", "No microphone was found.");
      else if (code === "network") tell("error", "Speech recognition needs a connection here. Use the keyboard's microphone key instead.");
      else if (code === "language-not-supported") tell("error", "Speech recognition doesn't support " + r.lang + ". Change the voice language in Settings.");
      // no-speech and aborted: just stop
    };
    r.onend = function () {
      clearTimeout(quiet);
      if (st.rec === r) st.rec = null;
      if (st.sink === sink) { st.sink = null; tell("state", "idle"); }
    };
    try { r.start(); } catch (e) { st.rec = null; st.sink = null; tell("state", "idle"); tell("error", keyboardHint()); }
    void heard;
  };
  // quiet: don't tell the sink (a new listen replaces it). Otherwise the last words
  // are still written down; if that takes too long, or it is stopped again, the words
  // so far are the answer.
  V.stop = function (/** @type {boolean|undefined} */ quiet) {
    var sink = st.sink;
    if (!quiet && sink) {
      if (st.ending) { give(); return; }
      st.ending = true;
      setTimeout(function () { if (st.sink === sink && st.ending) give(); }, st.slow ? 12000 : 2500);
    }
    if (quiet) st.sink = null;
    if (app.dict && app.dictSink) try { app.dict.stop().catch(function () {}); } catch (e) {}
    if (st.fast) { if (quiet) { st.fast.cancel(); st.fast = null; } else st.fast.stop(); }
    if (st.rec) try { st.rec.stop(); } catch (e) {}
    if (quiet && sink) sink("state", "cancel"); else fire();
  };
  /** Ends the answer now, with the words it has. */
  function give() {
    var sink = st.sink, open = st.open; if (!sink) return;
    st.sink = null; st.ending = false; st.open = ""; app.dictSink = null;
    if (st.fast) { st.fast.cancel(); st.fast = null; }
    if (st.rec) { var r = st.rec; st.rec = null; try { r.abort(); } catch (e) {} }
    if (open) sink("final", open);
    sink("state", "idle");
  }
  function isStandaloneIOS() {
    var n = G.navigator; if (!n) return false;
    return (n.standalone === true || (G.matchMedia && G.matchMedia("(display-mode: standalone)").matches)) && /iP(hone|ad|od)|Macintosh/.test(n.userAgent || "") && "ontouchend" in G.document;
  }
  function keyboardHint() {
    if (V.fast && V.fast.can()) return "This browser can’t listen by itself. Install a speech model in Settings, under Voice, or use your keyboard’s dictation key.";
    var touch = G.matchMedia && G.matchMedia("(pointer: coarse)").matches;
    return touch ? "Speech recognition isn't available in this app. Tap the answer box, then the microphone key on the keyboard." : "Speech recognition isn't available in this browser. Use your computer's dictation (on a Mac, press the Globe or Fn key twice).";
  }

  // ------------------------------------------------------------ one tutor's controls
  // ui: { root, ta, mic, speaker, send(), resize(), open() -> bool, toast(msg), talk? }
  // talk: speak mode's panel and what it needs from the tutor (talkMode below).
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
  // Speak mode, for one tutor. ui.talk:
  //   { panel, go, form, busy() -> bool, last() -> the tutor's last words or "",
  //     failed() -> bool, retry(), hint(), finish() -> bool: moves on from a judged card }
  // Nobody has to press anything: a silence sends the answer. Tapping the circle
  // cuts the tutor short, sends at once, or carries on after a pause.
  /** @param {any} ui @param {() => void} start @param {() => boolean} hearing */
  function talkMode(ui, start, hearing) {
    var t = ui.talk, held = "", words = "", empty = 0, began = 0, /** @type {any} */ lock = null, doc = ui.ta.ownerDocument;
    t.panel.innerHTML = '<p class="osr-talk-words"></p><div class="osr-talk-row"><button type="button" class="osr-link" data-k="hint">I don\'t know</button>' +
      '<button type="button" class="osr-talk-orb" data-k="orb"></button><button type="button" class="osr-link" data-k="end">Type instead</button></div><p class="osr-talk-state" role="status"></p>';
    /** @param {string} k */
    function q(k) { return t.panel.querySelector(k); }
    var orb = q("[data-k=orb]"), shown = "";
    function mode() { return held ? "held" : hearing() ? "listening" : st.speaking ? "speaking" : "thinking"; }
    /** @type {Record<string, string[]>} */ var SAY = {
      held: ["play", "Paused", "Carry on"], listening: ["mic", "Listening", "Send now"],
      speaking: ["volume-2", "Speaking", "Answer now"], thinking: ["ellipsis", "Thinking", "Thinking"] };
    function paint() {
      if (!V.talking) return;
      var m = mode(), s = SAY[m];
      if (m !== shown) {
        shown = m; t.panel.dataset.mode = m;
        orb.innerHTML = G.OSRIcon(s[0], m === "speaking" ? { parts: ["", "w1", "w2"] } : {});
        orb.setAttribute("aria-label", s[2]); orb.title = s[2];
        orb.disabled = m === "thinking"; q("[data-k=hint]").disabled = m === "thinking";
        q(".osr-talk-state").textContent = s[1];
      }
      q(".osr-talk-words").textContent = m === "held" ? held : m === "listening" ? words : "";
    }
    function listen() {
      held = ""; words = ""; began = Date.now(); start(); paint();
    }
    /** @param {string} why */
    function hold(why) { if (!V.talking) return; held = why; V.hush(); V.stop(true); paint(); }
    /** Says the tutor's last words, then listens. */
    function ask() {
      held = ""; empty = 0;
      var last = t.last();
      if (!last) { paint(); return; }
      V.say(last).then(function (/** @type {boolean} */ ok) { if (V.talking && !held && !t.busy() && (ok || !V.canSpeak())) listen(); });
      paint();
    }
    function begin() {
      if (V.talking) return;
      V.unlock(); V.stop(true); if (V.natural) V.natural.warm(); V.talking = true; held = ""; words = ""; empty = 0; shown = "";
      t.form.hidden = true; t.panel.hidden = false;
      try { G.navigator.wakeLock.request("screen").then(function (l) { if (V.talking) lock = l; else l.release(); }, function () {}); } catch (e) {}
      fire(); orb.focus({ preventScroll: true });
      if (!V.canListen()) hold("This device can’t listen here. Type your answer instead.");
      else if (t.failed()) t.retry();
      else if (!t.busy() && !t.finish()) ask();
    }
    function end() {
      if (!V.talking) return;
      V.hush(); V.stop(true); V.talking = false; held = "";
      if (lock) { lock.release().catch(function () {}); lock = null; }
      t.panel.hidden = true; t.form.hidden = false; fire();
    }
    t.go.onclick = begin;
    q("[data-k=end]").onclick = function () { end(); try { ui.ta.focus({ preventScroll: true }); } catch (e) {} };
    q("[data-k=hint]").onclick = function () { V.hush(); V.stop(true); held = ""; ui.ta.value = ""; t.hint(); paint(); };
    orb.onclick = function () {
      V.unlock();
      var m = mode();
      if (m === "held") { empty = 0; held = ""; if (t.failed()) t.retry(); else listen(); }
      else if (m === "listening") { if (words) V.stop(); else hold("Take your time. Tap when you’re ready."); }
      else if (m === "speaking") { V.hush(); if (!t.busy()) listen(); }
      paint();
    };
    // Out of sight, the microphone goes off. Not in the Mac app, where it only means that
    // another window is on top, and the student may be reading it.
    doc.addEventListener("visibilitychange", function () { if (doc.hidden && !(V.fast && V.fast.desk()) && V.talking && t.panel.isConnected) hold("Paused. Tap to carry on."); });
    return {
      paint: paint, listen: listen, hold: hold, end: end,
      heard: function (/** @type {string} */ kind, /** @type {string} */ v, /** @type {string} */ said) {
        if (kind === "partial") words = said + v; else if (kind === "final") words = said.trim();
        else if (kind === "error") { hold(v); return; }
        else if (kind === "state" && v === "idle" && !held) {
          var text = said.trim(), order = text.toLowerCase().replace(/[^a-z ]/g, "");
          if (/^(?:stop|pause|wait|stop listening)$/.test(order)) { ui.ta.value = ""; hold("Paused. Tap to carry on."); }
          else if (/^(?:(?:can|could) you |please )?(?:repeat that|repeat the question|say that again|say it again)(?: please)?$/.test(order)) { ui.ta.value = ""; ask(); }
          else if (text) { empty = 0; words = ""; ui.send(); }
          // A quiet minute is thinking time; after that the microphone goes off. An
          // instant end with nothing heard means this browser wants a tap first.
          else if (Date.now() - began < 1000) hold("Tap to answer.");
          else if (++empty >= 6) hold("Take your time. Tap when you’re ready.");
          else listen();
        }
        paint();
      }
    };
  }
  V.attach = function (/** @type {any} */ ui) {
    var ta = ui.ta, spoken = false, base = "", said = "", shown = "", lastWords = false;
    function paint() {
      if (ui.mic) { var live = st.sink === sink && !st.ending; ui.mic.classList.toggle("rec", live); ui.mic.setAttribute("aria-pressed", live ? "true" : "false"); ui.mic.title = live ? "Stop listening" : "Speak your answer"; }
      if (talk) talk.paint();
      if (ui.speaker) {
        var on = V.on();
        ui.speaker.classList.toggle("on", on); ui.speaker.classList.toggle("talking", on && st.speaking);
        ui.speaker.setAttribute("aria-pressed", on ? "true" : "false");
        ui.speaker.title = on ? (st.speaking ? "Stop reading aloud" : "Voice on: the tutor reads its replies aloud") : "Voice off: turn on to hear the tutor";
      }
    }
    function sink(/** @type {string} */ kind, /** @type {string} */ v) {
      if (!ta.isConnected) { V.stop(true); return; }
      // sent or cleared while listening: the rest belongs to no answer
      if (shown && !ta.value && kind !== "state") { V.stop(true); return; }
      if (kind === "partial") { ta.value = shown = base + said + v; spoken = true; }
      else if (kind === "final") { said += v + " "; ta.value = shown = base + said; spoken = true; }
      else if (kind === "notice") { if (ui.toast) ui.toast(v); }
      if (talk && V.talking) { talk.heard(kind, v, said); if (ui.resize) ui.resize(); return; }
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
      base = ta.value ? ta.value.replace(/\s*$/, " ") : ""; said = ""; shown = "";
      V.listen(sink, !!auto); paint();
    }
    var talk = ui.talk ? talkMode(ui, function () { start(true); }, function () { return st.sink === sink && !st.ending; }) : null;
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
    if (V.fast) V.fast.warm();
    if (V.natural && V.on()) V.natural.warm();
    return {
      spoken: function () { var s = spoken; spoken = false; return s; },
      reply: function (/** @type {string} */ text, finished) {
        if (!V.on() || !ui.open()) return;
        lastWords = !!finished;
        V.say(text, true).then(function (ok) {
          if (finished) lastWords = false;
          // hands-free: listen for the next answer once the tutor has spoken
          if (V.talking && talk) { if (!finished && (ok || !V.canSpeak())) talk.listen(); }
          else if (ok && !finished && V.on() && ui.open() && settings().voiceHandsFree !== false && V.canListen() && ta.isConnected && st.sink == null) start(true);
        });
      },
      // A new card: stop listening, and stop reading unless it's the last
      // card's closing words (they finish, then the next card's are read).
      next: function () { if (st.sink === sink) V.stop(true); if (!lastWords) V.hush(); },
      // The tutor closed: silence.
      quiet: function () { if (talk) talk.end(); lastWords = false; V.hush(); if (st.sink === sink) V.stop(true); },
      // The tutor's answer didn't come.
      failed: function () { if (talk) talk.hold("The tutor couldn’t answer. Tap to try again."); },
      paint: paint
    };
  };
})(window);
