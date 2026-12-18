/* Bento Third-Party Mini-Games: Focumon (516325516), Lofi Town (1799253175), Senchado (585575504) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  var GAME_META = {
    "516325516": { id: "516325516", title: "Focumon", subtitle: "Raise & train focus monsters as you study flashcards", thumb: "oni/assets/peace_logos/Focumon.png" },
    "1799253175": { id: "1799253175", title: "Lofi Town", subtitle: "Cozy pixel skyline + procedural ambient study mixer", thumb: "oni/assets/peace_logos/lofi_town.png" },
    "585575504": { id: "585575504", title: "Senchado", subtitle: "Mindful Japanese tea steeping ritual & tasting log", thumb: "oni/assets/peace_logos/Senchado.png" }
  };

  var FOCUMON_POOL = [
    { key: "kuma", name: "Kuma-Focus", emoji: "🐻", color: "#d97706", role: "Steady Scholar" },
    { key: "neko", name: "Mochi-Neko", emoji: "🐱", color: "#ec4899", role: "Late-Night Reader" },
    { key: "usagi", name: "Yuzu-Usagi", emoji: "🐰", color: "#10b981", role: "Speed Reviewer" },
    { key: "kame", name: "Midori-Kame", emoji: "🐢", color: "#0ea5e9", role: "Endurance Guardian" }
  ];

  var TEAS = [
    { id: "sencha", name: "Uji Sencha", jp: "煎茶", temp: 70, sec: 60, color: "#65a30d", notes: "Grassy sweetness & crisp umami." },
    { id: "gyokuro", name: "Imperial Gyokuro", jp: "玉露", temp: 55, sec: 120, color: "#15803d", notes: "Deep broth-like richness and shade-grown calm." },
    { id: "genmaicha", name: "Toasted Genmaicha", jp: "玄米茶", temp: 85, sec: 45, color: "#ca8a04", notes: "Warm popped rice aroma for relaxed recall." },
    { id: "hojicha", name: "Roasted Hojicha", jp: "ほうじ茶", temp: 95, sec: 35, color: "#92400e", notes: "Caramel-roasted, low-caffeine evening focus." },
    { id: "matcha", name: "Ceremonial Matcha", jp: "抹茶", temp: 75, sec: 40, color: "#22c55e", notes: "Vibrant jade froth for peak clarity." }
  ];

  function createLofiAudio() {
    var ctx = null;
    var nodes = {};
    var running = false;
    function ensureCtx() {
      var AC = G.AudioContext || G.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) ctx = new AC();
      if (ctx.state === "suspended") ctx.resume().catch(function () {});
      return ctx;
    }
    function startNoise(gainVal, filterFreq, type) {
      var len = ctx.sampleRate * 2;
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buf.getChannelData(0);
      var last = 0;
      for (var i = 0; i < len; i++) {
        var w = Math.random() * 2 - 1;
        if (type === "vinyl") {
          data[i] = Math.random() < 0.002 ? (Math.random() * 0.9 - 0.45) : w * 0.04;
        } else {
          last = (last + 0.04 * w) / 1.04;
          data[i] = last * 3.0;
        }
      }
      var src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      var flt = ctx.createBiquadFilter();
      flt.type = type === "vinyl" ? "highpass" : "lowpass";
      flt.frequency.value = filterFreq;
      var g = ctx.createGain();
      g.gain.value = gainVal;
      src.connect(flt); flt.connect(g); g.connect(ctx.destination);
      src.start();
      return { src: src, gain: g };
    }
    function startChords(vol) {
      var g = ctx.createGain();
      g.gain.value = vol * 0.08;
      var flt = ctx.createBiquadFilter();
      flt.type = "lowpass"; flt.frequency.value = 520;
      flt.connect(g); g.connect(ctx.destination);
      var oscs = [261.63, 329.63, 392.00, 493.88].map(function (freq) {
        var o = ctx.createOscillator();
        o.type = "triangle";
        o.frequency.value = freq;
        o.connect(flt);
        o.start();
        return o;
      });
      return {
        setVol: function (v) { g.gain.value = v * 0.08; },
        stop: function () { oscs.forEach(function (o) { try { o.stop(); } catch (e) {} }); }
      };
    }
    return {
      isRunning: function () { return running; },
      start: function (mix) {
        if (!ensureCtx()) return false;
        this.stop();
        nodes.rain = startNoise((mix.rain || 0) * 0.35, 950, "pink");
        nodes.vinyl = startNoise((mix.vinyl || 0) * 0.25, 1800, "vinyl");
        nodes.cafe = startNoise((mix.cafe || 0) * 0.22, 650, "pink");
        nodes.chords = startChords(mix.chords || 0);
        running = true;
        return true;
      },
      update: function (mix) {
        if (!running) return;
        if (nodes.rain) nodes.rain.gain.gain.value = (mix.rain || 0) * 0.35;
        if (nodes.vinyl) nodes.vinyl.gain.gain.value = (mix.vinyl || 0) * 0.25;
        if (nodes.cafe) nodes.cafe.gain.gain.value = (mix.cafe || 0) * 0.22;
        if (nodes.chords) nodes.chords.setVol(mix.chords || 0);
      },
      stop: function () {
        if (nodes.rain) try { nodes.rain.src.stop(); } catch (e) {}
        if (nodes.vinyl) try { nodes.vinyl.src.stop(); } catch (e) {}
        if (nodes.cafe) try { nodes.cafe.src.stop(); } catch (e) {}
        if (nodes.chords) nodes.chords.stop();
        nodes = {};
        running = false;
      }
    };
  }

  G.OSROnigiriUI.openBentoGame = function (opts) {
    var id = String((opts && opts.id) || "516325516");
    var meta = GAME_META[id] || GAME_META["516325516"];
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O || !A) return;

    var timerIv = null;
    var rafId = null;
    var lofi = id === "1799253175" ? createLofiAudio() : null;

    var m = O.showModal({
      title: meta.title,
      subtitle: meta.subtitle,
      wide: true,
      onClose: function () {
        if (timerIv) clearInterval(timerIv);
        if (rafId) cancelAnimationFrame(rafId);
        if (lofi) lofi.stop();
      }
    });
    if (!m) return;

    function recState() {
      var rec = A.getInstalled(id);
      if (!rec) return null;
      rec.gameState = rec.gameState || {};
      return rec.gameState;
    }

    function renderGate() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:24px;text-align:center;";
      card.innerHTML =
        '<img src="' + O.assetUrl(meta.thumb) + '" alt="" style="width:68px;height:68px;border-radius:16px;object-fit:cover;">' +
        '<h3 style="margin:10px 0 6px;">Install ' + esc(meta.title) + ' (' + esc(id) + ')</h3>' +
        '<p style="font-size:13px;opacity:.75;max-width:52ch;margin:0 auto 16px;">Unlock this Bento companion add-on directly inside Neurogenesis or import from your local Anki add-ons folder.</p>' +
        '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">' +
          '<button type="button" class="oni-m-btn" id="oni-bm-inst">Install ' + esc(meta.title) + ' Starter Pack</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-bm-br">Import from Local Anki</button>' +
        '</div>';
      m.body.appendChild(card);
      doc.getElementById("oni-bm-inst").onclick = function () { A.installStarterPack(id).then(render); };
      doc.getElementById("oni-bm-br").onclick = function () {
        A.importFromBridge(id).then(render, function (e) {
          O.notify({ title: "Bridge Notice", body: (e && e.message) || "Could not read local Anki add-on.", emoji: "🍱" });
        });
      };
    }

    function renderFocumon(gs) {
      var doc = m.doc;
      gs.monsters = Array.isArray(gs.monsters) && gs.monsters.length ? gs.monsters : [Object.assign({ lv: 1, xp: 0, focusMin: 0 }, FOCUMON_POOL[0])];
      gs.activeKey = gs.activeKey || gs.monsters[0].key;
      var active = gs.monsters.find(function (x) { return x.key === gs.activeKey; }) || gs.monsters[0];
      var need = active.lv * 50;
      var secLeft = gs._secLeft != null ? gs._secLeft : 25 * 60;
      var running = !!gs._running;

      m.body.innerHTML = "";
      var hero = doc.createElement("div");
      hero.className = "oni-m-card";
      hero.style.cssText = "display:flex;gap:18px;align-items:center;flex-wrap:wrap;";
      hero.innerHTML =
        '<div style="width:92px;height:92px;border-radius:22px;display:grid;place-items:center;font-size:48px;background:' + active.color + '22;border:2px solid ' + active.color + ';">' + active.emoji + '</div>' +
        '<div style="flex:1;min-width:210px;">' +
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><b style="font-size:19px;">' + esc(active.name) + '</b><span style="padding:3px 9px;border-radius:999px;background:var(--rf-accent,#2386d8);color:#fff;font-size:11.5px;">Lv ' + active.lv + ' · ' + esc(active.role) + '</span></div>' +
          '<div style="margin:8px 0 4px;height:8px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;"><div style="height:100%;width:' + Math.min(100, Math.round((active.xp / need) * 100)) + '%;background:' + active.color + ';"></div></div>' +
          '<div style="font-size:12px;opacity:.72;">XP: ' + active.xp + '/' + need + ' · Total Focus: ' + (gs.totalFocusMin || 0) + ' min</div>' +
        '</div>' +
        '<div style="text-align:center;">' +
          '<div id="oni-fm-clk" style="font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;">' + Math.floor(secLeft / 60) + ':' + String(secLeft % 60).padStart(2, "0") + '</div>' +
          '<div style="display:flex;gap:6px;margin-top:6px;">' +
            '<button type="button" class="oni-m-btn" id="oni-fm-tog">' + (running ? "Pause" : "Start Focus") + '</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-fm-fin">Complete (+25 XP)</button>' +
          '</div>' +
        '</div>';
      m.body.appendChild(hero);

      var coll = doc.createElement("div");
      coll.className = "oni-m-card";
      coll.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Focumon Squad (' + gs.monsters.length + '/' + FOCUMON_POOL.length + ')</b><button type="button" class="oni-m-btn is-ghost" id="oni-fm-hatch">Hatch Companion</button></div>';
      var grid = doc.createElement("div");
      grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;";
      gs.monsters.forEach(function (mon) {
        var c = doc.createElement("button"); c.type = "button"; c.className = "oni-m-card";
        c.style.cssText = "margin:0;text-align:center;cursor:pointer;border-color:" + (mon.key === active.key ? mon.color : "rgba(127,127,127,.14)");
        c.innerHTML = '<div style="font-size:30px;">' + mon.emoji + '</div><b>' + esc(mon.name) + '</b><div style="font-size:11px;opacity:.7;">Lv ' + mon.lv + '</div>';
        c.onclick = function () { gs.activeKey = mon.key; O.save(); render(); };
        grid.appendChild(c);
      });
      coll.appendChild(grid);
      m.body.appendChild(coll);

      doc.getElementById("oni-fm-tog").onclick = function () {
        gs._running = !gs._running;
        if (gs._running && !timerIv) {
          timerIv = setInterval(function () {
            if (!gs._running) return;
            gs._secLeft = Math.max(0, (gs._secLeft != null ? gs._secLeft : 1500) - 1);
            var clk = doc.getElementById("oni-fm-clk");
            if (clk) clk.textContent = Math.floor(gs._secLeft / 60) + ":" + String(gs._secLeft % 60).padStart(2, "0");
            if (gs._secLeft <= 0) { gs._running = false; gs._secLeft = 1500; awardFocus(25); render(); }
          }, 1000);
        }
        render();
      };
      function awardFocus(xpAmt) {
        active.xp += xpAmt;
        gs.totalFocusMin = (gs.totalFocusMin || 0) + 25;
        while (active.xp >= active.lv * 50) { active.xp -= active.lv * 50; active.lv++; }
        O.save(true);
      }
      doc.getElementById("oni-fm-fin").onclick = function () { awardFocus(25); gs._running = false; gs._secLeft = 1500; render(); };
      doc.getElementById("oni-fm-hatch").onclick = function () {
        var next = FOCUMON_POOL.find(function (fp) { return !gs.monsters.some(function (x) { return x.key === fp.key; }); });
        if (!next) { O.notify({ title: "Squad Complete!", body: "You hatched every Focumon companion!", emoji: "🥚" }); return; }
        gs.monsters.push(Object.assign({ lv: 1, xp: 0, focusMin: 0 }, next));
        O.save(true);
        render();
      };
    }

    function renderLofiTown(gs) {
      var doc = m.doc;
      gs.mix = Object.assign({ rain: 0.45, vinyl: 0.25, chords: 0.4, cafe: 0.2 }, gs.mix || {});
      m.body.innerHTML = "";
      var scene = doc.createElement("div");
      scene.className = "oni-m-card";
      scene.style.cssText = "padding:0;overflow:hidden;position:relative;";
      scene.innerHTML = '<canvas id="oni-lofi-cv" width="640" height="220" style="width:100%;height:210px;display:block;image-rendering:pixelated;"></canvas>' +
        '<div style="position:absolute;right:14px;bottom:14px;display:flex;gap:8px;">' +
          '<button type="button" class="oni-m-btn" id="oni-lofi-play">' + (lofi.isRunning() ? "⏸ Pause Soundscape" : "▶ Play Lofi Soundscape") + '</button>' +
        '</div>';
      m.body.appendChild(scene);

      var cv = doc.getElementById("oni-lofi-cv");
      var ctx = cv.getContext("2d");
      var drops = []; for (var i = 0; i < 60; i++) drops.push({ x: Math.random() * 640, y: Math.random() * 220, s: 2 + Math.random() * 3 });
      var t = 0;
      function drawTown() {
        t += 0.03;
        var sky = ctx.createLinearGradient(0, 0, 0, 220);
        sky.addColorStop(0, "#131836"); sky.addColorStop(1, "#2a1f4d");
        ctx.fillStyle = sky; ctx.fillRect(0, 0, 640, 220);
        ctx.fillStyle = "#fde68a"; ctx.beginPath(); ctx.arc(540, 52, 22, 0, Math.PI * 2); ctx.fill();
        var buildings = [[20, 110, 72], [100, 82, 85], [192, 122, 68], [268, 70, 96], [374, 98, 82], [464, 116, 78], [550, 88, 72]];
        buildings.forEach(function (b, idx) {
          ctx.fillStyle = "#18182b"; ctx.fillRect(b[0], b[1], b[2], 220 - b[1]);
          for (var wy = b[1] + 12; wy < 200; wy += 18) {
            for (var wx = b[0] + 10; wx < b[0] + b[2] - 12; wx += 16) {
              var lit = ((wx * 7 + wy * 13 + idx) % 5) !== 0;
              ctx.fillStyle = lit ? "rgba(253,224,71," + (0.65 + 0.15 * Math.sin(t + wx)) + ")" : "#252642";
              ctx.fillRect(wx, wy, 8, 10);
            }
          }
        });
        ctx.fillStyle = "rgba(147,197,253,0.45)";
        var rainDensity = Math.round((gs.mix.rain || 0) * drops.length);
        for (var j = 0; j < rainDensity; j++) {
          var d = drops[j]; d.y += d.s; if (d.y > 220) { d.y = 0; d.x = Math.random() * 640; }
          ctx.fillRect(d.x, d.y, 1.5, 7);
        }
        rafId = requestAnimationFrame(drawTown);
      }
      drawTown();

      var mixer = doc.createElement("div");
      mixer.className = "oni-m-card";
      mixer.innerHTML = '<b>Lofi Town Sound Mixer</b><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:10px;">' +
        [["rain", "🌧 Night Rain"], ["chords", "🎹 Warm Rhoads Chords"], ["vinyl", "📀 Vinyl Crackle"], ["cafe", "☕ Midnight Café"]].map(function (ch) {
          return '<label style="display:flex;flex-direction:column;gap:4px;font-size:12.5px;"><span>' + ch[1] + '</span>' +
            '<input type="range" min="0" max="1" step="0.05" data-mix="' + ch[0] + '" value="' + (gs.mix[ch[0]] || 0) + '"></label>';
        }).join("") +
        '</div>';
      m.body.appendChild(mixer);

      doc.getElementById("oni-lofi-play").onclick = function () {
        if (lofi.isRunning()) lofi.stop();
        else lofi.start(gs.mix);
        this.textContent = lofi.isRunning() ? "⏸ Pause Soundscape" : "▶ Play Lofi Soundscape";
      };
      mixer.querySelectorAll("[data-mix]").forEach(function (rng) {
        rng.oninput = function () {
          gs.mix[rng.dataset.mix] = Number(rng.value);
          lofi.update(gs.mix);
          O.save();
        };
      });
    }

    function renderSenchado(gs) {
      var doc = m.doc;
      gs.cupsBrewed = gs.cupsBrewed || 0;
      gs.teaId = gs.teaId || "sencha";
      gs.log = Array.isArray(gs.log) ? gs.log : [];
      var tea = TEAS.find(function (x) { return x.id === gs.teaId; }) || TEAS[0];
      var left = gs._steepLeft != null ? gs._steepLeft : tea.sec;

      m.body.innerHTML = "";
      var top = doc.createElement("div");
      top.className = "oni-m-card";
      top.style.cssText = "display:flex;gap:18px;align-items:center;flex-wrap:wrap;";
      top.innerHTML =
        '<div style="width:94px;height:94px;border-radius:50%;display:grid;place-items:center;background:' + tea.color + '26;border:3px solid ' + tea.color + ';font-size:40px;">🍵</div>' +
        '<div style="flex:1;min-width:210px;">' +
          '<b style="font-size:19px;">' + esc(tea.jp + " · " + tea.name) + '</b>' +
          '<div style="font-size:12.5px;opacity:.75;margin:4px 0;">Ideal Water: ' + tea.temp + '°C · Steep Time: ' + tea.sec + 's</div>' +
          '<div style="font-size:12.5px;opacity:.85;">' + esc(tea.notes) + '</div>' +
          '<div style="font-size:12px;opacity:.65;margin-top:6px;">Cups steeped: <b>' + gs.cupsBrewed + '</b></div>' +
        '</div>' +
        '<div style="text-align:center;">' +
          '<div id="oni-sc-clk" style="font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;">' + left + 's</div>' +
          '<div style="display:flex;gap:6px;margin-top:6px;">' +
            '<button type="button" class="oni-m-btn" id="oni-sc-brew">' + (gs._steeping ? "Pause Steep" : "Begin Steep") + '</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-sc-pour">Pour Cup</button>' +
          '</div>' +
        '</div>';
      m.body.appendChild(top);

      var picker = doc.createElement("div");
      picker.className = "oni-m-card";
      picker.innerHTML = '<b>Select Tea Cultivar</b>';
      var list = doc.createElement("div");
      list.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;";
      TEAS.forEach(function (t) {
        var b = doc.createElement("button"); b.type = "button";
        b.className = "oni-m-tab" + (t.id === tea.id ? " on" : "");
        b.textContent = t.jp + " " + t.name + " (" + t.temp + "°C)";
        b.onclick = function () { gs.teaId = t.id; gs._steeping = false; gs._steepLeft = t.sec; O.save(); render(); };
        list.appendChild(b);
      });
      picker.appendChild(list);
      m.body.appendChild(picker);

      function completeCup() {
        gs._steeping = false;
        gs._steepLeft = tea.sec;
        gs.cupsBrewed = (gs.cupsBrewed || 0) + 1;
        gs.log.unshift({ tea: tea.name, jp: tea.jp, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
        if (gs.log.length > 12) gs.log.length = 12;
        O.save(true);
        O.notify({ title: "Cup Poured: " + tea.name, body: tea.notes, emoji: "🍵" });
        render();
      }
      doc.getElementById("oni-sc-brew").onclick = function () {
        gs._steeping = !gs._steeping;
        if (gs._steeping && !timerIv) {
          timerIv = setInterval(function () {
            if (!gs._steeping) return;
            gs._steepLeft = Math.max(0, (gs._steepLeft != null ? gs._steepLeft : tea.sec) - 1);
            var elC = doc.getElementById("oni-sc-clk");
            if (elC) elC.textContent = gs._steepLeft + "s";
            if (gs._steepLeft <= 0) completeCup();
          }, 1000);
        }
        render();
      };
      doc.getElementById("oni-sc-pour").onclick = completeCup;
    }

    function render() {
      var gs = recState();
      if (!gs) { renderGate(); return; }
      if (id === "516325516") renderFocumon(gs);
      else if (id === "1799253175") renderLofiTown(gs);
      else renderSenchado(gs);
    }
    render();
  };
})(window);
