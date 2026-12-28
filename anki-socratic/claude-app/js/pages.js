/* Socratic Review — what Anki's Python side gives Onigiri's pages.
   A port of Onigiri's things_theme builders (deck tree, standing, heatmap,
   weekly chart, reviewer header and ease keys) fed from the offline
   collection, and the page specs view.js turns into a screen. */
(function (G) {
  "use strict";
  var K = G.OSRCore, esc = K.esc;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var O = "oni/";
  // Icon folders as full URLs: the sidebar and deck list put them in a CSS
  // custom property (--rf-side-icon-url), and browsers disagree on whether a
  // relative url() there is read from the page or from the stylesheet that
  // uses it (oni/sidebar.css), so "icons" worked in Chrome only by accident.
  function assetUrl(/** @type {string} */ dir) { try { return new URL(O + dir, G.document.baseURI).href; } catch (e) { return dir; } }

  var DEF = {
    light: { bg: "#eeeeee", inset: "#ffffff", fg: "#212121", subtle: "#5f5f5f", border: "#e0e0e0", accent: "#0077c8", new: "#a3c5e8", learn: "#e8a3a3", review: "#a3e8b8" },
    dark: { bg: "#171717", inset: "#2c2c2c", fg: "#e0e0e0", subtle: "#9e9e9e", border: "#424242", accent: "#0077c8", new: "#68a0d9", learn: "#d96868", review: "#68d98a" }
  };
  var MAP = { bg: "--bg", inset: "--canvas-inset", fg: "--fg", subtle: "--fg-subtle", border: "--border", accent: "--accent-color", new: "--new-count-bubble-bg", learn: "--learn-count-bubble-bg", review: "--review-count-bubble-bg" };
  var HEX = /^#[0-9a-fA-F]{3,8}$|^rgba?\([0-9.,\s%]+\)$/;
  /** @param {any=} fb */ function color(v, fb) { return typeof v === "string" && HEX.test(v.trim()) ? v.trim() : fb; }

  // The user's Onigiri settings (from Anki when linked) or Onigiri's defaults.
  // Answer-button colours of the Things reviewer, per mode.
  var EASE_DEF = { light: { again: "#a63a2b", hard: "#82590f", good: "#2a6646", easy: "#285e8e" }, dark: { again: "#ee8577", hard: "#d4a35d", good: "#79b69b", easy: "#6fa9d8" } };
  var FONTS = {
    poppins: '"Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", -apple-system, BlinkMacSystemFont, sans-serif',
    serif: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'
  };
  // Onigiri's colours (from Anki) with the user's own look on top.
  function cfg(oni, look, image, ext) {
    var c = baseCfg(oni, ext);
    look = look || {};
    c.ease = {}; c.side = {};
    ["light", "dark"].forEach(function (m) {
      var L = look[m] || {}, p = /** @type {Record<string, any>} */ ({});
      for (var k in c[m]) p[k] = c[m][k];
      for (var n in MAP) if (color(L[n])) p[MAP[n]] = L[n];
      c[m] = p;
      c.side[m] = color(L.sidebar) || color(c[m]["--profile-page-bg"]) || "";
      c.ease[m] = {};
      ["again", "hard", "good", "easy"].forEach(function (e) { if (color(L[e])) c.ease[m][e] = L[e]; });
    });
    if (look.active) { var a = /** @type {Record<string, any>} */ ({}); for (var k in c.active) a[k] = c.active[k]; for (k in look.active) if (color(look.active[k])) a[k] = look.active[k]; c.active = a; }
    if (color(look.heatmap)) c.heatmapColor = look.heatmap;
    if (color(look.weekly)) c.weekly = look.weekly;
    if (color(look.progress)) c.progress = look.progress;
    if (look.cardWidth) c.cardWidth = look.cardWidth;
    if (look.fontSize) c.fontSize = look.fontSize;
    c.font = FONTS[look.font] ? look.font : "";
    c.radius = look.radius != null ? Math.max(0, Math.min(24, +look.radius)) : null;
    c.glass = look.glass != null ? Math.max(0, Math.min(100, +look.glass)) : null;
    c.surfaces = look.surfaces || {};
    c.density = look.density;
    var extTt = (ext && ext.things_theme) || {};
    var img = (typeof image === "string" && /^data:image\//.test(image)) ? image
      : (typeof extTt.background_image === "string" && /^data:image\//.test(extTt.background_image) ? extTt.background_image : "");
    c.image = img;
    c.sidebarImage = typeof extTt.sidebar_background_image === "string" && /^data:image\//.test(extTt.sidebar_background_image) ? extTt.sidebar_background_image : "";
    c.reviewerImage = typeof extTt.reviewer_background_image === "string" && /^data:image\//.test(extTt.reviewer_background_image) ? extTt.reviewer_background_image : "";
    return c;
  }
  function baseCfg(oni, ext) {
    oni = oni || {};
    ext = ext || {};
    var tt = Object.assign({}, oni.things_theme || {}, ext.things_theme || {});
    var oniColors = oni.colors || {};
    var extColors = ext.colors || {};
    var light = Object.assign({}, oniColors.light || {}, extColors.light || {});
    var dark = Object.assign({}, oniColors.dark || {}, extColors.dark || {});
    if (tt.background_light) light["--bg"] = tt.background_light;
    if (tt.background_dark) dark["--bg"] = tt.background_dark;
    if (tt.sidebar_background_light) light["--profile-page-bg"] = tt.sidebar_background_light;
    if (tt.sidebar_background_dark) dark["--profile-page-bg"] = tt.sidebar_background_dark;
    var c = {
      theme: (ext.onigiriThemeMode && ext.onigiriThemeMode !== "system") ? ext.onigiriThemeMode : (oni.onigiriThemeMode || ext.onigiriThemeMode || "system"),
      light: light, dark: dark,
      active: tt.active_cards_colors || { new: "#55a8ee", learning: "#ffd33d", relearning: "#eb3f70", young: "#6fc66f", mature: "#78b8b4" },
      heatmapWeeks: Math.max(8, Math.min(260, +tt.heatmap_weeks || 53)),
      heatmapColor: tt.heatmap_color || light["--heatmap-color"], weekly: tt.weekly_reviews_color, progress: tt.progress_color,
      showHeatmap: tt.show_heatmap !== false, showChart: tt.show_review_chart !== false,
      cardWidth: tt.reviewer_card_width || "medium", fontSize: tt.reviewer_font_size || "medium",
      ext: ext,
      opts: {
        assetBase: assetUrl("icons"), cmdk: tt.cmdk !== false, skipOverview: tt.skip_overview != null ? !!tt.skip_overview : true,
        hideWelcomeMessage: !!ext.hideWelcomeMessage,
        hideDeckCounts: !!ext.hideDeckCounts,
        statsTitle: ext.statsTitle || "",
        studyNowText: ext.studyNowText || "",
        deckList: { startup: tt.deck_tree_startup || "remember", dragMove: tt.deck_drag_move !== false, singleHero: false },
        sidebar: { hero: tt.sidebar_hero !== false, heroStat: /^(all|due|new|learn)$/.test(tt.sidebar_hero_stat) ? tt.sidebar_hero_stat : "all",
          ready: false, donut: tt.sidebar_donut !== false, tasks: tt.sidebar_tasks !== false, progress: tt.sidebar_progress !== false,
          collapsed: !!ext.sidebarCollapsed, position: ext.sidebarPosition === "right" ? "right" : "left" },
        reviewer: { clickToReveal: tt.click_to_reveal !== false, pressFeedback: tt.press_feedback !== false, cardStyling: tt.reviewer_card_styling !== false,
          answerButtons: "intervals", progress: tt.show_progress !== false }
      }
    };
    return c;
  }

  function parseHex(h) {
    var m = /^#([0-9a-f]{6}|[0-9a-f]{3})(?:[0-9a-f]{2})?$/i.exec(String(h || "").trim());
    if (!m) return null;
    var s = m[1];
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  }
  function relLum(/** @type {number[]} */ rgb) {
    var c = rgb.map(function (v) { var x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    var ra = parseHex(a), rb = parseHex(b);
    if (!ra || !rb) return 1;
    var la = relLum(ra), lb = relLum(rb);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function pickOnColor(bg, darkInk, /** @type {string} */ lightInk) {
    var dk = parseHex(darkInk) ? darkInk : "#1c1c1e";
    var lt = parseHex(lightInk) ? lightInk : "#ffffff";
    return contrastRatio(bg, dk) > contrastRatio(bg, lt) ? dk : lt;
  }
  // One wallpaper scrim. The paper colour is laid over the picture just thick
  // enough that secondary text clears 4.5:1 against the picture's worst tenth
  // (darkest in light mode, brightest in dark), sampled once per picture
  // (tone: {lo, hi} relative luminance). No sample yet: a safe middle value.
  function scrimFor(paper, ink, worst) {
    var p = parseHex(paper), k = parseHex(ink);
    if (!p || !k || worst == null || !isFinite(worst)) return 45;
    var lk = relLum(k), g = 255 * (worst <= 0.0031308 ? worst * 12.92 : 1.055 * Math.pow(worst, 1 / 2.4) - 0.055);
    for (var a = 0; a <= 92; a += 4) {
      var mix = p.map(function (v) { return v * a / 100 + g * (1 - a / 100); }), lm = relLum(mix);
      if ((Math.max(lm, lk) + 0.05) / (Math.min(lm, lk) + 0.05) >= 4.5) return a;
    }
    return 92;
  }
  function shades(accent, /** @type {number[]} */ bg) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(accent || "") || [0, "6c", "8c", "ff"];
    var r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
    return [0.22, 0.45, 0.72, 1].map(function (q) {
      function h(/** @type {number} */ a, /** @type {number} */ z) { var v = Math.floor(a + (z - a) * q); return (v < 16 ? "0" : "") + v.toString(16); }
      return "#" + h(bg[0], r) + h(bg[1], g) + h(bg[2], b);
    });
  }
  // Card text: the note type's own styling (as AnkiMobile and Anki without
  // Onigiri's card styling show it), or Onigiri's serif, centred style.
  function cardStyle(/** @type {OSRCol} */ col) {
    var st = col.d.settings || {}, oni = st.useOnigiri === false ? null : st.onigiri;
    var extTt = st.onigiriExt && st.onigiriExt.things_theme;
    if (st.cardStyle) return st.cardStyle === "onigiri" ? "onigiri" : "native";
    if (extTt && extTt.reviewer_card_styling != null) return extTt.reviewer_card_styling ? "onigiri" : "native";
    if (oni && oni.reviewer_card_styling != null) return oni.reviewer_card_styling ? "onigiri" : "native";
    return "native";
  }
  /** @type {any} */ var lastStyle;
  function style(c, accentMode) {
    // The images are big data: URLs, and ext is the whole Onigiri settings tree (gallery
    // images included) that renderStyle never reads. Compare those by reference, not by
    // stringifying them on every review.
    var key = JSON.stringify(Object.assign({}, c, { image: undefined, sidebarImage: undefined, reviewerImage: undefined, ext: undefined }));
    if (!lastStyle || lastStyle.key !== key || lastStyle.image !== c.image || lastStyle.side !== c.sidebarImage || lastStyle.rev !== c.reviewerImage || lastStyle.mode !== accentMode)
      lastStyle = { key: key, image: c.image, side: c.sidebarImage, rev: c.reviewerImage, mode: accentMode, css: renderStyle(c, accentMode) };
    return lastStyle.css;
  }
  function renderStyle(c, accentMode) {
    var decl = [];
    ["light", "dark"].forEach(function (mode) {
      var p = c[mode];
      for (var name in MAP) decl.push("--rf-" + mode + "-" + name + ":" + color(p[MAP[name]], DEF[mode][name]) + ";");
      var acc = color(p["--accent-color"], DEF[mode].accent);
      var tok = { new: "--new-count-bubble-bg", learning: "--learn-count-bubble-bg", relearning: "--learn-count-bubble-bg", young: "--review-count-bubble-bg", mature: "--accent-color" };
      for (var a in tok) decl.push("--rf-" + mode + "-active-" + a + ":" + color(c.active[a], color(p[tok[a]], acc)) + ";");
      decl.push("--rf-" + mode + "-heatmap-color:" + color(c.heatmapColor, color(p["--heatmap-color"], acc)) + ";");
      decl.push("--rf-" + mode + "-weekly-reviews-color:" + color(c.weekly, acc) + ";");
      decl.push("--rf-" + mode + "-progress-color:" + color(c.progress, acc) + ";");
    });
    var sf = c.surfaces || {}, wall = sf.wall || {};
    function pct(/** @type {string} */ key, /** @type {number} */ fallback) { return Math.min(100, Math.max(0, wall[key] == null ? fallback : +wall[key] || 0)) + "%"; }
    decl.push("--rf-wall-pos:" + pct("x", 50) + " " + pct("y", 50) + ";");
    decl.push("--rf-wall-size:" + (+wall.zoom > 100 ? Math.min(220, +wall.zoom) + "% auto" : "cover") + ";");
    if (c.density === "compact") decl.push("--rf-row-height:36px!important;--rf-gap:8px!important;");
    if (c.density === "roomy") decl.push("--rf-row-height:52px!important;--rf-gap:18px!important;");
    ["sidebar", "decks", "widgets"].forEach(function (s) {
      var o = sf[s] || {}, op = c.image && o.opacity != null ? Math.max(65, Math.min(100, +o.opacity || 0)) : 100, bl = c.image && o.blur != null ? Math.max(0, Math.min(40, +o.blur)) : 0;
      decl.push("--rf-" + s + "-filter:" + (bl > 0 ? "blur(" + bl + "px)" : "none") + ";");
      decl.push("--rf-" + s + "-opacity:" + op + "%;--rf-" + s + "-blur:" + bl + "px;");
    });
    decl.push("--rf-background-image:" + (c.image ? 'url("' + c.image + '")' : "none") + ";");
    if (c.image) {
      var tone = c.tone || {};
      decl.push("--rf-scrim-light:" + scrimFor(color(c.light["--bg"], DEF.light.bg), color(c.light["--fg-subtle"], DEF.light.subtle), tone.lo) + "%;" +
        "--rf-scrim-dark:" + scrimFor(color(c.dark["--bg"], DEF.dark.bg), color(c.dark["--fg-subtle"], DEF.dark.subtle), tone.hi) + "%;");
    }

    if (c.sidebarImage) decl.push("--rf-sidebar-bg-image:url(\"" + c.sidebarImage + "\");");
    if (c.reviewerImage) decl.push("--rf-reviewer-bg-image:url(\"" + c.reviewerImage + "\");");
    ["light", "dark"].forEach(function (m) { if (c.side && c.side[m]) decl.push("--rf-sidebar-" + m + "-bg:" + c.side[m] + ";"); });
    var dark = accentMode === "dark";
    var accentLight = color(c.light["--accent-color"], "#0077c8"), accentDark = color(c.dark["--accent-color"], "#0077c8");
    var accent = dark ? accentDark : accentLight;
    var lightInk = color(c.light["--fg"], DEF.light.fg);
    var darkInk = color(c.dark["--fg"], DEF.dark.fg);
    var onAccentLight = pickOnColor(color(c.light["--accent-color"], DEF.light.accent), lightInk, "#ffffff");
    var onAccentDark = pickOnColor(color(c.dark["--accent-color"], DEF.dark.accent), lightInk, "#ffffff");
    var onAccent = dark ? onAccentDark : onAccentLight;
    decl.push("--rf-light-on-accent:" + onAccentLight + ";--rf-dark-on-accent:" + onAccentDark + ";"); void onAccent;
    var widths = { narrow: "640px", medium: "780px", wide: "920px", full: "100%" };
    var sizes = { small: "22px", medium: "28px", large: "34px", "x-large": "40px" };
    var scale = { small: "0.85", medium: "1", large: "1.25", "x-large": "1.5" };
    decl.push("--rf-card-max-width:" + (widths[c.cardWidth] || "780px") + ";--rf-card-font-size:" + (sizes[c.fontSize] || "28px") + ";--rf-chrome-scale:" + (scale[c.fontSize] || "1") + ";");
    var hm = color(c.heatmapColor, accent);
    var d = shades(color(c.heatmapColor, color(c.dark["--accent-color"], "#0077c8")), [12, 14, 22]);
    var l = shades(color(c.heatmapColor, color(c.light["--accent-color"], "#0077c8")), [246, 243, 236]);
    function lv(/** @type {string[]} */ s) { return "--rf-hm-l1:" + s[0] + "!important;--rf-hm-l2:" + s[1] + "!important;--rf-hm-l3:" + s[2] + "!important;--rf-hm-l4:" + s[3] + "!important;"; }
    void hm;
    // the user's answer-button colours and font beat the stylesheets' own
    function ez(/** @type {string} */ m) { var e = (c.ease || {})[m] || {}, o = ""; for (var k in e) o += "--rf-" + k + ":" + e[k] + "!important;"; return o; }
    var eDark = ez("dark"), eLight = ez("light"), extra = "";
    if (eDark) extra += ':root,:root[data-rf-theme="dark"],:root.night-mode{' + eDark + "}" + '@media (prefers-color-scheme:dark){:root:not([data-rf-theme="light"]){' + eDark + "}}";
    if (eLight) extra += ':root[data-rf-theme="light"]{' + eLight + "}" + '@media (prefers-color-scheme:light){:root:not([data-rf-theme="dark"]){' + eLight + "}}";
    if (c.font) extra += ":root{--rf-sans:" + FONTS[c.font] + "!important;--rf-serif:" + FONTS[c.font] + "!important;--rf-ui-font:" + FONTS[c.font] + "}";
    if (c.radius != null) {
      decl.push("--rf-radius:" + c.radius + "px;");
      // html-prefixed: this sheet can come before the app's own (adopted sheets go last)
      extra += "html .osr-card-panel,html .osr-dialog,html .osr-modal>div,html .osr-btn{border-radius:" + c.radius + "px}";
    }
    if (c.glass != null && c.glass > 0) {
      var gb = Math.round(c.glass * 0.24), go = Math.round(100 - c.glass * 0.35);
      decl.push("--rf-glass-blur:" + gb + "px;--rf-glass-opacity:" + go + "%;");
      extra += "html .osr-card-panel{backdrop-filter:blur(" + gb + "px);-webkit-backdrop-filter:blur(" + gb + "px);background-color:color-mix(in srgb,var(--canvas-inset,var(--rf-paper,#fff)) " + go + "%,transparent)!important}";
    }
    // The accent and the ink on it follow the theme actually showing. In System mode
    // (accentMode null) that's the media query's, so it mustn't be pinned on body.
    var pick = function (m) { return "--rf-accent:" + (m === "dark" ? accentDark : accentLight) + ";--rf-on-accent:" + (m === "dark" ? onAccentDark : onAccentLight) + ";"; };
    var fixed = accentMode === "dark" || accentMode === "light";
    return "html:not(.osr-ready) body{opacity:0}" + extra +
      ":root,.night-mode,body{" + decl.join("") + "}" +
      (fixed ? ":root,.night-mode,body{" + pick(accentMode) + "}" :
        ':root,:root[data-rf-theme="dark"],.night-mode,:root[data-rf-theme="dark"] body{' + pick("dark") + "}" +
        ':root[data-rf-theme="light"],:root[data-rf-theme="light"] body{' + pick("light") + "}" +
        '@media (prefers-color-scheme:light){:root:not([data-rf-theme="dark"]),:root:not([data-rf-theme="dark"]) body{' + pick("light") + "}}") +
      ':root,:root[data-rf-theme="dark"]{' + lv(d) + "}" +
      ':root[data-rf-theme="light"]{' + lv(l) + "}" +
      '@media (prefers-color-scheme:light){:root:not([data-rf-theme="dark"]){' + lv(l) + "}}";
  }

  // ------------------------------------------------------------ payloads
  function streak(counts, t) {
    var s = 0, p = counts[t] > 0 ? t : t - 1;
    while (counts[p] > 0) { s++; p--; }
    return s;
  }
  function deckTree(/** @type {OSRCol} */ col, current) {
    var tc = col.treeCounts(), prev = col._rows, conf = col.d.conf;
    if (prev && prev.tc === tc && prev.view === col.viewGen && prev.current === current && prev.shown === conf.showHiddenDecks) return prev.rows;
    var doneToday = col.revToday().byDeck;
    /** @type {any[]} */ var rows = [], hid = col.hiddenDeckIds(), showHid = !!col.d.conf.showHiddenDecks;
    col.decksSorted().forEach(function (/** @type {OSRDeck} */ dk) {
      if (hid[dk.id] && !showHid) return;
      var parts = dk.name.split("::"), n = tc[dk.id] || { new: 0, learn: 0, review: 0 };
      var done = 0, sub = col.subtreeIds(dk.id);
      for (var k in sub) done += doneToday[k] || 0;
      if (dk.id === 1 && dk.name === "Default" && col.d.decks.length > 1 && !col.children(dk.id, true).length && !col.d.cards.some(function (/** @type {OSRCard} */ c) { return c.did === 1; })) return;
      rows.push({ did: dk.id, name: parts[parts.length - 1], path: dk.name, depth: parts.length - 1,
        new: n.new, learn: n.learn, review: n.review, done: done, current: dk.id === current, filtered: !!dk.dyn, hidden: !!hid[dk.id],
        collapsed: !!(col.d.conf.collapsed || {})[dk.id] && col.children(dk.id).length > 0 });
    });
    col._rows = { tc: tc, view: col.viewGen, current: current, shown: conf.showHiddenDecks, rows: rows };
    return rows;
  }
  function standing(/** @type {OSRCol} */ col, c) {
    var hs = c.opts.sidebar.heroStat, tc = col.treeCounts(), prev = col._standing;
    if (prev && prev.tc === tc && prev.hs === hs) return prev.data;
    var byDay = col.reviewsByDay(), t = K.today(), tree = deckTree(col, col.d.conf.curDeck), n = 0, l = 0, r = 0;
    tree.forEach(function (x) { if (x.depth === 0 && !x.hidden) { n += x.new; l += x.learn; r += x.review; } });
    var rt = col.revToday(), total = 0;
    for (var k in byDay) total += byDay[k];
    col._standing = { tc: tc, hs: hs };
    var readyTotal = r + n + l;
    return col._standing.data = {
      streak: streak(byDay, t), all: readyTotal, dueTotal: readyTotal, due: r, new: n, learn: l,
      heroValue: { all: readyTotal, due: r, new: n, learn: l }[hs],
      heroLabel: { all: "To study today", due: "Due today", new: "New today", learn: "Learning today" }[hs],
      today: byDay[t] || 0, todayMin: Math.floor(rt.ms / 60000), total: total, singleDeck: false,
      last7: [6, 5, 4, 3, 2, 1, 0].map(function (i) { return (byDay[t - i] || 0) > 0; }),
      last14: [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(function (i) { return byDay[t - i] || 0; }),
      states: col.stateCounts()
    };
  }
  function levelFn(counts) {
    var nz = Object.keys(counts).map(function (k) { return counts[k]; }).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    if (!nz.length) return function () { return 0; };
    var uniq = nz.filter(function (v, i) { return i === 0 || nz[i - 1] !== v; });
    if (uniq.length <= 4) return function (n) { var i = uniq.indexOf(n); return n > 0 && i >= 0 ? i + 1 : 0; };
    function pct(/** @type {number} */ p) { return nz[Math.max(0, Math.min(nz.length - 1, Math.round(p * (nz.length - 1))))]; }
    var peak = nz[nz.length - 1], med = pct(0.5) || 1, p95 = pct(0.95) || 1, skew = peak / med, out = peak / p95;
    if (out > 3 && nz.length >= 8) { var q1 = pct(0.25), q2 = pct(0.5), q3 = pct(0.75);
      return function (n) { return n <= 0 ? 0 : n <= q1 ? 1 : n <= q2 ? 2 : n <= q3 ? 3 : 4; }; }
    if (skew > 10) { var lp = Math.log1p(peak) || 1; return function (n) { return n <= 0 ? 0 : Math.min(4, 1 + Math.floor(Math.log1p(n) * 4 / lp)); }; }
    if (skew > 3) { var sp = Math.sqrt(peak) || 1; return function (n) { return n <= 0 ? 0 : Math.min(4, 1 + Math.floor(Math.sqrt(n) * 4 / sp)); }; }
    return function (/** @type {number} */ n) { return n <= 0 ? 0 : Math.min(4, 1 + Math.floor(n * 4 / (peak + 0.0001))); };
  }
  function dateOf(/** @type {number} */ idx, t) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (t - idx)); return d; }
  function dow(/** @type {number} */ idx, t) { return dateOf(idx, t).getDay(); }
  function heatmap(/** @type {OSRCol} */ col, weeks) {
    var counts = col.reviewsByDay(), t = K.today(), start = t - (weeks * 7 - 1);
    var gs = start - dow(start, t), vis = /** @type {Record<string, any>} */ ({}), nz = [];
    for (var k in counts) if (+k >= start && +k <= t) { vis[k] = counts[k]; if (counts[k] > 0) nz.push(counts[k]); }
    var peak = nz.length ? Math.max.apply(null, nz) : 1, level = levelFn(vis);
    var cols = Math.floor((t - gs) / 7) + 1, cells = [], spans = [], prev = null;
    for (var w = 0; w < cols; w++) {
      var cd = dateOf(gs + w * 7, t);
      if (cd.getMonth() !== prev) { spans.push([MONTHS[cd.getMonth()], 1]); prev = cd.getMonth(); } else spans[spans.length - 1][1]++;
      var cc = [];
      for (var r = 0; r < 7; r++) {
        var idx = gs + w * 7 + r;
        if (idx < start || idx > t) { cc.push('<div class="rf-hm-cell rf-hm-empty"></div>'); continue; }
        var n = counts[idx] || 0, d = dateOf(idx, t);
        var human = WD[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
        var rel = idx === t ? "today" : idx === t - 1 ? "yesterday" : "";
        cc.push('<div class="rf-hm-cell rf-hm-l' + level(n) + '" data-count="' + n + '" data-human="' + human + '" data-rel="' + rel + '" data-peak="' + (n === peak && peak >= 8 ? 1 : 0) + '"></div>');
      }
      cells.push('<div class="rf-hm-col">' + cc.join("") + "</div>");
    }
    var total = 0; for (k in vis) total += vis[k];
    return '<div class="rf-heatmap"><div class="rf-hm-head"><span class="rf-hm-title">Review activity</span>' +
      '<span class="rf-hm-stats"><b>' + (counts[t] || 0) + "</b> today &nbsp;·&nbsp; " + streak(counts, t) + " day streak &nbsp;·&nbsp; " +
      total.toLocaleString() + " reviews in " + weeks + " weeks</span></div>" +
      '<div class="rf-hm-body"><div class="rf-hm-wds"><span class="rf-hm-mon-spacer"></span>' +
      [0, 1, 2, 3, 4, 5, 6].map(function (i) { return '<span class="rf-hm-wd">' + (i % 2 ? WD[i] : "") + "</span>"; }).join("") +
      '</div><div class="rf-hm-scroll"><div class="rf-hm-months">' +
      spans.map(function (s) { return '<span class="rf-hm-mon" style="width:' + s[1] * 14 + 'px">' + (s[1] >= 2 ? "<span>" + s[0] + "</span>" : "") + "</span>"; }).join("") +
      '</div><div class="rf-hm-grid">' + cells.join("") + "</div></div></div></div>";
  }
  function weeklyChart(/** @type {OSRCol} */ col, /** @type {number} */ days) {
    var counts = col.reviewsByDay(), t = K.today(), start = t - (days - 1), gs = start - dow(start, t);
    var cols = Math.floor((t - gs) / 7) + 1, weekly = [];
    for (var c = 0; c < cols; c++) {
      var s = 0; for (var i = gs + c * 7; i < gs + c * 7 + 7; i++) if (i >= start && i <= t) s += counts[i] || 0;
      weekly.push(s);
    }
    var total = weekly.reduce(function (a, b) { return a + b; }, 0), L = 12, R = 628, T = 22, B = 116;
    var peak = Math.max.apply(null, weekly.concat([0])) || 1;
    var pts = weekly.map(function (v, i) { return [L + (R - L) * (i / Math.max(1, weekly.length - 1)), B - (B - T) * (v / peak)]; });
    if (!pts.length) pts = [[L, B], [R, B]];
    var line = pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ");
    var area = line + " L" + pts[pts.length - 1][0].toFixed(1) + "," + B.toFixed(1) + " L" + pts[0][0].toFixed(1) + "," + B.toFixed(1) + " Z";
    // A year back starts in the same month it ends: the first label says
    // which year, the last one says "Today".
    function sd(/** @type {number} */ idx) { var d = dateOf(idx, t); return idx === t ? "Today" : MONTHS[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== dateOf(t, t).getFullYear() ? ", " + d.getFullYear() : ""); }
    return '<section class="ba-review-chart" aria-label="Weekly review counts over the last ' + days + ' days">' +
      '<div class="ba-analytics-head"><span>Weekly reviews</span><strong>' + total.toLocaleString() + "<small> total</small></strong></div>" +
      (total ? "" : '<div class="osr-chart-hint">Study a card to start your weekly chart.</div>') +
      '<svg class="ba-review-chart-svg" viewBox="0 0 640 150" preserveAspectRatio="none" aria-hidden="true">' +
      '<line x1="12" y1="22" x2="628" y2="22" class="ba-chart-grid" /><line x1="12" y1="69" x2="628" y2="69" class="ba-chart-grid" />' +
      '<line x1="12" y1="116" x2="628" y2="116" class="ba-chart-grid" /><path d="' + area + '" class="ba-chart-area" /><path d="' + line + '" class="ba-chart-line" /></svg>' +
      '<div class="ba-chart-labels"><span>' + sd(start) + "</span><span>" + sd(start + Math.floor((days - 1) / 2)) + "</span><span>" + sd(t) + "</span></div></section>";
  }
  function practice(/** @type {OSRCol} */ col, c) {
    var parts = [];
    if (c.showChart) parts.push(weeklyChart(col, c.heatmapWeeks * 7));
    if (c.showHeatmap) parts.push('<section class="ba-heatmap-card">' + heatmap(col, c.heatmapWeeks) + "</section>");
    return parts.length ? '<section class="ba-practice"><div class="ba-analytics' + (parts.length === 1 ? " is-single" : "") + '">' + parts.join("") + "</div></section>" : "";
  }

  // ------------------------------------------------------------ reviewer
  // Icons come from oni/icons.js (one Lucide set); looked up when a page is
  // built, since the build also loads this file without a window.
  function ico(/** @type {string} */ n) { return G.OSRIcon ? G.OSRIcon(n) : ""; }
  function reviewerHead(/** @type {string} */ name, counts) {
    var segs = name.split("::").filter(Boolean), leaf = esc(segs[segs.length - 1] || "Studying");
    return '<header class="ba-rv-head"><div class="ba-rv-head-left">' +
      '<button class="ba-rv-back" type="button" data-do="ba:decks" title="Back to decks (Esc)" aria-label="Back to decks">‹</button>' +
      '<span class="ba-rv-deck" title="' + esc(name) + '"><span class="ba-rv-deck-leaf">' + leaf + "</span></span></div>" +
      '<div class="ba-rv-head-right"><span class="ba-rv-counts">' +
      '<span class="ba-rv-count ba-rv-c-new" title="New cards still to study"><b id="ba-rv-c-new">' + counts.new + "</b><i>new</i></span>" +
      '<span class="ba-rv-count ba-rv-c-learn" title="Cards in learning"><b id="ba-rv-c-learn">' + counts.learn + "</b><i>learning</i></span>" +
      '<span class="ba-rv-count ba-rv-c-due" title="Review cards due today"><b id="ba-rv-c-due">' + counts.review + "</b><i>due</i></span></span>" +
      '<button class="ba-rv-icon-btn osr-tutor-btn" type="button" data-do="osr:tutor" title="Ask the tutor (T)" aria-label="Ask the tutor">' + ico("message-circle") + "</button>" +
      '<button class="ba-rv-icon-btn ba-rv-hide" type="button" data-do="hide" title="Hide this card (H)" aria-label="Hide this card" aria-haspopup="menu">' + ico("eye-off") + "</button>" +
      '<button class="ba-rv-icon-btn" type="button" data-do="edit" title="Edit card (E)" aria-label="Edit card">' + ico("pencil") + "</button>" +
      '<button class="ba-rv-icon-btn" type="button" data-do="more" title="More options (M)" aria-label="More options">' + ico("ellipsis") + "</button></div></header>";
  }
  var EASE = '<div class="ba-rv-ease" role="group" aria-label="Rate this card" hidden>' + [1, 2, 3, 4].map(function (e) {
    return '<button class="ba-rv-ease-key ba-rv-ease-' + e + '" type="button" data-do="ease' + e + '" data-ease="' + e + '" data-word="' + ["", "Again", "Hard", "Good", "Easy"][e] + '" aria-label="' + ["", "Again", "Hard", "Good", "Easy"][e] + '"><span class="ba-rv-ease-int" data-ease-slot="' + e + '"></span></button>';
  }).join("") + "</div>";

  // ------------------------------------------------------------ specs
  var BASE_CSS = [O + "tokens.css"], OSR_CSS = "css/osr.css";
  // Each kind of page's stylesheets and scripts. The published build bundles
  // each script list into one file (build.mjs); the sources load as listed.
  // tabs.js is what every screen shares; each tabs-*.js is one screen's code,
  // so Review doesn't parse Browse, Stats or Settings, and Congrats only tabs.js.
  var ASSETS = {
    home: { css: BASE_CSS.concat([O + "theme.css", O + "cmdk.css", O + "heatmap.css", O + "decklist.css", O + "sidebar.css", O + "deckopts.css", O + "notifications.css", OSR_CSS, "css/exam.css"]),
      js: [O + "cmdk.js", O + "heatmap.js", O + "decklist.js", O + "homedeck.js", O + "homefilter.js", O + "sidebar.js", O + "deckopts.js", "js/tabs.js", "js/voice.js", "js/speech.js", "js/natural_voice.js", "js/tabs-editor.js", "js/tabs-add.js", "js/tabs-browse.js", "js/tabs-stats.js", "js/tabs-import.js", "js/tabs-settings.js", "js/apkg.js", "js/tabsx.js", "js/look.js", "js/features.js", "js/progress.js", "js/notebook.js", "js/exam.js", "js/sandbox.js", "js/on_device.js", "js/transcribe.js", "js/meaning.js"] },
    tab: { css: BASE_CSS.concat([O + "theme.css", O + "cmdk.css", O + "sidebar.css", O + "deckopts.css", O + "decklist.css", O + "notifications.css", OSR_CSS, "css/exam.css"]),
      js: [O + "cmdk.js", O + "decklist.js", O + "sidebar.js", O + "deckopts.js", "js/tabs.js", "js/voice.js", "js/speech.js", "js/natural_voice.js", "js/tabs-editor.js", "js/tabs-add.js", "js/tabs-browse.js", "js/tabs-stats.js", "js/tabs-import.js", "js/tabs-settings.js", "js/apkg.js", "js/tabsx.js", "js/look.js", "js/features.js", "js/progress.js", "js/notebook.js", "js/exam.js", "js/sandbox.js", "js/on_device.js", "js/transcribe.js", "js/meaning.js"] },
    review: { css: BASE_CSS.concat([O + "theme.css", O + "cmdk.css", O + "reviewer.css", O + "notifications.css", O + "reviewer_extras.css", OSR_CSS]),
      js: [O + "cmdk.js", O + "reviewer.js", O + "reviewer_extras.js", "js/tabs.js", "js/voice.js", "js/speech.js", "js/natural_voice.js", "js/tabs-editor.js", "js/on_device.js", "js/meaning.js", "js/offline_tutor.js", "js/tabs-review.js", "js/tabsx.js", "js/look.js", "js/features.js"] },
    congrats: { css: BASE_CSS.concat([O + "theme.css", O + "sidebar.css", O + "deckopts.css", O + "decklist.css", O + "congrats.css", O + "cmdk.css", O + "notifications.css", OSR_CSS]),
      js: [O + "cmdk.js", O + "sidebar.js", O + "deckopts.js", O + "decklist.js", O + "congrats.js", "js/tabs.js", "js/apkg.js", "js/tabsx.js", "js/look.js", "js/features.js"] }
  };
  Object.keys(ASSETS).forEach(function (key) { ASSETS[key].css.push("css/things.css"); });
  function home(/** @type {OSRCol} */ col, c, theme) {
    return {
      page: "home", theme: theme, bg: c.image ? "image" : "", style: style(c, theme), css: ASSETS.home.css, js: ASSETS.home.js,
      globals: { __baDeckIconBase: assetUrl("deck-icons"), __baOpts: c.opts, __baDeckTree: deckTree(col, col.d.conf.curDeck), __baStandingData: standing(col, c), __baTasksData: col.d.tasks,
        __baHiddenDecks: { n: Object.keys(col.d.conf.hiddenDecks || {}).filter(function (k) { return col.d.conf.hiddenDecks[k] && col.deck[k]; }).length, shown: !!col.d.conf.showHiddenDecks } },
      bodyClass: "deckbrowser",
      body: '<center class="ba-home ba-multi"><table id="decktree" cellspacing="0" cellpadding="3"></table>' + practice(col, c) + "</center>"
    };
  }
  // Add, Browse, Stats and Settings sit beside the sidebar,
  // as Onigiri embeds Anki's own windows as tabs.
  function tab(/** @type {OSRCol} */ col, c, theme, /** @type {string} */ name, args) {
    return {
      page: "tab", tab: name, args: args || {}, theme: theme, style: style(c, theme), css: ASSETS.tab.css, js: ASSETS.tab.js,
      globals: { __baDeckIconBase: assetUrl("deck-icons"), __baOpts: c.opts, __baDeckTree: deckTree(col, col.d.conf.curDeck), __baStandingData: standing(col, c), __baTasksData: col.d.tasks },
      bodyClass: "deckbrowser osr-tab-page",
      body: '<main class="osr-tab" data-tab="' + esc(name) + '"></main>'
    };
  }
  function reviewer(/** @type {OSRCol} */ col, c, theme, deckName, counts) {
    return {
      page: "review", cardStyle: cardStyle(col), theme: theme, style: style(c, theme), css: ASSETS.review.css, js: ASSETS.review.js,
      globals: { __baOpts: c.opts },
      bodyClass: "card card1",
      body: reviewerHead(deckName, counts) + '<div id="_mark" hidden>&#x2605;</div><div id="_flag" hidden>&#x2691;</div><div id="qa"></div>' + EASE +
        '<button type="button" class="osr-show" data-do="ans">Show answer</button>' +
        '<section class="osr-tutor" id="osr-tutor" hidden></section>'
    };
  }
  function congrats(/** @type {OSRCol} */ col, c, theme, /** @type {OSRDid} */ did) {
    var tree = deckTree(col, did), ids = col.subtreeIds(did), t = K.today();
    var st = { thisDeck: 0, timeSec: 0, breakdown: { again: 0, hard: 0, good: 0, easy: 0 } };
    col.d.revlog.forEach(function (r) {
      var cd = col.card[r.cid]; if (!cd || !ids[cd.did] || K.dayKey(r.id) !== t) return;
      st.thisDeck++; st.timeSec += (r.time || 0) / 1000; st.breakdown[["", "again", "hard", "good", "easy"][r.ease]]++;
    });
    var others = tree.filter(function (x) { return !ids[x.did] && x.new + x.learn + x.review > 0; }).map(function (x) {
      return { did: x.did, name: x.name, depth: x.depth, new: x.new, learn: x.learn, review: x.review, collapsed: false };
    });
    var name = ((col.deck[did] || {}).name || "this deck").split("::").pop();
    return {
      page: "congrats", theme: theme, bg: c.image ? "image" : "", style: style(c, theme), css: ASSETS.congrats.css, js: ASSETS.congrats.js,
      globals: { __baDeckIconBase: assetUrl("deck-icons"), __baOpts: c.opts, __baStandingData: standing(col, c), __baDeckTree: tree, __baTasksData: col.d.tasks,
        __baCongratsData: { deckId: did, deckName: name, congratsMessage: (c.ext && c.ext.congratsMessage) || "", thisDeck: st.thisDeck, todayTotal: col.revToday().n, timeSec: Math.round(st.timeSec), breakdown: st.breakdown, otherDecks: others } },
      bodyClass: "osr-congrats",
      body: '<div class="congrats"></div>'
    };
  }

  // What the home page loads, fetched while the collection is still opening.
  var WARM = { page: "home", css: ASSETS.home.css, js: ["oni/localization.js"].concat(ASSETS.home.js),
    fonts: [O + "fonts/poppins/Poppins-Regular.woff2", O + "fonts/poppins/Poppins-Bold.woff2", O + "fonts/poppins/Poppins-Medium.woff2"] };
  G.OSRPages = { warm: WARM, assets: ASSETS, cfg: cfg, DEF: DEF, MAP: MAP, EASE_DEF: EASE_DEF, FONTS: FONTS, home: home, tab: tab, reviewer: reviewer, congrats: congrats, deckTree: deckTree, standing: standing, style: style };
})(window);
