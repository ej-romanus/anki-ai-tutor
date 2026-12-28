/* Socratic Review — the Progress dashboard: streak and study calendar,
   accuracy per deck and topic (drill into a deck for its topics), the
   reviews coming up, and the mistakes waiting to be fixed. It is the first
   view of Statistics; "Details" keeps the full stats. Reads only the local
   collection (review log and tutor log): no sync or AnkiMCP calls.
   Runs in each tab screen after tabs.js. */
(function (W) {
  "use strict";
  var O = W.OSR, T = W.OSRTabs; if (!O || !T || !T._ || !T._.charts) return;
  var K = O.K, esc = K.esc, D = W.document, H = T._, CH = H.charts, TABS = H.TABS;
  var $ = H.$, $$ = H.$$, plural = H.plural;
  var col = function () { return /** @type {OSRCol} */ (O.col); };
  var DAY = 864e5, WINDOW = 30;
  var pv = { view: "progress", path: "", all: false };
  var details = TABS.stats;

  TABS.stats = function (/** @type {HTMLElement} */ body, args, tools) {
    if (args && args.view) pv.view = args.view;
    if (pv.view === "details") {
      details(body, args, tools);
      tools.insertBefore(switcher(), tools.firstChild);
      return;
    }
    tools.innerHTML = "";
    tools.appendChild(switcher());
    if (pv.view === "notebook" && T.mistakeNotebook) { T.mistakeNotebook(body, args || {}); return; }
    render(body);
  };
  function switcher() {
    var s = D.createElement("div");
    s.className = "osr-seg osr-pg-switch";
    s.setAttribute("role", "group"); s.setAttribute("aria-label", "Statistics view");
    s.innerHTML = [["progress", "Progress"], ["notebook", "Mistakes"], ["details", "Details"]].filter(function (v) { return v[0] !== "notebook" || T.mistakeNotebook; }).map(function (v) {
      return '<button type="button" data-pv="' + v[0] + '"' + (pv.view === v[0] ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + ">" + v[1] + "</button>";
    }).join("");
    $$("[data-pv]", s).forEach(function (b) { b.onclick = function () { if (pv.view === b.dataset.pv) return; pv.view = b.dataset.pv; T.mount("stats", {}); }; });
    return s;
  }

  // ------------------------------------------------------------ data
  function isReview(r) { return r.type === 1 || r.type === 3; } // answers on learned cards
  function pct(ok, /** @type {number} */ n) { return n ? Math.round(ok * 100 / n) : null; }
  function deckOf(C, /** @type {OSRCard} */ c) { return C.deck[c.odid || c.did]; }

  function gather() {
    var C = col(), t = K.today(), hid = C.hiddenDeckIds ? C.hiddenDeckIds() : {};
    var path = pv.path && Object.keys(C.deck).some(function (k) { return C.deck[k].name === pv.path; }) ? pv.path : "";
    pv.path = path;
    var depth = path ? path.split("::").length : 0, groups = /** @type {Record<string, any>} */ ({}), hiddenN = 0;
    function groupOf(c) {
      var dk = deckOf(C, c); if (!dk) return null;
      if (hid[dk.id]) return null;
      var n = dk.name;
      if (path && n !== path && n.indexOf(path + "::") !== 0) return null;
      var seg = n.split("::"), key = seg.slice(0, Math.min(seg.length, depth + 1)).join("::");
      return groups[key] || (groups[key] = { key: key, name: seg[Math.min(seg.length, depth + 1) - 1], kids: false, cards: 0, cur: [0, 0], prev: [0, 0], due7: 0, fix: 0, own: key === n && key === path });
    }
    Object.keys(hid).forEach(function () { hiddenN++; });
    var stats = C.summaryCached() || (C._summary = K.summary(C.summaryInput()));
    Object.keys(stats.decks).forEach(function (did) {
      var g = groupOf({ did: did }); if (!g) return;
      var b = stats.decks[did];
      g.cards += b.cards; g.due7 += b.due7;
      if (C.deck[did].name.split("::").length > depth + 1) g.kids = true;
      ["cur", "prev"].forEach(function (key) { g[key][0] += b[key][0]; g[key][1] += b[key][1]; });
    });
    var mistakes = stats.mistakes || (stats.mistakes = O.mistakes ? O.mistakes({}) : []);
    mistakes.forEach(function (m) { var c = C.card[m.cid], g = c && groupOf(c); if (g) g.fix++; });
    var list = Object.keys(groups).map(function (k) { return groups[k]; });
    list.forEach(function (g) {
      g.acc = pct(g.cur[1], g.cur[0]); g.accPrev = pct(g.prev[1], g.prev[0]);
      g.did = (C.deckByName[g.key.toLowerCase()] || {}).id;
    });
    // weakest first; decks with no reviews in the window go last, by size
    list.sort(function (a, b) {
      if ((a.acc == null) !== (b.acc == null)) return a.acc == null ? 1 : -1;
      if (a.acc == null) return b.cards - a.cards;
      return (a.acc - b.acc) || (b.cur[0] - a.cur[0]);
    });
    return { C: C, t: t, path: path, groups: list, all: stats.all, week: stats.week,
      secs: stats.msN ? stats.msSum / stats.msN / 1000 : 8, fut: stats.fut, overdue: stats.overdue, mistakes: mistakes, hiddenN: hiddenN, hid: hid };
  }

  // ------------------------------------------------------------ view
  function render(body) {
    css();
    var C = col();
    if (!C.summaryCached() && O.jobs && C.d.cards.length + C.d.revlog.length > 4000) {
      var input = C.summaryInput(), token = body._request = {};
      body.innerHTML = '<p class="dim" role="status">Updating progress…</p>';
      O.jobs.task("summary", input, function () { return K.summary(C.summaryInput()); }).then(function (result) {
        if (col() !== C || body._request !== token || pv.view !== "progress") return;
        C._summary = result; render(body);
      });
      return;
    }
    var d = gather(), hb = CH.habit(d.C), html = "";
    if (!C.d.revlog.length) html += '<section class="osr-card-panel osr-pg-start"><h3>Start tracking progress</h3><p class="dim">Your first review will fill in the calendar. Accuracy compares the last 30 days with the previous 30.</p><button class="osr-btn primary" data-start>' + (C.d.cards.length ? "Choose a deck" : "Add a card") + '</button></section>';
    else html += hero(d, hb);
    html += calendar(d, hb);
    var hasFix = !!(C.d.revlog.length || d.mistakes.length);
    if (hasFix) html += mistakesPanel(d);
    html += decksPanel(d);
    html += forecastPanel(d);
    // without the mistakes panel the calendar and forecast share the row, not leave half the page empty
    body.innerHTML = '<div class="osr-pg' + (hasFix ? "" : " nofix") + '">' + html + "</div>";
    var start = $("[data-start]", body);
    if (start) start.onclick = function () { O.go(C.d.cards.length ? "home" : "add", {}); };
    CH.wireCharts(body);
    wire(body, d);
    O.studyLab.progress(body);
  }

  function trend(cur, prev) {
    if (cur == null || prev == null) return "";
    var dlt = cur - prev;
    if (Math.abs(dlt) < 1) return '<span class="osr-pg-trend flat">no change</span>';
    return '<span class="osr-pg-trend ' + (dlt > 0 ? "up" : "down") + '"><span aria-hidden="true">' + (dlt > 0 ? "▲" : "▼") + "</span> " + Math.abs(dlt) + " pts</span>";
  }

  function hero(d, hb) {
    var retTotal = d.all.cur[0] || 0;
    var acc = pct(d.all.cur[1], retTotal), accPrev = pct(d.all.prev[1], d.all.prev[0]);
    var goalPct = hb.today / hb.goal, done = hb.today >= hb.goal;
    var accNote = acc == null
      ? (d.week.n || d.C.d.revlog.length ? "Needs review-stage cards (learning attempts excluded)" : "No retention reviews in " + WINDOW + " days")
      : retTotal < 5
        ? "Low data (" + plural(retTotal, "retention review") + ")"
        : "Last " + WINDOW + " days " + trend(acc, accPrev);
    return '<section class="osr-card-panel osr-pg-hero" aria-label="Summary">' +
      '<div class="osr-pg-stat osr-pg-streak"><span class="osr-pg-k">Streak</span><b>' + hb.cur.toLocaleString() + '<small> day' + (hb.cur === 1 ? "" : "s") + "</small></b>" +
        '<span class="osr-pg-s">' + (hb.atRisk ? "Study today to keep it" : hb.cur && hb.cur >= hb.best ? "Your best yet" : "Best " + hb.best.toLocaleString()) + "</span></div>" +
      '<div class="osr-pg-stat osr-pg-goal"><div class="osr-pg-ring">' + CH.ring(goalPct, 52) + "<i>" + (done ? "✓" : Math.round(Math.min(1, goalPct) * 100) + "%") + '</i></div><div><span class="osr-pg-k">Today</span><b>' + hb.today.toLocaleString() + "<small> / " + hb.goal + "</small></b>" +
        '<span class="osr-pg-s">' + (done ? "Daily goal reached" : (hb.goal - hb.today) + " attempts to goal") + "</span></div></div>" +
      '<div class="osr-pg-stat"><span class="osr-pg-k">Retention accuracy</span><b>' + (acc == null ? "—" : acc + "<small>%</small>") + "</b>" +
        '<span class="osr-pg-s">' + accNote + "</span></div>" +
      '<div class="osr-pg-stat"><span class="osr-pg-k">This week</span><b>' + d.week.n.toLocaleString() + "<small> study attempts</small></b>" +
        '<span class="osr-pg-s">' + fmtMin(d.week.ms) + " studying</span></div>" +
      "</section>";
  }
  function fmtMin(/** @type {number} */ ms) { var m = ms / 60000; return m < 1 ? (ms ? "under a minute" : "no time") : m < 90 ? Math.round(m) + " min" : (m / 60).toFixed(1) + " h"; }

  // Study calendar: the last 20 weeks, one square a day, darker = more reviews.
  // Days are study days (they start at Anki's rollover hour), so dates come
  // from the day key, not the clock.
  function calendar(d, hb) {
    var weeks = 20, t = d.t, by = hb.by, today = new Date(Date.now() - ((K.clock && K.clock.rollover) || 0) * 3600000);
    var dow = K.weekday(t); // Monday first
    var start = t - dow - (weeks - 1) * 7, i, /** @type {any[]} */ vals = [];
    for (i = start; i <= t; i++) if (by[i] > 0) vals.push(by[i]);
    // four shades by quartile of the days you studied, so a heavy week doesn't flatten the rest
    vals.sort(function (a, b) { return a - b; });
    var q = [0.25, 0.5, 0.75].map(function (f) { return vals.length ? vals[Math.min(vals.length - 1, Math.floor(f * vals.length))] : 0; });
    var cell = 12, gap = 3, Wd = weeks * (cell + gap) - gap, Hh = 7 * (cell + gap) - gap, marks = "", studied = 0;
    for (i = start; i <= t; i++) {
      var k = i - start, x = Math.floor(k / 7) * (cell + gap), y = (k % 7) * (cell + gap), n = by[i] || 0;
      if (n) studied++;
      var lv = !n ? 0 : n < q[0] ? 1 : n < q[1] ? 2 : n < q[2] ? 3 : 4;
      var day = new Date(today.getTime() - (t - i) * DAY);
      var lab = day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) + " · " + (n ? plural(n, "review") : "no reviews");
      marks += '<g class="osr-bar" data-tip="' + esc(lab) + '"><rect class="hit" x="' + (x - 1) + '" y="' + (y - 1) + '" width="' + (cell + 2) + '" height="' + (cell + 2) + '"/>' +
        '<rect class="osr-pg-day l' + lv + (i === t ? " today" : "") + '" x="' + x + '" y="' + y + '" width="' + cell + '" height="' + cell + '" rx="3"/></g>';
    }
    var rows = [];
    for (i = t; i >= start; i--) if (by[i]) rows.push("<tr><td>" + esc(new Date(today.getTime() - (t - i) * DAY).toLocaleDateString()) + '</td><td class="num">' + by[i] + "</td></tr>");
    return '<section class="osr-card-panel osr-chart osr-pg-cal"><div class="osr-chart-head"><h3>Study calendar</h3><span class="dim small">' + studied + " of the last " + (t - start + 1) + ' days</span><button type="button" class="osr-link small" data-x="tbl">Table</button></div>' +
      '<div class="osr-plot osr-pg-calplot"><div class="osr-pg-dows" aria-hidden="true"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>' +
      '<svg viewBox="-1 -1 ' + (Wd + 2) + " " + (Hh + 2) + '" role="group" aria-label="Reviews per day, last ' + weeks + ' weeks">' + marks + '</svg><div class="osr-tip" hidden></div></div>' +
      '<table class="osr-table compact osr-datatable" hidden><thead><tr><th>Day</th><th>Reviews</th></tr></thead><tbody>' + (rows.join("") || '<tr><td colspan="2" class="dim">No reviews yet</td></tr>') + "</tbody></table>" +
      '<div class="osr-pg-scale" aria-hidden="true"><span>Less</span>' + [0, 1, 2, 3, 4].map(function (l) { return '<i class="l' + l + '"></i>'; }).join("") + "<span>More</span></div></section>";
  }

  function mistakesPanel(d) {
    var C = d.C, list = d.mistakes, ready = list.filter(function (m) { return !m.passedToday; });
    if (!list.length) {
      return '<section class="osr-card-panel osr-pg-fix osr-pg-fix-empty"><div class="osr-pg-head" style="margin:0;"><h3>Mistakes to fix</h3><span class="dim small">None in the last ' + WINDOW + ' days</span></div></section>';
    }
    /** @type {any[]} */ var gaps = [], seen = /** @type {Record<string, any>} */ ({});
    list.slice().sort(function (a, b) { return b.last - a.last; }).forEach(function (m) { m.gaps.forEach(function (g) { if (!seen[g] && gaps.length < 4) { seen[g] = 1; gaps.push({ g: g, cid: m.cid }); } }); });
    var top = list.slice(0, 5);
    var html = '<section class="osr-card-panel osr-pg-fix"><div class="osr-pg-head"><h3>Mistakes to fix</h3>' +
      (ready.length ? '<button type="button" class="osr-btn primary" data-fix="">Review ' + plural(ready.length > 60 ? 60 : ready.length, "mistake") + "</button>" : "") + "</div>";
    html += '<p class="dim small">' + plural(list.length, "card") + " you got wrong in the last " + WINDOW + " days and haven’t passed on two separate days since." +
      (list.length > ready.length ? " " + (list.length - ready.length) + " passed today wait until tomorrow." : "") + " The tutor starts each one at what went wrong before.</p>";
    html += '<ol class="osr-pg-cards">' + top.map(function (m) {
      var c = C.card[m.cid], dk = c && deckOf(C, c);
      return '<li><button type="button" class="osr-pg-card" data-cid="' + m.cid + '"><span class="osr-pg-front">' + esc(O.cardFront(c) || "(card)") + '</span><span class="dim small">' + esc(dk ? dk.name.split("::").pop() : "") + "</span></button>" +
        '<span class="osr-pg-miss" title="Times missed">' + m.n + "×</span></li>";
    }).join("") + "</ol>";
    if (gaps.length) html += '<h4 class="osr-sub">What went wrong</h4><ul class="osr-gaps">' + gaps.map(function (x) { return "<li>" + esc(x.g) + "</li>"; }).join("") + "</ul>";
    if (T.mistakeNotebook) html += '<div class="osr-actions left"><button type="button" class="osr-btn small" data-notebook>Open the Mistake Notebook</button></div>';
    return html + "</section>";
  }

  function decksPanel(d) {
    var C = d.C, title = d.path ? "Topics in " + d.path.split("::").pop() : "Accuracy by deck";
    var crumbs = "";
    if (d.path) {
      var seg = d.path.split("::");
      crumbs = '<nav class="osr-pg-crumbs" aria-label="Deck path"><button type="button" class="osr-link" data-path="">All decks</button>' +
        seg.map(function (s, i) { var p = seg.slice(0, i + 1).join("::"); return '<span aria-hidden="true">›</span>' + (i === seg.length - 1 ? "<b>" + esc(s) + "</b>" : '<button type="button" class="osr-link" data-path="' + esc(p) + '">' + esc(s) + "</button>"); }).join("") + "</nav>";
    }
    var rows = d.groups.filter(function (g) { return g.cards; }).slice(0, 40);
    var html = '<section class="osr-card-panel osr-pg-decks"><div class="osr-pg-head"><h3>' + esc(title) + "</h3></div>" + crumbs +
      '<p class="dim small">Share of reviews you got right (anything but Again) in the last ' + WINDOW + " days, weakest first, with the change from the " + WINDOW + " days before." + (d.path ? "" : " Open a deck for its topics.") +
      (d.hiddenN && !d.path ? " Hidden decks are left out." : "") + "</p>";
    if (!rows.length) return html + '<p class="dim">No cards here yet.</p></section>';
    var more = rows.length > 12 && !pv.all ? rows.length : 0;
    html += '<ul class="osr-pg-rows">' + (more ? rows.slice(0, 10) : rows).map(function (g) {
      var a = g.acc, lvl = a == null ? "" : a >= 90 ? "hi" : a >= 75 ? "mid" : "lo";
      var name = g.own ? g.name + " (cards here)" : g.name;
      return '<li class="osr-pg-row">' +
        (g.kids && !g.own ? '<button type="button" class="osr-pg-name drill" data-path="' + esc(g.key) + '"><span>' + esc(name) + '</span>' + W.OSRIcon("chevron-right") + '</button>' : '<span class="osr-pg-name">' + esc(name) + "</span>") +
        '<span class="osr-pg-acc"><span class="osr-pg-meter" role="img" aria-label="' + (a == null ? "No reviews" : a + "% right") + '"><i class="' + lvl + '" style="width:' + (a == null ? 0 : a) + '%"></i></span><b>' + (a == null ? "—" : a + "%") + "</b></span>" +
        '<span class="osr-pg-meta">' + (a == null ? '<span class="dim">no reviews</span>' : trend(a, g.accPrev) + '<span class="dim">' + plural(g.cur[0], "review") + "</span>") + "</span>" +
        '<span class="osr-pg-act">' + (g.fix && g.did ? '<button type="button" class="osr-btn small" data-fix="' + g.did + '" title="Review the mistakes in this deck">Fix ' + g.fix + "</button>" : "") + "</span></li>";
    }).join("") + "</ul>" + (more ? '<div class="osr-actions left"><button type="button" class="osr-btn small" data-all>Show ' + more + " decks</button></div>" : "") + "</section>";
    return html;
  }

  function forecastPanel(d) {
    var fut = d.fut, wk = fut.slice(0, 7).reduce(function (a, b) { return a + b; }, 0), today = new Date();
    var items = fut.map(function (v, /** @type {number} */ i) {
      var lab = i === 0 ? "Today" : i === 1 ? "Tomorrow" : new Date(today.getTime() + i * DAY).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
      return { v: v, label: lab, tip: lab + ": " + plural(v, "card") + (i === 0 && d.overdue ? " (" + d.overdue + " overdue)" : "") + " · about " + fmtMin(v * d.secs * 1000) };
    });
    var sub = plural(wk, "review") + " in the next 7 days" + (wk ? " · about " + fmtMin(wk * d.secs * 1000) : "");
    return CH.chartBox("Coming up", sub, CH.bars(items, "var(--rf-accent)", ["Today", "+1 week", "+2 weeks"])).replace('osr-chart"', 'osr-chart osr-pg-fc"') +
      "";
  }

  function wire(/** @type {HTMLElement} */ body, d) {
    $$("[data-path]", body).forEach(function (b) { b.onclick = function () { pv.path = b.dataset.path; render(body); var p = $(".osr-pg-decks", body); if (p && p.scrollIntoView) p.scrollIntoView({ block: "nearest" }); }; });
    $$("[data-all]", body).forEach(function (/** @type {any} */ b) { b.onclick = function () { pv.all = true; render(body); var f = /** @type {HTMLElement|null} */ (body.querySelector(".osr-pg-row:nth-child(11) button")); if (f) f.focus(); }; });
    $$("[data-fix]", body).forEach(function (b) { b.onclick = function () { O.mistakesSession(b.dataset.fix ? +b.dataset.fix : null); }; });
    $$("[data-notebook]", body).forEach(function (b) { b.onclick = function () { T.mount("stats", { view: "notebook" }); }; });
    $$(".osr-pg-card[data-cid]", body).forEach(function (b) { b.onclick = function () { O.go("browse", { q: "cid:" + b.dataset.cid }); }; });
  }

  // ------------------------------------------------------------ styles
  function css() {
    if (D.getElementById("osr-pg-css")) return;
    var s = D.createElement("style"); s.id = "osr-pg-css";
    // In the app layer with css/osr.css, so the page's own rules keep their order.
    s.textContent = "@layer oni, app, card, ui;\n@layer app {\n" + [
      ".osr-pg { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: 'hero hero' 'cal fix' 'fc fix' 'decks decks'; grid-template-rows: auto auto 1fr auto; gap: 16px; align-items: start; }",
      ".osr-pg-hero { grid-area: hero; } .osr-pg-cal { grid-area: cal; } .osr-pg-fix { grid-area: fix; align-self: stretch; } .osr-pg-fc { grid-area: fc; } .osr-pg-decks { grid-area: decks; } .osr-pg-start { grid-area: hero; }",
      ".osr-pg.nofix { grid-template-areas: 'hero hero' 'cal fc' 'decks decks'; grid-template-rows: auto auto auto; }",
      ".osr-pg-hero { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }",
      ".osr-pg-stat { display: flex; flex-direction: column; gap: 3px; min-width: 0; }",
      ".osr-pg-goal { flex-direction: row; align-items: center; gap: 12px; }",
      ".osr-pg-goal > div:last-child { display: flex; flex-direction: column; gap: 3px; min-width: 0; }",
      ".osr-pg-ring { position: relative; width: 52px; height: 52px; flex: none; }",
      ".osr-pg-ring i { position: absolute; inset: 0; display: grid; place-items: center; font: 600 12px/1 var(--rf-sans); font-style: normal; color: var(--rf-ink-strong); font-variant-numeric: tabular-nums; }",
      ".osr-pg-k { font: 600 12px/1.2 var(--rf-sans); color: var(--rf-ink-dim); }",
      ".osr-pg-stat b { font: 650 30px/1.1 var(--rf-sans); color: var(--rf-ink-strong); font-variant-numeric: tabular-nums; }",
      ".osr-pg-stat b small { font-size: 14px; font-weight: 500; color: var(--rf-ink-dim); }",
      ".osr-pg-s { font-size: 12.5px; color: var(--rf-ink-dim); }",
      ".osr-pg-trend { font-size: 12px; font-weight: 600; white-space: nowrap; color: var(--rf-ink-dim); }",
      ".osr-pg { --rf-pg-up: #1f7a45; --rf-pg-down: #b8324f; }",
      ":root[data-rf-theme=\"dark\"] .osr-pg { --rf-pg-up: #5fd08f; --rf-pg-down: #f38aa0; }",
      "@media (prefers-color-scheme: dark) { :root:not([data-rf-theme=\"light\"]) .osr-pg { --rf-pg-up: #5fd08f; --rf-pg-down: #f38aa0; } }",
      ".osr-pg-trend.up { color: var(--rf-pg-up); } .osr-pg-trend.down { color: var(--rf-pg-down); }",
      ".osr-pg-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }",
      ".osr-pg-head h3 { margin: 0; } .osr-pg-act { text-align: right; }",
      ".osr-pg-calplot { display: flex; gap: 6px; align-items: flex-start; }",
      ".osr-plot.osr-pg-calplot svg { flex: 1 1 0; min-width: 0; width: 100%; max-width: 560px; height: auto; display: block; }",
      ".osr-pg-dows { display: grid; grid-template-rows: repeat(7, minmax(0, 1fr)); align-items: center; font-size: 10px; line-height: 1; color: var(--rf-ink-faint, var(--rf-ink-dim)); align-self: stretch; }",
      ".osr-pg-day { fill: var(--rf-accent); }",
      ".osr-pg-day.l0, .osr-pg-scale i.l0 { fill: var(--rf-line); background: var(--rf-line); }",
      ".osr-pg-day.l1 { opacity: .3 } .osr-pg-day.l2 { opacity: .5 } .osr-pg-day.l3 { opacity: .75 } .osr-pg-day.l4 { opacity: 1 }",
      ".osr-pg-day.today { stroke: var(--rf-ink-strong); stroke-width: 1.5; }",
      ".osr-pg-calplot .osr-bar .hit { fill: transparent; }",
      ".osr-pg-scale { display: flex; align-items: center; gap: 3px; margin-top: 8px; font-size: 11px; color: var(--rf-ink-dim); }",
      ".osr-pg-scale span:first-child { margin-right: 3px; } .osr-pg-scale span:last-child { margin-left: 3px; }",
      ".osr-pg-scale i { width: 10px; height: 10px; border-radius: 2px; background: var(--rf-accent); }",
      ".osr-pg-scale i.l1 { opacity: .3 } .osr-pg-scale i.l2 { opacity: .5 } .osr-pg-scale i.l3 { opacity: .75 }",
      ".osr-pg-cards { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }",
      ".osr-pg-cards li { display: flex; align-items: center; gap: 10px; }",
      ".osr-pg-card { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left; border: 0; background: none; padding: 7px 8px; margin: 0 -8px; border-radius: 8px; cursor: pointer; color: inherit; font: inherit; }",
      "@media (hover:hover) and (pointer:fine) { .osr-pg-card:hover { background: var(--rf-row-hover); } }",
      ".osr-pg-front { display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13.5px; }",
      ".osr-pg-miss { flex: none; font: 600 12px/1 var(--rf-sans); color: var(--rf-ink-dim); font-variant-numeric: tabular-nums; padding: 4px 7px; border-radius: 6px; background: var(--rf-row-hover); }",
      ".osr-pg-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; margin: 0 0 6px; }",
      ".osr-pg-crumbs span { color: var(--rf-ink-faint, var(--rf-ink-dim)); }",
      ".osr-pg-rows { list-style: none; margin: 8px 0 0; padding: 0; }",
      ".osr-pg-row { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(120px, 1fr) minmax(0, .9fr) minmax(64px, auto); align-items: center; gap: 14px; padding: 8px 0; border-top: 1px solid var(--rf-line); min-height: 44px; box-sizing: border-box; }",
      ".osr-pg-row:first-child { border-top: 0; }",
      ".osr-pg-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }",
      ".osr-pg-name.drill { display: flex; align-items: center; gap: 4px; border: 0; background: none; padding: 6px 8px; margin: -6px -8px; border-radius: 8px; color: inherit; font: inherit; font-size: 14px; cursor: pointer; text-align: left; min-height: 36px; }",
      ".osr-pg-name.drill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
      "@media (hover:hover) and (pointer:fine) { .osr-pg-name.drill:hover { background: var(--rf-row-hover); } }",
      ".osr-pg-name.drill svg { flex: none; width: 14px; height: 14px; fill: none; stroke: var(--rf-ink-dim); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }",
      ".osr-pg-name:focus-visible, .osr-pg-card:focus-visible { outline: 2px solid var(--rf-accent); outline-offset: 2px; }",
      ".osr-pg-acc { display: flex; align-items: center; gap: 8px; }",
      ".osr-pg-acc b { font: 600 13.5px/1 var(--rf-sans); font-variant-numeric: tabular-nums; min-width: 3.2em; text-align: right; }",
      ".osr-pg-meter { flex: 1 1 auto; height: 8px; border-radius: 4px; background: var(--rf-line); overflow: hidden; }",
      ".osr-pg-meter i { display: block; height: 100%; border-radius: 4px; background: var(--rf-accent); }",
      ".osr-pg-meter i.lo { opacity: .55; }",
      ".osr-pg-meta { display: flex; gap: 10px; align-items: baseline; font-size: 12px; min-width: 0; white-space: nowrap; overflow: hidden; }",
      ".osr-btn.small { padding: 5px 10px; font-size: 12.5px; min-height: 30px; }",
      "@media (max-width: 900px) { .osr-pg { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'hero' 'fix' 'cal' 'decks' 'fc'; grid-template-rows: none; } .osr-pg.nofix { grid-template-areas: 'hero' 'cal' 'decks' 'fc'; } .osr-pg-hero { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 18px; } }",
      "@media (max-width: 560px) {",
      "  .osr-pg-row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'n x' 'b b' 'm m'; row-gap: 6px; }",
      "  .osr-pg-name { grid-area: n; } .osr-pg-act { grid-area: x; } .osr-pg-acc { grid-area: b; } .osr-pg-meta { grid-area: m; }",
      "  .osr-pg-stat b { font-size: 26px; }",
      "  .osr-pg-head { flex-wrap: wrap; }",
      "  .osr-btn.small { min-height: 36px; }",
      "}",
      ".osr-pg-card, .osr-pg-name.drill { transition: transform var(--rf-dur-1, 120ms) var(--rf-ease-out, cubic-bezier(.2,.8,.2,1)), background-color var(--rf-dur-1, 120ms); -webkit-tap-highlight-color: transparent; }",
      ".osr-pg-card:active, .osr-pg-name.drill:active { transform: scale(.98); }",
      "@media (hover: none), (pointer: coarse) { .osr-pg-card { min-height: 44px; } .osr-pg-name.drill { min-height: 44px; } }",
      "@media (prefers-reduced-motion: reduce) { .osr-pg-card, .osr-pg-name.drill { transition: none; } .osr-pg-card:active, .osr-pg-name.drill:active { transform: none; } }"
    ].join("\n") + "\n}";
    D.head.appendChild(s);
  }
})(window);
