/* Socratic Review — the profile (name, photo, level, milestones) and the
   Appearance page: Onigiri-style colours for every part of the Things UI,
   in light and dark, a wallpaper with surface effects, and type. Runs in
   each screen after tabs.js and tabsx.js. */
(function (W) {
  "use strict";
  var O = W.OSR, T = W.OSRTabs; if (!O || !T || !T._) return;
  var K = O.K, esc = K.esc, D = W.document, H = T._, Pg = W.OSRPages;
  var $ = H.$, $$ = H.$$, el = H.el, plural = H.plural, modal = H.modal, ask = H.ask, save = H.save, TABS = H.TABS;
  var col = function () { return /** @type {OSRCol} */ (O.col); };
  H.TITLES.profile = "Profile";
  H.TITLES.appearance = "Appearance";

  function settings() { return O.settings(); }
  function look() { var s = settings(); return s.look || (s.look = {}); }
  function profile() { var s = settings(); return s.profile || (s.profile = {}); }
  /** @type {any} */ var frame, /** @type {any} */ refreshPreview;
  /** @param {any=} live */ function changed(live) {
    if (!live) { col().touchView(); save(); }
    if (frame) return;
    frame = W.requestAnimationFrame(function () {
      frame = null; O.applyLook(); if (refreshPreview) refreshPreview();
    });
  }

  // ------------------------------------------------------------ colours
  function hex(v) {
    v = String(v || "").trim();
    var m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
    if (m) return ("#" + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toLowerCase();
    if (/^#[0-9a-f]{6}/i.test(v)) return v.slice(0, 7).toLowerCase();
    m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(v);
    if (m) return "#" + [m[1], m[2], m[3]].map(function (x) { var h = Math.max(0, Math.min(255, +x)).toString(16); return h.length < 2 ? "0" + h : h; }).join("");
    return "#000000";
  }
  function lum(h) {
    h = hex(h); var c = [1, 3, 5].map(function (i) { var x = parseInt(h.substr(i, 2), 16) / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

  // What each element shows when the user hasn't chosen a colour: Onigiri's
  // colours from Anki, or the Things defaults.
  function base() {
    var s = settings();
    return Pg.cfg(s.useOnigiri === false ? null : s.onigiri, null, "", s.onigiriExt);
  }
  function activeThemeLabel(s, L) {
    var extName = s.onigiriExt && s.onigiriExt.activeThemeName;
    if (extName) return extName;
    if (L && L.preset) {
      var found = PRESETS.filter(function (x) { return x.id === L.preset; })[0];
      if (found) return found.name + " (custom)";
    }
    return "Onigiri (Default)";
  }
  function defaultOf(/** @type {string} */ key, mode, b) {
    var L = look(), m = mode;
    if (m && Pg.MAP[key]) return hex(b[m][Pg.MAP[key]] || Pg.DEF[m][key]);
    if (m && key === "sidebar") return hex(((L[m] || {}).bg) || b[m]["--bg"] || Pg.DEF[m].bg);
    if (m && Pg.EASE_DEF[m][key]) return Pg.EASE_DEF[m][key];
    var acc = hex(b.light["--accent-color"] || Pg.DEF.light.accent);
    if ((L.light || {}).accent) acc = hex(L.light.accent);
    if (key === "heatmap") return hex(b.heatmapColor || acc);
    if (key === "weekly") return hex(b.weekly || acc);
    if (key === "progress") return hex(b.progress || acc);
    if (key.indexOf("active.") === 0) return hex(b.active[key.slice(7)] || acc);
    return "#888888";
  }
  function getVal(/** @type {string} */ key, mode) {
    var L = look();
    if (key.indexOf("active.") === 0) return (L.active || {})[key.slice(7)] || "";
    if (!mode) return L[key] || "";
    return (L[mode] || {})[key] || "";
  }
  function setVal(/** @type {string} */ key, mode, v) {
    var L = look();
    if (key.indexOf("active.") === 0) { L.active = L.active || {}; if (v) L.active[key.slice(7)] = v; else delete L.active[key.slice(7)]; return; }
    if (!mode) { if (v) L[key] = v; else delete L[key]; return; }
    L[mode] = L[mode] || {};
    if (v) L[mode][key] = v; else delete L[mode][key];
  }

  /** @type {Array<[string,string,string[][]]>} */
  var PAIRS = [
    ["Accent", "Buttons, links, the current deck and highlights", [["accent", "Accent"]]],
    ["Backgrounds", "", [["bg", "Main background"], ["inset", "Panels and cards"], ["sidebar", "Sidebar"]]],
    ["Text and lines", "", [["fg", "Text"], ["subtle", "Secondary text"], ["border", "Borders and dividers"]]],
    ["Deck counts", "The numbers beside each deck", [["new", "New"], ["learn", "Learning"], ["review", "To review"]]],
    ["Answer buttons", "Again, Hard, Good and Easy, and their flash when you answer", [["again", "Again"], ["hard", "Hard"], ["good", "Good"], ["easy", "Easy"]]]
  ];
  /** @type {Array<[string,string,string[][]]>} */
  var SINGLES = [
    ["Charts", "The same in light and dark", [["heatmap", "Review heatmap"], ["weekly", "Weekly reviews chart"], ["progress", "Progress bars"]]],
    ["Active cards", "The sidebar's ring of card states", [["active.new", "New"], ["active.learning", "Learning"], ["active.relearning", "Relearning"], ["active.young", "Young"], ["active.mature", "Mature"]]]
  ];
  var PRESETS = [
    { id: "", name: "Onigiri", light: {}, dark: {} },
    { id: "teal", name: "Onigiri Teal", light: { accent: "#33AEBF", bg: "#eef5f6", inset: "#ffffff", sidebar: "#e3eff1" }, dark: { accent: "#33AEBF", bg: "#10181a", inset: "#192427", sidebar: "#0c1315" } },
    { id: "ocean", name: "Ocean", light: { accent: "#1e78c8", bg: "#eaf1f7", inset: "#ffffff", sidebar: "#e0eaf3" }, dark: { accent: "#4ea5ff", bg: "#0e1620", inset: "#17222e", sidebar: "#0a1119" } },
    { id: "forest", name: "Forest", light: { accent: "#2e7d4f", bg: "#ecf2ec", inset: "#ffffff", sidebar: "#e1ebe2" }, dark: { accent: "#5fbf86", bg: "#0f1712", inset: "#17241c", sidebar: "#0b120e" } },
    { id: "sakura", name: "Sakura", light: { accent: "#c94f79", bg: "#f7eef1", inset: "#ffffff", sidebar: "#f0e2e7" }, dark: { accent: "#ee8bab", bg: "#1b1215", inset: "#281b20", sidebar: "#150e11" } },
    { id: "sunset", name: "Sunset", light: { accent: "#d06a1f", bg: "#f6efe7", inset: "#fffaf4", sidebar: "#efe3d5" }, dark: { accent: "#f29a52", bg: "#1a1410", inset: "#271e17", sidebar: "#140f0b" } },
    { id: "lavender", name: "Lavender", light: { accent: "#6c4fd0", bg: "#f0eef8", inset: "#ffffff", sidebar: "#e6e2f3" }, dark: { accent: "#a68bf2", bg: "#14121b", inset: "#201c2b", sidebar: "#100e16" } },
    { id: "mono", name: "Graphite", light: { accent: "#2f2f2f", bg: "#f1f1f1", inset: "#ffffff", sidebar: "#e8e8e8" }, dark: { accent: "#e6e6e6", bg: "#111111", inset: "#1c1c1c", sidebar: "#0c0c0c" } },
    { id: "midnight", name: "Midnight", light: { accent: "#3d6bff", bg: "#eef0f6", inset: "#ffffff" }, dark: { accent: "#6c8cff", bg: "#000000", inset: "#121214", sidebar: "#000000", border: "#2a2a2e" } }
  ];
  function mode() { var t = O.theme(); return t || (W.matchMedia && W.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); }

  // ------------------------------------------------------------ pictures
  function shrink(/** @type {File} */ file, /** @type {number} */ max, /** @type {number} */ quality, /** @type {number} */ limit) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = async function () {
        var q = quality, m = max, out;
        do {
          var sc = Math.min(1, m / Math.max(img.width, img.height)), c = D.createElement("canvas");
          c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          var blob = await new Promise(function (resolve) { c.toBlob(resolve, "image/jpeg", q); });
          if (!blob) { URL.revokeObjectURL(url); rej(Error("Could not resize picture")); return; }
          out = await new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function () { resolve(reader.result); };
            reader.onerror = function () { URL.revokeObjectURL(url); rej(reader.error); resolve(""); };
            reader.readAsDataURL(blob);
          }); q -= 0.1; m = Math.round(m * 0.85);
        } while (out.length > limit && q > 0.35);
        URL.revokeObjectURL(url); res(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("That picture couldn't be read.")); };
      img.src = url;
    });
  }
  // A square crop from the middle, for the profile photo.
  function square(/** @type {File} */ file, /** @type {number} */ size) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var s = Math.min(img.width, img.height), c = D.createElement("canvas"); c.width = c.height = size;
        c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", 0.86));
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("That picture couldn't be read.")); };
      img.src = url;
    });
  }
  function pickFile(/** @type {string} */ accept, /** @type {(...args: any[]) => any} */ fn) {
    var inp = D.createElement("input"); inp.type = "file"; inp.accept = accept; inp.style.display = "none";
    inp.onchange = function () { var f = inp.files && inp.files[0]; inp.remove(); if (f) fn(f); };
    D.body.appendChild(inp); inp.click();
  }

  // ------------------------------------------------------------ profile numbers
  // Levels grow with reviews: level n needs 25·n·(n−1) reviews in all.
  function levelOf(/** @type {number} */ n) {
    var lv = 1; while (25 * (lv + 1) * lv <= n) lv++;
    var lo = 25 * lv * (lv - 1), hi = 25 * (lv + 1) * lv;
    return { lv: lv, into: n - lo, need: hi - lo, left: hi - n, pct: (n - lo) / (hi - lo) };
  }
  function life(/** @type {OSRCol} */ C) {
    var rv = C.d.revlog, h = T.habit(C), ms = 0, /** @type {number[]} */ hours = [], early = 0, late = 0, firstAt = rv.length ? rv[0].id : 0, deckN = /** @type {Record<string, any>} */ ({});
    for (var i = 0; i < 24; i++) hours.push(0);
    rv.forEach(function (r) {
      ms += Math.min(r.time || 0, 60000);
      var d = new Date(r.id), hr = d.getHours(); hours[hr]++;
      if (hr >= 4 && hr < 8) early++; if (hr >= 23 || hr < 3) late++;
      var c = C.card[r.cid]; if (c) { var top = ((C.deck[c.odid || c.did] || {}).name || "").split("::")[0]; deckN[top] = (deckN[top] || 0) + 1; }
    });
    var learnt = 0, mature = 0;
    C.d.cards.forEach(function (/** @type {OSRCard} */ c) { if (c.type !== 0) learnt++; if (c.type === 2 && c.ivl >= 21) mature++; });
    var best = -1; hours.forEach(function (n, hr) { if (best < 0 || n > hours[best]) best = hr; });
    var fav = Object.keys(deckN).sort(function (a, b) { return deckN[b] - deckN[a]; })[0] || "";
    var studyDays = Object.keys(h.by).filter(function (k) { return h.by[k] > 0; }).length;
    return { reviews: rv.length, ms: ms, hours: hours, bestHour: rv.length ? best : -1, early: early, late: late, since: firstAt, learnt: learnt, mature: mature,
      fav: fav, favN: deckN[fav] || 0, days: studyDays, cur: h.cur, best: h.best, tutored: (C.d.tutorLog || []).length, cards: C.d.cards.length };
  }
  function milestones(L) {
    var hrs = L.ms / 3600000;
    return [
      ["First steps", "Answer your first card", L.reviews, 1],
      ["Century", "100 reviews", L.reviews, 100],
      ["Thousand", "1,000 reviews", L.reviews, 1000],
      ["Ten thousand", "10,000 reviews", L.reviews, 10000],
      ["On a roll", "A 7-day streak", L.best, 7],
      ["Habit formed", "A 30-day streak", L.best, 30],
      ["Hundred days", "A 100-day streak", L.best, 100],
      ["Taking root", "50 mature cards", L.mature, 50],
      ["Deep roots", "500 mature cards", L.mature, 500],
      ["Ten hours", "10 hours of study", Math.floor(hrs), 10],
      ["In conversation", "25 cards with the tutor", L.tutored, 25],
      ["Early bird", "50 reviews before 8 am", L.early, 50],
      ["Night owl", "50 reviews after 11 pm", L.late, 50]
    ];
  }
  function initials(/** @type {string} */ name) {
    var p = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!p.length) return "";
    return (p[0].charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : "")).toUpperCase();
  }
  var AV_COLORS = ["#8cacb4", "#4f7cff", "#2e9d6a", "#d06a1f", "#c94f79", "#7a5cd6", "#c69142", "#5f6b7a"];
  function avatar(/** @type {number} */ size, /** @type {number} */ pct) {
    var p = profile(), photo = O.image("avatar"), ini = initials(p.name), r = 47, c = 2 * Math.PI * r;
    var ring = pct == null ? "" : !(pct > 0) ? '<svg class="osr-av-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="' + r + '" class="bg"/></svg>' : '<svg class="osr-av-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="' + r + '" class="bg"/><circle cx="50" cy="50" r="' + r + '" class="fg" stroke-dasharray="' + (c * Math.max(0.02, Math.min(1, pct))).toFixed(1) + " " + c.toFixed(1) + '" transform="rotate(-90 50 50)"/></svg>';
    var face = photo ? '<img src="' + esc(photo) + '" alt="">' : ini ? "<b>" + esc(ini) + "</b>" :
      W.OSRIcon("user");
    return '<span class="osr-av" style="--av-size:' + size + "px;--av:" + esc(p.color || AV_COLORS[0]) + '">' + ring + '<span class="osr-av-face">' + face + "</span></span>";
  }

  // ------------------------------------------------------------ sidebar chip
  function chip() {
    var side = $(".ba-side"); if (!side) return;
    var C = col(), p = profile(), n = C.d.revlog.length, lv = levelOf(n), h = T.habit(C);
    var b = $(".osr-prof", side);
    if (!b) {
      b = el('<button type="button" class="osr-prof" aria-label="Your profile"></button>');
      side.insertBefore(b, side.firstChild);
      b.onclick = function () { O.go("profile", {}); };
    }
    var host = W;
    var Oni = host && host.OSROnigiri;
    var cfg = Oni && Oni.getConfig ? Oni.getConfig() : null;
    var dispName = p.name || (cfg && cfg.userName && cfg.userName !== "USER" ? cfg.userName : "Your profile");
    var sub = "Level " + lv.lv + (h.cur ? " · " + h.cur + "-day streak" : "");
    var pct = lv.pct;
    if (Oni && cfg && typeof Oni.hasActiveGame === "function" && Oni.hasActiveGame(cfg)) {
      var src = cfg.profile_level_game || "nook";
      if (src === "hexagon" && cfg.hexagon_land && cfg.hexagon_land.enabled && Oni.hexagon) {
        var hl = Oni.hexagon.levelFromLands(Object.keys(Oni.hexagon.getState().tiles || {}).length);
        sub = "Level " + hl + " · Hexagon";
      } else if (src === "onigimon" && cfg.onigimon && cfg.onigimon.enabled && Oni.onigimon) {
        var mon = Oni.onigimon.activeCompanion();
        sub = mon ? ((mon.nickname || mon.name) + " · Lv " + (mon.level || 1)) : "Onigimon";
      } else if (cfg.restaurant_level && cfg.restaurant_level.enabled && Oni.nook) {
        var np = Oni.nook.getProgress();
        sub = "Level " + np.level + " · Nook";
        pct = Math.max(0, Math.min(1, (np.pct || 0) / 100));
      }
    }
    var key = [dispName, p.color, O.image("avatar").length, sub, Math.round(pct * 50)].join("|");
    if (b.dataset.k === key) return;
    b.dataset.k = key;
    b.innerHTML = avatar(40, pct) + '<span class="osr-prof-t"><b>' + esc(dispName) + "</b><span>" + esc(sub) + '</span></span>' + W.OSRIcon("chevron-right", { cls: "osr-prof-go" });
    b.classList.toggle("on", T.page === "profile");
    if (host && !side._osrProfWired) {
      side._osrProfWired = true;
      (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-save", chip) : host.addEventListener("osr-onigiri-save", chip));
      (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-review", chip) : host.addEventListener("osr-onigiri-review", chip));
    }
  }

  // ------------------------------------------------------------ Profile page
  // Other Onigiri settings pages need Settings' own controls: open them there.
  function openSettingsPage(/** @type {string} */ page, subtab) {
    if (page === "profile" || page === "appearance") O.go(page, {});
    else O.go("settings", { onigiriPage: page, onigiriSubtab: subtab });
  }
  TABS.profile = function (/** @type {HTMLElement} */ body) {
    var C = col(), p = profile(), L = life(C), lv = levelOf(L.reviews);
    function fmtHrs(/** @type {number} */ ms) { var m = Math.round(ms / 60000); return m < 60 ? m + " min" : (m / 60).toFixed(m < 600 ? 1 : 0) + " h"; }
    function hourName(/** @type {number} */ h) { return h < 0 ? "—" : (h % 12 || 12) + (h < 12 ? " am" : " pm"); }
    var ms = milestones(L), got = ms.filter(function (m) { return m[2] >= m[3]; }).length;
    body.innerHTML =
      '<section class="osr-card-panel osr-prof-hero">' +
        '<button type="button" class="osr-prof-photo" data-x="photo" title="Change photo">' + avatar(112, lv.pct) + '<span class="osr-prof-cam">' + (O.image("avatar") ? "Change" : "Add photo") + "</span></button>" +
        '<div class="osr-prof-id">' +
          '<input class="osr-prof-name" data-x="name" maxlength="40" placeholder="Your name" value="' + esc(p.name || "") + '" aria-label="Your name">' +
          '<input class="osr-prof-bio" data-x="bio" maxlength="90" placeholder="What you’re studying for (e.g. OCR A Biology, June)" value="' + esc(p.bio || "") + '" aria-label="What you’re studying for">' +
          '<div class="osr-prof-lv"><b>Level ' + lv.lv + "</b><span>" + lv.left.toLocaleString() + " reviews to level " + (lv.lv + 1) + '</span></div><div class="osr-prof-bar"><i style="width:' + Math.round(lv.pct * 100) + '%"></i></div>' +
          '<div class="osr-prof-colors" role="radiogroup" aria-label="Photo colour">' + AV_COLORS.map(function (c) { return '<button type="button" role="radio" aria-checked="' + ((p.color || AV_COLORS[0]) === c) + '" data-c="' + c + '" style="--c:' + c + '" title="' + c + '"></button>'; }).join("") +
            '<label class="osr-prof-custom" title="Your own colour"><input type="color" data-x="avc" value="' + hex(p.color || AV_COLORS[0]) + '"></label>' +
            (O.image("avatar") ? '<button type="button" class="osr-link" data-x="nophoto">Remove photo</button>' : "") + "</div>" +
        "</div></section>" +
      '<section class="osr-card-panel"><h3>Your study life</h3><div class="osr-tiles osr-prof-tiles">' +
        tile(L.since ? new Date(L.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—", "studying since") +
        tile(L.reviews, "reviews in all") + tile(fmtHrs(L.ms), "time studying") + tile(L.learnt, "cards learnt") + tile(L.mature, "mature cards") +
        tile(L.cur, "day streak") + tile(L.best, "best streak") + tile(L.days, "days studied") +
        tile(L.days ? Math.round(L.reviews / L.days) : 0, "reviews a study day") + tile(hourName(L.bestHour), "your busiest hour") +
        tile(L.fav ? esc(L.fav) : "—", "most-studied deck") + tile(L.tutored, "cards with the tutor") +
      "</div></section>" +
      '<section class="osr-card-panel"><h3>Milestones <span class="dim small">' + got + " of " + ms.length + '</span></h3><div class="osr-badges">' + ms.map(function (m) {
        var done = m[2] >= m[3], pct = Math.min(1, m[2] / m[3]);
        return '<div class="osr-badge' + (done ? " got" : "") + '"><span class="osr-badge-i" style="--p:' + Math.round(pct * 100) + '%">' + (done ? W.OSRIcon("check") : Math.round(pct * 100) + "%") + '</span><span><b>' + esc(m[0]) + "</b><span>" + esc(m[1]) + (done ? "" : " · " + Math.max(0, m[2]).toLocaleString() + " of " + m[3].toLocaleString()) + "</span></span></div>";
      }).join("") + "</div></section>" +
      '<section class="osr-card-panel"><h3>Make it yours</h3><p class="dim small">Colours for every part of the app, in light and dark, a wallpaper behind your decks, and the type.</p><div class="osr-actions left"><button type="button" class="osr-btn primary" data-x="look">Appearance…</button></div></section>';
    function tile(v, /** @type {string} */ l) { return '<div class="osr-tile"><b>' + (typeof v === "number" ? v.toLocaleString() : v) + "</b><span>" + l + "</span></div>"; }
    function commit() { col().touch(); save(); chip(); }
    var nm = $('[data-x="name"]', body), bio = $('[data-x="bio"]', body);
    nm.onchange = function () { p.name = nm.value.trim().slice(0, 40); commit(); };
    bio.onchange = function () { p.bio = bio.value.trim().slice(0, 90); commit(); };
    nm.oninput = function () { p.name = nm.value.trim().slice(0, 40); refreshFace(); chip(); };
    function refreshFace() { var ph = $('[data-x="photo"] .osr-av', body); if (ph) ph.outerHTML = avatar(112, lv.pct); }
    $$(".osr-prof-colors [data-c]", body).forEach(function (b) {
      b.onclick = function () { p.color = b.dataset.c; $$(".osr-prof-colors [data-c]", body).forEach(function (x) { x.setAttribute("aria-checked", String(x === b)); }); refreshFace(); commit(); };
    });
    var avc = $('[data-x="avc"]', body);
    avc.oninput = function () { p.color = avc.value; refreshFace(); chip(); };
    avc.onchange = function () { p.color = avc.value; $$(".osr-prof-colors [data-c]", body).forEach(function (x) { x.setAttribute("aria-checked", "false"); }); commit(); };
    $('[data-x="photo"]', body).onclick = function () {
      pickFile("image/*", function (f) {
        square(f, 256).then(function (data) { O.setImage("avatar", data); T.mount("profile", {}); chip(); }, function (e) { T.toast(e.message, "error"); });
      });
    };
    var np = $('[data-x="nophoto"]', body);
    if (np) np.onclick = function () { O.setImage("avatar", ""); T.mount("profile", {}); chip(); };
    $('[data-x="look"]', body).onclick = function () { O.go("appearance", {}); };
    var OniP = W.OSROnigiri;
    if (OniP && typeof OniP.openSettingsUI === "function") {
      var profSecs = $$("section.osr-card-panel", body);
      var PP = W.Promise || Promise;
      PP.resolve().then(function () {
        return OniP.openSettingsUI(body, { initialPage: "profile", legacyBundles: { profile: profSecs }, openPage: openSettingsPage });
      });
    }
  };

  // ------------------------------------------------------------ Appearance page
  // Keep undo local to this editing session. Saved looks travel with
  // collection preferences, while wallpaper bytes stay in local storage.
  /** @type {any[]} */ var history = [], /** @type {any[]} */ redo = [], /** @type {any} */ last, previewPage = "Home", /** @type {string | null | undefined} */ previewMode;
  function snapshot() {
    return { look: JSON.stringify(look()), theme: settings().theme || "system", image: O.image("wallpaper") };
  }
  function checkpoint() {
    var next = snapshot();
    if (last && (last.look !== next.look || last.theme !== next.theme || last.image !== next.image)) {
      history.push(last); if (history.length > 20) history.shift(); redo = [];
    }
    last = next;
  }
  function appearanceTools(/** @type {HTMLElement} */ body, remount) {
    var s = settings(), L = look(), library = s.themeLibrary || [], favorites = s.favoriteThemes || [];
    checkpoint();
    var preview = el('<section class="osr-card-panel osr-live"><div class="osr-actions left">' +
      '<select aria-label="Preview screen">' + ["Home", "Browse", "Review"].map(function (x) { return "<option>" + x + "</option>"; }).join("") + '</select>' +
      '<button class="osr-link" data-action="mode"></button><button class="osr-link" data-action="undo">Undo</button><button class="osr-link" data-action="redo">Redo</button>' +
      '<span class="dim small" role="status"></span></div><div class="osr-sample"></div></section>');
    body.prepend(preview);
    var select = $("select", preview), sample = $(".osr-sample", preview), toggle = $('[data-action="mode"]', preview);
    var undo = $('[data-action="undo"]', preview), again = $('[data-action="redo"]', preview);
    function move(from, to) {
      if (!from.length) return;
      to.push(snapshot()); last = from.pop(); s.look = JSON.parse(last.look);
      if (O.setThemeMode) O.setThemeMode(last.theme); else s.theme = last.theme;
      if (O.image("wallpaper") !== last.image) O.setImage("wallpaper", last.image || "");
      changed(); remount();
    }
    undo.onclick = function () { move(history, redo); };
    again.onclick = function () { move(redo, history); };
    refreshPreview = function () {
      if (!preview.isConnected && T.page !== "appearance") return;
      var m = previewMode || mode(), b = base();
      function color(/** @type {string} */ key) { return hex(getVal(key, m) || defaultOf(key, m, b)); }
      var ratio = Math.min(contrast(color("fg"), color("bg")), contrast(color("fg"), color("inset")));
      var label = $("[role=status]", preview);
      label.textContent = "Contrast " + ratio.toFixed(1) + "∶1" + (ratio < 4.5 ? " · Low" : "");
      toggle.textContent = m === "dark" ? "Preview light" : "Preview dark";
      undo.disabled = !history.length; again.disabled = !redo.length;
      sample.style.backgroundColor = color("bg"); sample.style.color = color("fg");
      sample.style.setProperty("--sample-accent", color("accent"));
      sample.style.setProperty("--sample-link", "color-mix(in srgb, " + color("accent") + (m === "dark" ? " 62%, #fff)" : " 80%, #000)"));
      sample.style.setProperty("--sample-panel", color("inset"));
      sample.innerHTML = previewPage === "Review" ?
        '<b>What powers the cell?</b><span>Mitochondria</span><div>' + ["again", "hard", "good", "easy"].map(function (key) { return '<strong style="color:' + color(key) + '">' + key + '</strong>'; }).join("") + '</div>' :
        previewPage === "Browse" ? '<b>Question · Deck · Due</b><span>What powers the cell? · Biology · Today</span>' :
        '<b>Today’s goal</b><span>Biology <strong>12 new</strong></span><span>Languages <strong>5 due</strong></span>';
    };
    select.value = previewPage;
    select.onchange = function () { previewPage = select.value; refreshPreview(); };
    toggle.onclick = function () { previewMode = (previewMode || mode()) === "dark" ? "light" : "dark"; refreshPreview(); };
    refreshPreview();
    $$(".osr-look-colors, .osr-wall, [data-o=font], [data-lk=radius]", body).forEach(function (box) {
      var section = box.closest("section"), reset = el('<button class="osr-link">Reset section</button>');
      section.appendChild(reset);
      reset.onclick = function () {
        if (box.classList.contains("osr-wall")) { delete L.surfaces; O.setImage("wallpaper", ""); }
        else if (box.dataset.lk) { delete L.radius; delete L.glass; }
        else if (box.matches("select")) ["font","density","fontSize","cardWidth"].forEach(function (key) { delete L[key]; });
        else ["light","dark","active","progress","weekly","heatmap","preset"].forEach(function (key) { delete L[key]; });
        changed(); remount();
      };
    });
    body.onchange = function () { checkpoint(); refreshPreview(); };
  }
  TABS.appearance = function (/** @type {HTMLElement} */ body) {
    var s = settings(), L = look(), b = base(), curMode = O.themeMode ? O.themeMode() : (s.theme || "system");
    var swatch = function (/** @type {string} */ key, /** @type {string} */ m) {
      var v = getVal(key, m), d = defaultOf(key, m, b);
      return '<label class="osr-csw' + (v ? " set" : "") + '" title="' + (m ? (m === "light" ? "Light" : "Dark") + ": " : "") + (v || d) + '"><input type="color" data-k="' + key + '" data-m="' + (m || "") + '" value="' + hex(v || d) + '"><span style="background:' + esc(v || d) + '"></span></label>';
    };
    var reset = function (/** @type {string} */ key, /** @type {string} */ m) { return '<button type="button" class="osr-sw-reset" data-r="' + key + '" data-m="' + (m || "") + '" title="Back to the default" aria-label="Back to the default">' + W.OSRIcon("rotate-ccw") + '</button>'; };
    var bgL = hex(getVal("bg", "light") || defaultOf("bg", "light", b));
    var accL = hex(getVal("accent", "light") || defaultOf("accent", "light", b));
    var bgD = hex(getVal("bg", "dark") || defaultOf("bg", "dark", b));
    var hasCustomColors = !!(Object.keys(L.light || {}).length || Object.keys(L.dark || {}).length || Object.keys(L.active || {}).length || L.heatmap || L.weekly || L.progress);
    var activeName = activeThemeLabel(s, L);
    var html =
      '<section class="osr-card-panel"><h3>Active theme &amp; display mode</h3>' +
      '<div class="osr-row" style="align-items:center;gap:14px;margin-bottom:12px;">' +
        '<div style="width:92px;aspect-ratio:1.4/1;border-radius:12px;overflow:hidden;border:2px solid var(--rf-accent);flex:none;">' +
          '<svg viewBox="0 0 160 112" preserveAspectRatio="none" aria-hidden="true" style="width:100%;height:100%;display:block;">' +
            '<rect width="160" height="112" fill="' + bgL + '"/>' +
            '<path d="M0 44 Q80 24 160 44 L160 112 L0 112 Z" fill="' + accL + '"/>' +
            '<path d="M0 78 Q80 58 160 78 L160 112 L0 112 Z" fill="' + bgD + '"/>' +
          '</svg>' +
        '</div>' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="font-weight:600;font-size:15px;overflow-wrap:anywhere;">' + esc(activeName) + '</div>' +
          '<p class="dim small" style="margin:3px 0 8px;">' + (hasCustomColors ? "With custom colour overrides below. " : "") + 'Palette selection, import and export live in Themes.</p>' +
          '<button type="button" class="osr-btn" data-x="openThemes">Browse palettes in Themes…</button>' +
        '</div>' +
      '</div>' +
      '<div class="osr-field"><span>Display mode</span><div class="osr-seg osr-look-mode">' + [["system", "System"], ["light", "Light"], ["dark", "Dark"]].map(function (o) { return '<button type="button" data-theme="' + o[0] + '"' + (curMode === o[0] ? ' class="on"' : "") + ">" + o[1] + "</button>"; }).join("") + "</div></div>" +
      "</section>";
    html += '<section class="osr-card-panel osr-icon-settings"><h3>App icon</h3>' +
      '<div class="osr-row" style="align-items:center;flex-wrap:wrap;gap:16px">' +
      '<div data-icon-preview style="display:grid;place-items:center;width:80px;height:80px;border-radius:18px;flex:none">' +
      W.OSRIcon("brain", { size:64, style:"width:64px;height:64px;max-width:none;max-height:none;vertical-align:0" }) + '</div>' +
      '<label class="osr-field">Background colour<input type="color" data-icon-bg></label>' +
      '<label class="osr-field">Brain colour<input type="color" data-icon-brain></label>' +
      '<button type="button" class="osr-btn" data-icon-reset>Reset icon</button></div>' +
      '<p class="dim small">Applies on this device to browser tabs, the Mac Dock and the Windows app window. Home Screen and installed file icons keep the default colours.</p>' +
      '<p data-icon-warning role="status" hidden>These colours are hard to tell apart. Try a lighter or darker brain.</p></section>';
    html += '<section class="osr-card-panel osr-look-colors"><h3>Custom colour overrides</h3><div class="osr-look-head"><span></span><span>Light</span><span>Dark</span><span></span></div>' +
      PAIRS.map(function (g) {
        return '<h4 class="osr-sub">' + g[0] + (g[1] ? ' <span class="dim small">' + g[1] + "</span>" : "") + "</h4>" + g[2].map(function (r) {
          var any = getVal(r[0], "light") || getVal(r[0], "dark");
          return '<div class="osr-look-row"><span>' + r[1] + "</span>" + swatch(r[0], "light") + swatch(r[0], "dark") + (any ? reset(r[0], "both") : "<span></span>") + "</div>";
        }).join("");
      }).join("") +
      SINGLES.map(function (g) {
        return '<h4 class="osr-sub">' + g[0] + ' <span class="dim small">' + g[1] + "</span></h4>" + g[2].map(function (r) {
          return '<div class="osr-look-row single"><span>' + r[1] + "</span>" + swatch(r[0], "") + "<span></span>" + (getVal(r[0], "") ? reset(r[0], "") : "<span></span>") + "</div>";
        }).join("");
      }).join("") +
      '<p class="dim small" data-x="warn"></p></section>';
    var img = O.image("wallpaper"), sf = L.surfaces || {};
    var slider = function (/** @type {string} */ s2, /** @type {string} */ k, /** @type {string} */ lab, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ def, /** @type {string} */ unit) {
      var v = (sf[s2] || {})[k]; v = v == null ? def : v;
      return '<label class="osr-range"><span>' + lab + '</span><input type="range" min="' + min + '" max="' + max + '" value="' + v + '" data-s="' + s2 + '" data-sk="' + k + '"' + (img ? "" : " disabled") + '><output>' + v + unit + "</output></label>";
    };
    html += '<section class="osr-card-panel"><h3>Wallpaper</h3><div class="osr-wall">' +
      '<div class="osr-wall-pic"' + (img ? ' style="background-image:url(\'' + esc(img) + '\')"' : "") + ">" + (img ? "" : "<span>No picture</span>") + "</div>" +
      '<div class="osr-actions left"><button type="button" class="osr-btn" data-x="wall">' + (img ? "Change picture…" : "Choose a picture…") + "</button>" + (img ? '<button type="button" class="osr-btn" data-x="nowall">Remove</button>' : "") + "</div></div>" +
      '<p class="dim small">Shows behind your decks. The sidebar, the deck list and the widgets can let it show through.</p>' +
      '<div class="osr-ranges">' +
        slider("wall", "x", "Horizontal crop", 0, 100, 50, "%") + slider("wall", "y", "Vertical crop", 0, 100, 50, "%") +
        slider("wall", "zoom", "Zoom", 100, 220, 100, "%") +
        slider("sidebar", "opacity", "Sidebar opacity", 20, 100, 100, "%") + slider("sidebar", "blur", "Sidebar blur", 0, 30, 0, "px") +
        slider("decks", "opacity", "Deck list opacity", 20, 100, 100, "%") + slider("decks", "blur", "Deck list blur", 0, 30, 0, "px") +
        slider("widgets", "opacity", "Widgets opacity", 20, 100, 100, "%") + slider("widgets", "blur", "Widgets blur", 0, 30, 0, "px") +
      "</div></section>";
    var opt = function (/** @type {string} */ k, /** @type {string[][]} */ list, curV) { return '<select data-o="' + k + '">' + list.map(function (o) { return '<option value="' + o[0] + '"' + (String(curV || "") === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select>"; };
    var bc = Pg.cfg(s.useOnigiri === false ? null : s.onigiri, null, "", s.onigiriExt);
    var radVal = L.radius != null ? L.radius : 12, glassVal = L.glass != null ? L.glass : 0;
    html += '<section class="osr-card-panel"><h3>Shape &amp; glass</h3><div class="osr-ranges">' +
      '<label class="osr-range"><span>Corner radius</span><input type="range" min="0" max="24" value="' + radVal + '" data-lk="radius"><output>' + radVal + 'px</output></label>' +
      '<label class="osr-range"><span>Glass effect</span><input type="range" min="0" max="100" value="' + glassVal + '" data-lk="glass"><output>' + glassVal + '%</output></label>' +
      '</div></section>' +
      '<section class="osr-card-panel"><h3>Type and cards</h3><div class="osr-row">' +
      '<label class="osr-field"><span>Density</span>' + opt("density", [["", "Comfortable"], ["compact", "Compact"], ["roomy", "Roomy"]], L.density) + '</label>' +
      '<label class="osr-field"><span>Font</span>' + opt("font", [["", "Poppins (default)"], ["system", "System"], ["rounded", "Rounded"], ["serif", "Serif"], ["mono", "Monospace"]], L.font) + "</label>" +
      '<label class="osr-field"><span>Card width</span>' + opt("cardWidth", [["", "Default (" + bc.cardWidth + ")"], ["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"], ["full", "Full width"]], L.cardWidth) + "</label>" +
      '<label class="osr-field"><span>Card text</span>' + opt("fontSize", [["", "Default (" + bc.fontSize + ")"], ["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["x-large", "Extra large"]], L.fontSize) + "</label>" +
      "</div></section>" +
      '<section class="osr-card-panel"><h3>Share or start again</h3><p class="dim small">Export or import a theme file, or copy and paste theme text.</p><div class="osr-actions left">' +
      '<button type="button" class="osr-btn" data-x="exportTheme">Export theme (.json)</button><button type="button" class="osr-btn" data-x="importTheme">Import theme (.json)</button>' +
      '<button type="button" class="osr-btn" data-x="copy">Copy theme</button><button type="button" class="osr-btn" data-x="paste">Paste a theme…</button><button type="button" class="osr-btn danger" data-x="resetall">Reset everything</button></div></section>';
    body.innerHTML = html;
    var tile = $("[data-icon-preview]", body), background = $("[data-icon-bg]", body), ink = $("[data-icon-brain]", body);
    var warning = $("[data-icon-warning]", body);
    function previewIcon() {
      tile.style.backgroundColor = background.value;
      tile.style.color = ink.value;
      warning.hidden = contrast(ink.value, background.value) >= 3;
    }
    function setIcon(pair) { background.value = pair[0]; ink.value = pair[1]; previewIcon(); }
    function saveIcon() { previewIcon(); O.applyIcon([background.value, ink.value]); }
    background.oninput = ink.oninput = previewIcon;
    background.onchange = ink.onchange = saveIcon;
    $("[data-icon-reset]", body).onclick = function () { setIcon(["#192561", "#95f5df"]); saveIcon(); };
    setIcon(O.iconColours());
    appearanceTools(body, remount);

    function warn() {
      var m = mode(), msgs = [];
      var fg = getVal("fg", m) || defaultOf("fg", m, b), bg = getVal("bg", m) || defaultOf("bg", m, b), ins = getVal("inset", m) || defaultOf("inset", m, b);
      if (contrast(fg, bg) < 4.5) msgs.push("text on the main background");
      if (contrast(fg, ins) < 4.5) msgs.push("text on panels");
      $('[data-x="warn"]', body).textContent = msgs.length ? "Hard to read in " + m + " mode: " + msgs.join(" and ") + ". Try a darker or lighter text colour." : "";
    }
    warn();
    $$(".osr-csw input", body).forEach(function (inp) {
      inp.oninput = function () { setVal(inp.dataset.k, inp.dataset.m, inp.value); inp.nextElementSibling.style.background = inp.value; inp.parentNode.classList.add("set"); changed(true); };
      inp.onchange = function () { setVal(inp.dataset.k, inp.dataset.m, inp.value); delete L.preset; changed(); warn(); remount(); };
    });
    $$("[data-r]", body).forEach(function (bt) {
      bt.onclick = function () {
        if (bt.dataset.m === "both") { setVal(bt.dataset.r, "light", ""); setVal(bt.dataset.r, "dark", ""); } else setVal(bt.dataset.r, "", "");
        changed(); remount();
      };
    });
    var openThemesBtn = $('[data-x="openThemes"]', body);
    if (openThemesBtn) openThemesBtn.onclick = function () { O.go("settings", { onigiriPage: "themes" }); };
    $$("[data-theme]", body).forEach(function (bt) {
      bt.onclick = function () {
        previewMode = null;
        if (O.setThemeMode) O.setThemeMode(bt.dataset.theme);
        else { s.theme = bt.dataset.theme; col().touchView(); save(); O.applyLook(); }
        remount();
      };
    });
    $$(".osr-range input[data-s]", body).forEach(function (r) {
      r.oninput = function () {
        var sfx = L.surfaces = L.surfaces || {}, g = sfx[r.dataset.s] = sfx[r.dataset.s] || {};
        g[r.dataset.sk] = +r.value; r.nextElementSibling.textContent = r.value + (r.dataset.sk === "blur" ? "px" : "%");
        changed(true);
      };
      r.onchange = function () { changed(); };
    });
    $$(".osr-range input[data-lk]", body).forEach(function (r) {
      r.oninput = function () {
        L[r.dataset.lk] = +r.value;
        r.nextElementSibling.textContent = r.value + (r.dataset.lk === "radius" ? "px" : "%");
        changed(true);
      };
      r.onchange = function () { changed(); };
    });
    $$("[data-o]", body).forEach(function (sl) {
      sl.onchange = function () { if (sl.value) L[sl.dataset.o] = sl.value; else delete L[sl.dataset.o]; changed(); };
    });
    $('[data-x="wall"]', body).onclick = function () {
      pickFile("image/*", function (f) {
        T.toast("Getting the picture ready…");
        shrink(f, 1920, 0.8, 400000).then(function (data) {
          O.setImage("wallpaper", data);
          sampleTone(data);
          var sfx = L.surfaces = L.surfaces || {};
          // first picture: let it show through a little, as Onigiri does
          if (!sfx.sidebar && !sfx.decks && !sfx.widgets) { sfx.sidebar = { opacity: 78, blur: 14 }; sfx.decks = { opacity: 86, blur: 10 }; sfx.widgets = { opacity: 86, blur: 10 }; }
          changed(); remount(); T.toast("Wallpaper set. It shows on your deck list.");
        }, function (e) { T.toast(e.message, "error"); });
      });
    };
    // Sample the picture's darkest and brightest tenth (relative luminance)
    // on a tiny canvas; pages.js turns it into the scrim over the wallpaper.
    function sampleTone(img) {
      var pic = new Image();
      pic.onload = function () {
        try {
          var cv = document.createElement("canvas"); cv.width = cv.height = 24;
          var cx = cv.getContext("2d"); cx.drawImage(pic, 0, 0, 24, 24);
          var px = cx.getImageData(0, 0, 24, 24).data, lum = [];
          var lin = function (/** @type {number} */ v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
          for (var i = 0; i < px.length; i += 4) lum.push(0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]));
          lum.sort(function (a, b) { return a - b; });
          if (O.image("wallpaper") !== img) return;
          O.setImage("wallpaper-tone", JSON.stringify({ n: img.length, lo: lum[57], hi: lum[518] })); // 10th and 90th of 576
          changed(true);
        } catch (e) {}
      };
      pic.src = img;
    }
    // A picture chosen before the scrim existed gets its tone the first time Appearance opens.
    var wallNow = O.image("wallpaper");
    if (wallNow && !(O.cfg().tone)) sampleTone(wallNow);
    var nw = $('[data-x="nowall"]', body);
    if (nw) nw.onclick = function () { O.setImage("wallpaper", ""); changed(); remount(); };
    function applyImportedTheme(/** @type {string} */ raw) {
      var j = JSON.parse(raw);
      if (j && j.kind === "osr-theme" && typeof j.look === "object") {
        s.look = j.look;
      } else if (j && (typeof j.light === "object" || typeof j.dark === "object")) {
        // Also accept native theme JSON shape
        s.look = Object.assign({}, j.look || {}, { light: j.light || {}, dark: j.dark || {}, radius: j.radius, glass: j.glass });
      } else {
        throw new Error("That isn't a theme from this app.");
      }
      changed(); remount(); T.toast("Theme applied.");
    }
    $('[data-x="exportTheme"]', body).onclick = function () {
      var t = JSON.stringify({ kind: "osr-theme", v: 1, look: JSON.parse(JSON.stringify(L)) }, null, 2);
      if (H.download) { H.download("socrates-theme.json", t, "application/json"); return; }
      var blob = new Blob([t], { type: "application/json" }), u = URL.createObjectURL(blob), a = D.createElement("a");
      a.href = u; a.download = "socrates-theme.json"; D.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 5000);
      T.toast("Theme exported.");
    };
    $('[data-x="importTheme"]', body).onclick = function () {
      pickFile(".json,application/json", function (f) {
        f.text().then(function (/** @type {string} */ txt) {
          try { applyImportedTheme(txt); } catch (e) { T.toast(e.message || "That isn't a theme from this app.", "error"); }
        });
      });
    };
    $('[data-x="copy"]', body).onclick = function () {
      var t = JSON.stringify({ kind: "osr-theme", v: 1, look: (function () { var c = JSON.parse(JSON.stringify(L)); return c; })() });
      if (H.copyText) H.copyText("theme.json", t);
      else if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { T.toast("Theme copied."); });
    };
    $('[data-x="paste"]', body).onclick = function () {
      ask("Paste a theme", "Paste the text from Copy theme.", "", "Use this theme", function (v) {
        try { applyImportedTheme(v); }
        catch (e) { T.toast(e.message && /theme/.test(e.message) ? e.message : "That isn't a theme from this app.", "error"); }
      });
    };
    $('[data-x="resetall"]', body).onclick = function () {
      s.look = {}; O.setImage("wallpaper", ""); changed(); remount(); T.toast("Restored the default appearance.");
    };
    function remount() {
      var y = (D.scrollingElement || D.documentElement).scrollTop, main = $("main.osr-tab");
      var sy = main ? main.scrollTop : 0;
      T.mount("appearance", {});
      (D.scrollingElement || D.documentElement).scrollTop = y; if (main) main.scrollTop = sy;
    }
    var OniA = W.OSROnigiri;
    if (OniA && typeof OniA.openSettingsUI === "function") {
      var lookSecs = $$("section.osr-card-panel", body);
      lookSecs.forEach(function (section) {
        var title = section.querySelector("h3");
        if(!title || title.textContent === "Theme")return;
        var fold = D.createElement("details"), summary = D.createElement("summary");
        summary.textContent = title.textContent;
        title.remove(); fold.appendChild(summary);
        while(section.firstChild)fold.appendChild(section.firstChild);
        section.appendChild(fold);
      });
      var PA = W.Promise || Promise;
      PA.resolve().then(function () {
        return OniA.openSettingsUI(body, { initialPage: "appearance", legacyBundles: { appearance: lookSecs }, openPage: openSettingsPage });
      });
    }
  };
  H.copyText = H.copyText || T.copyText;

  // ------------------------------------------------------------ hooks
  var mount = T.mount, refresh = T.refresh;
  T.mount = function (/** @type {string} */ page, args) {
    mount(page, args);
    if ((page === "profile" || page === "appearance") && W.__baSetActive) W.__baSetActive("none");
    chip();
  };
  T.refresh = function () { refresh(); chip(); };
  T.chip = chip;
  T.levelOf = levelOf;
})(window);
