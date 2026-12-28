/* Socratic Review — the Statistics screen, and the chart helpers that Settings
   and progress.js draw with (H.charts).
   Split out of tabs.js, which loads first and shares its helpers as T._ (H);
   pages.js loads this on the home and tab pages. */
(function (W) {
  "use strict";
  var T = W.OSRTabs, H = T && T._; if (!H || !H.O) return;
  var O = H.O, K = O.K, esc = K.esc, D = W.document, col = H.col;
  var $ = H.$, $$ = H.$$, plural = H.plural, fmtDate = H.fmtDate, TABS = H.TABS, reduced = H.reduced, countUp = H.countUp, habit = H.habit;

  // ------------------------------------------------------------ Stats
  var stx = { scope: "deck", days: 30 };
  var PAL = { light: { learn: "#d08a1e", review: "#3b7fc4", relearn: "#c8435f" }, dark: { learn: "#b97f22", review: "#5a9ae0", relearn: "#e0657f" } };
  function isDark() { var t = D.documentElement.dataset.rfTheme; return t ? t === "dark" : W.matchMedia("(prefers-color-scheme: dark)").matches; }
  // How honest the self-ratings are next to the tutor's grades (one place: the
  // Tutor panel; this used to be a second "audit" card further down).
  function tutorAuditHtml(tl) {
    var S = O.studyLab; if (!S || !S.tutorAudit) return "";
    var a = S.tutorAudit(col(), { log: tl }); if (!a.total) return "";
    return '<div class="osr-tiles">' + tile(a.assistedPct + "%", "needed help") +
      (a.compared ? tile(a.avgTutor + " / " + a.avgSelf, "tutor / your grade") : "") +
      (a.depth.judged ? tile(a.depth.recall + " · " + a.depth.explained + " · " + a.depth.applied, "recall · explained · applied") : "") + "</div>" +
      (a.lenient ? '<p class="small"><b>You rate yourself above the tutor on ' + Math.round(a.higher * 100 / a.compared) + "% of cards.</b> Those cards come back later than your recall warrants; take the tutor's grade when you disagree.</p>" : "") +
      (a.roteKind ? '<p class="small dim">' + plural(a.roteKind, "card") + " rated Good or Easy where you recalled the fact but couldn't explain why.</p>" : "");
  }
  TABS.stats = function (/** @type {HTMLElement} */ body, args, tools) {
    var C = col();
    tools.innerHTML = '<div class="osr-seg"><button type="button" data-s="deck"' + (stx.scope === "deck" ? ' class="on"' : "") + ">" + esc(((C.deck[C.d.conf.curDeck] || {}).name || "Deck").split("::").pop()) + '</button><button type="button" data-s="all"' + (stx.scope === "all" ? ' class="on"' : "") + '>Collection</button></div><div class="osr-seg">' +
      [[30, "1 month"], [90, "3 months"], [365, "1 year"]].map(function (p) { return '<button type="button" data-d="' + p[0] + '"' + (stx.days === p[0] ? ' class="on"' : "") + ">" + p[1] + "</button>"; }).join("") + "</div>";
    $$("[data-s]", tools).forEach(function (b) { b.onclick = function () { stx.scope = b.dataset.s; T.mount("stats", {}); }; });
    $$("[data-d]", tools).forEach(function (b) { b.onclick = function () { stx.days = +b.dataset.d; T.mount("stats", {}); }; });
    var ids = stx.scope === "deck" && C.deck[C.d.conf.curDeck] ? C.subtreeIds(C.d.conf.curDeck) : null;
    var cards = C.d.cards.filter(function (/** @type {OSRCard} */ c) { return !ids || ids[c.did]; }), cset = /** @type {Record<string, any>} */ ({});
    cards.forEach(function (c) { cset[c.id] = 1; });
    var revs = ids ? C.d.revlog.filter(function (r) { return cset[r.cid]; }) : C.d.revlog;
    var t = K.today(), pal = PAL[isDark() ? "dark" : "light"];
    // today
    var tr = revs.filter(function (r) { return K.dayKey(r.id) === t; });
    var again = tr.filter(function (r) { return r.ease === 1; }).length, ms = tr.reduce(function (a, r) { return a + (r.time || 0); }, 0);
    var html = '<section class="osr-card-panel osr-today"><h3>Today</h3><div class="osr-tiles">' +
      tile(tr.length, "reviews") + tile(Math.round(ms / 60000), "minutes") + tile(tr.length ? Math.round((1 - again / tr.length) * 100) + "%" : "—", "passed") +
      tile(tr.filter(function (r) { return r.type === 0 && !r.notFirst; }).length, "new cards") + "</div></section>";
    // habit
    var i, hb = habit(C), studied = 0, secsAll = 0, nAll = 0;
    if (ids) { var sd = /** @type {Record<string, any>} */ ({}); revs.forEach(function (r) { var k = t - K.dayKey(r.id); if (k >= 0 && k < stx.days) sd[k] = 1; }); studied = Object.keys(sd).length; }
    else for (i = 0; i < stx.days; i++) if (hb.by[t - i] > 0) studied++;
    revs.forEach(function (r) { if (t - K.dayKey(r.id) < stx.days) { secsAll += (r.time || 0) / 1000; nAll++; } });
    html += '<section class="osr-card-panel"><h3>Habit</h3><div class="osr-tiles">' +
      tile(hb.cur, "day streak") + tile(hb.best, "best streak") + tile(Math.round(studied * 100 / stx.days) + "%", "of days studied") +
      tile(nAll ? Math.round(secsAll / 60).toLocaleString() : 0, "minutes studying") + tile(nAll ? (secsAll / nAll).toFixed(1) + "s" : "—", "per card") +
      tile(studied ? Math.round(nAll / studied) : 0, "reviews a study day") + "</div>" +
      '<p class="dim small">The last ' + stx.days + " days" + (stx.scope === "deck" ? ", this deck" : "") + ". The streak counts any day you study; the daily goal (" + hb.goal + " reviews, in Settings) is separate, so a short day still keeps it.</p></section>";
    // memory
    var known = 0, withR = 0, tom = 0, wk = 0;
    cards.forEach(function (/** @type {OSRCard} */ c) {
      if (c.queue === -1) return;
      var R = C.retrievability(c); if (R != null) { known += R; withR++; }
      if (c.queue === 2 || c.queue === 3) { var dd = c.due - t; if (dd === 1) tom++; if (dd >= 1 && dd <= 7) wk++; }
    });
    html += '<section class="osr-card-panel"><h3>Memory</h3><div class="osr-tiles">' +
      tile(Math.round(known), "cards you'd recall now") + tile(withR ? Math.round(known * 100 / withR) + "%" : "—", "of studied cards") + tile(tom, "due tomorrow") + tile(wk, "due in 7 days") + "</div>" +
      '<p class="dim small">Estimated from each card\'s memory model: the sum of the chances you\'d recall each studied card right now.</p></section>';
    // topics: decks one level below the scope, weakest first
    var parent = stx.scope === "deck" && C.deck[C.d.conf.curDeck] ? C.deck[C.d.conf.curDeck].name : "";
    var groups = /** @type {Record<string, any>} */ ({}), depth = parent ? parent.split("::").length : 0;
    cards.forEach(function (/** @type {OSRCard} */ c) {
      var dn = (C.deck[c.odid || c.did] || {}).name || ""; var seg = dn.split("::"); var key = seg.slice(0, Math.min(seg.length, depth + 1)).join("::");
      var g = groups[key] || (groups[key] = { n: 0, mature: 0, R: 0, nR: 0, rev: 0, ok: 0 });
      g.n++; if (c.type === 2 && c.ivl >= 21) g.mature++;
      var R = C.retrievability(c); if (R != null) { g.R += R; g.nR++; }
    });
    revs.forEach(function (r) { if (r.type !== 1 || t - K.dayKey(r.id) >= stx.days) return; var c = C.card[r.cid]; if (!c) return; var seg = ((C.deck[c.odid || c.did] || {}).name || "").split("::"); var g = groups[seg.slice(0, Math.min(seg.length, depth + 1)).join("::")]; if (g) { g.rev++; if (r.ease > 1) g.ok++; } });
    revs.forEach(function (r) { if (t - K.dayKey(r.id) >= stx.days) return; var c = C.card[r.cid]; if (!c) return; var seg = ((C.deck[c.odid || c.did] || {}).name || "").split("::"); var g = groups[seg.slice(0, Math.min(seg.length, depth + 1)).join("::")]; if (g) g.ms = (g.ms || 0) + Math.min(r.time || 0, 60000); });
    var gl = Object.keys(groups).map(function (k) { var g = groups[k]; g.name = k.split("::").pop() || k; g.ret = g.rev ? g.ok / g.rev : null; g.avgR = g.nR ? g.R / g.nR : null; return g; });
    if (gl.length > 1 || (gl.length === 1 && gl[0].nR)) {
      gl.sort(function (a, b) { return (a.avgR == null ? 2 : a.avgR) - (b.avgR == null ? 2 : b.avgR); });
      html += '<section class="osr-card-panel"><h3>Topics</h3><p class="dim small">Weakest first, by how well you\'d recall their cards now. Retention is from reviews in the last ' + stx.days + ' days.</p><div class="osr-scrollx"><table class="osr-table compact osr-topics"><thead><tr><th>Topic</th><th class="num">Recall now</th><th class="num">Retention</th><th class="num">Mature</th><th class="num">Time</th><th class="num">Cards</th></tr></thead><tbody>' +
        gl.slice(0, 30).map(function (g) {
          var pr = g.avgR == null ? null : Math.round(g.avgR * 100);
          return "<tr><td>" + esc(g.name) + '</td><td class="num">' + (pr == null ? "—" : '<span class="osr-bar"><i style="width:' + pr + '%"></i></span>' + pr + "%") + '</td><td class="num">' + (g.ret == null ? "—" : Math.round(g.ret * 100) + "%") + '</td><td class="num">' + Math.round(g.mature * 100 / (g.n || 1)) + '%</td><td class="num">' + (g.ms ? Math.max(1, Math.round(g.ms / 60000)) + " min" : "—") + '</td><td class="num">' + g.n.toLocaleString() + "</td></tr>";
        }).join("") + "</tbody></table></div></section>";
    }
    // the tutor
    var tl = (C.d.tutorLog || []).filter(function (x) { return cset[x.cid] && t - K.dayKey(x.t) < stx.days; });
    if (tl.length) {
      var gc = [0, 0, 0, 0, 0]; tl.forEach(function (x) { gc[x.g] = (gc[x.g] || 0) + 1; });
      var gaps = tl.filter(function (x) { return x.m; }).slice(-6).reverse();
      var agree = 0, higher = 0, lower = 0, matched = 0;
      tl.forEach(function (x) {
        var rr = null; for (var j = 0; j < revs.length; j++) { var r = revs[j]; if (r.cid === x.cid && r.id >= x.t - 1000 && r.id - x.t < 15 * 60000) { rr = r; break; } }
        if (!rr) return; matched++; if (rr.ease === x.g) agree++; else if (rr.ease > x.g) higher++; else lower++;
      });
      html += '<section class="osr-card-panel"><h3>Tutor</h3><div class="osr-tiles">' + tile(tl.length, "tutored cards") +
        ["", "Again", "Hard", "Good", "Easy"].slice(1).map(function (n, k) { return tile(Math.round(gc[k + 1] * 100 / tl.length) + "%", n.toLowerCase()); }).join("") + "</div>" +
        (matched ? '<p class="dim small">You took the tutor\'s suggested rating ' + Math.round(agree * 100 / matched) + "% of the time; you rated higher " + Math.round(higher * 100 / matched) + "% and lower " + Math.round(lower * 100 / matched) + "% of the time.</p>" : "") +
        tutorAuditHtml(tl) +
        (gaps.length ? '<h4 class="osr-sub">Recent things to work on</h4><ul class="osr-gaps">' + gaps.map(function (x) { return "<li>" + esc(x.m) + '<span class="dim"> · ' + fmtDate(x.t) + "</span></li>"; }).join("") + "</ul>" : "") + "</section>";
    }

    // The first panels show at once; the charts follow once the screen has
    // slid in, so a big collection doesn't hold up the animation.
    body.innerHTML = '<div class="osr-stats">' + html + "</div>";
    wireCharts(body); countUp(body);
    var token = T.statsToken = (T.statsToken || 0) + 1;
    setTimeout(function () {
      if (token !== T.statsToken || !body.isConnected) return;
      var html = "";
      // future due
      /** @type {number[]} */ var fut = []; for (var i = 0; i < stx.days; i++) fut.push(0);
      var overdue = 0;
      cards.forEach(function (/** @type {OSRCard} */ c) {
        if (c.queue === 2 || c.queue === 3) { var dd = c.due - t; if (dd < 0) overdue++; else if (dd < stx.days) fut[dd]++; }
        else if (c.queue === 1) fut[0]++;
      });
      html += chartBox("Future due", "Cards due each day" + (overdue ? " · " + overdue.toLocaleString() + " overdue counted in today" : ""), bars(fut.map(function (v, i) { return { v: i === 0 ? v + overdue : v, label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : "In " + i + " days" }; }), "var(--rf-accent)", ["Today", "+" + Math.floor(stx.days / 2) + "d", "+" + (stx.days - 1) + "d"]));
      // reviews per day, stacked
      /** @type {any[]} */ var per = []; for (i = 0; i < stx.days; i++) per.push({ learn: 0, review: 0, relearn: 0 });
      revs.forEach(function (r) { var k = t - K.dayKey(r.id); if (k >= 0 && k < stx.days) { var x = per[stx.days - 1 - k]; if (r.type === 0) x.learn++; else if (r.type === 2) x.relearn++; else x.review++; } });
      var tot = per.reduce(function (a, x) { return a + x.learn + x.review + x.relearn; }, 0);
      html += chartBox("Reviews", tot.toLocaleString() + " in the last " + stx.days + " days", stacked(per, pal, stx.days), legend([["Learning", pal.learn], ["Review", pal.review], ["Relearning", pal.relearn]]));
      // card counts
      var sc = C.stateCounts(ids);
      var states = [["New", sc.new, "var(--rf-active-new)"], ["Learning", sc.learning, "var(--rf-active-learning)"], ["Relearning", sc.relearning, "var(--rf-active-relearning)"], ["Young", sc.young, "var(--rf-active-young)"], ["Mature", sc.mature, "var(--rf-active-mature)"], ["Suspended", sc.suspended, "var(--rf-ink-faint)"]];
      var all = states.reduce(function (a, s) { return a + s[1]; }, 0) || 1;
      html += '<section class="osr-card-panel"><h3>Card counts</h3><div class="osr-meter" role="img" aria-label="Card counts by state">' + states.filter(function (s) { return s[1]; }).map(function (s) { return '<span style="flex:' + s[1] + ";background:" + s[2] + '" title="' + s[0] + ": " + s[1] + '"></span>'; }).join("") + '</div><table class="osr-table compact"><tbody>' +
        states.map(function (s) { return '<tr><td><i class="osr-sw" style="background:' + s[2] + '"></i>' + s[0] + '</td><td class="num">' + s[1].toLocaleString() + '</td><td class="num dim">' + Math.round(s[1] * 100 / all) + "%</td></tr>"; }).join("") + "</tbody></table></section>";
      // retention
      // one pass over the reviews for every row and column of the table
      var RT = { today: [t, 0, 0, 0, 0, 0, 0], w: [t - 6, 0, 0, 0, 0, 0, 0], m: [t - 29, 0, 0, 0, 0, 0, 0], y: [t - 364, 0, 0, 0, 0, 0, 0] };
      revs.forEach(function (r) {
        if (r.type !== 1) return;
        var dk = K.dayKey(r.id); if (dk < t - 364) return;
        var ok = r.ease > 1 ? 1 : 0, m = r.lastIvl >= 21 ? 2 : 0;
        for (var key in RT) { var b = RT[key]; if (dk >= b[0]) { b[1 + m]++; b[2 + m] += ok; b[5]++; b[6] += ok; } }
      });
      /** @param {any=} mature */ function ret(fromDay, mature) {
        var b = fromDay === t ? RT.today : fromDay === t - 6 ? RT.w : fromDay === t - 29 ? RT.m : RT.y;
        var n = mature == null ? b[5] : mature ? b[3] : b[1], ok = mature == null ? b[6] : mature ? b[4] : b[2];
        if (!n) return "—";
        return Math.round(ok * 100 / n) + "%<small> of " + n + "</small>";
      }
      html += '<section class="osr-card-panel"><h3>True retention</h3><p class="dim small">Share of review cards you remembered (anything but Again). Your target is ' + Math.round(C.confFor(C.d.conf.curDeck).retention * 100) + '%.</p><table class="osr-table compact"><thead><tr><th></th><th>Young</th><th>Mature</th><th>All</th></tr></thead><tbody>' +
        [["Today", t], ["Last 7 days", t - 6], ["Last 30 days", t - 29], ["Last year", t - 364]].map(function (p) { return "<tr><td>" + p[0] + '</td><td class="num">' + ret(p[1], false) + '</td><td class="num">' + ret(p[1], true) + '</td><td class="num">' + ret(p[1]) + "</td></tr>"; }).join("") + "</tbody></table></section>";
      // intervals, stability, difficulty, retrievability
      var rv = cards.filter(function (/** @type {OSRCard} */ c) { return c.type === 2 && c.queue !== -1; });
      html += chartBox("Card intervals", rv.length ? "Median " + K.fmtIvl(median(rv.map(function (/** @type {OSRCard} */ c) { return c.ivl; })) * 86400) : "No review cards yet", hist(rv.map(function (/** @type {OSRCard} */ c) { return c.ivl; }), [1, 3, 7, 14, 21, 30, 60, 90, 180, 365, 730, 1e9], ["1d", "3d", "1w", "2w", "3w", "1mo", "2mo", "3mo", "6mo", "1y", "2y+"], "var(--rf-accent)"));
      var withS = cards.filter(function (/** @type {OSRCard} */ c) { return c.s && c.type !== 0 && c.queue !== -1; });
      html += chartBox("Stability", withS.length ? "How long until recall drops to 90% · median " + K.fmtIvl(median(withS.map(function (c) { return c.s; })) * 86400) : "Appears after your first reviews", hist(withS.map(function (c) { return c.s; }), [1, 3, 7, 14, 30, 60, 120, 365, 730, 1e9], ["1d", "3d", "1w", "2w", "1mo", "2mo", "4mo", "1y", "2y+"], "var(--rf-accent)"));
      html += chartBox("Difficulty", withS.length ? "Average " + Math.round(avg(withS.map(function (c) { return ((c.d || 1) - 1) / 9 * 100; }))) + "%" : "", hist(withS.map(function (c) { return ((c.d || 1) - 1) / 9 * 100; }), [10, 20, 30, 40, 50, 60, 70, 80, 90, 101], ["0–10%", "10–20%", "20–30%", "30–40%", "40–50%", "50–60%", "60–70%", "70–80%", "80–90%", "90–100%"], "var(--rf-accent)"));
      var Rs = withS.map(function (c) { return C.retrievability(c); }).filter(function (x) { return x != null; });
      html += chartBox("Retrievability", Rs.length ? "Average chance you'd recall a card right now: " + Math.round(avg(Rs) * 100) + "%" : "", hist(Rs.map(function (/** @type {number} */ x) { return x * 100; }), [50, 60, 70, 80, 85, 90, 95, 101], ["<50%", "50–60%", "60–70%", "70–80%", "80–85%", "85–90%", "90–100%"], "var(--rf-accent)"));
      // cards added
      /** @type {number[]} */ var addedPer = []; for (i = 0; i < stx.days; i++) addedPer.push(0);
      var nseen = /** @type {Record<string, any>} */ ({});
      cards.forEach(function (/** @type {OSRCard} */ c) { if (nseen[c.nid]) return; nseen[c.nid] = 1; var k = t - K.dayKey(K.idMs(c.nid)); if (k >= 0 && k < stx.days) addedPer[stx.days - 1 - k] += (C.cardsOf[c.nid] || []).filter(function (x) { return cset[x.id]; }).length; });
      var addedTot = addedPer.reduce(function (a, b) { return a + b; }, 0);
      html += chartBox("Added", plural(addedTot, "card") + " added in the last " + stx.days + " days", bars(addedPer.map(function (v, i) { return { v: v, label: new Date(Date.now() - (stx.days - 1 - i) * 864e5).toLocaleDateString(undefined, { day: "numeric", month: "short" }) }; }), "var(--rf-accent)", [stx.days - 1 + " days ago", "", "Today"]));
      // answer buttons
      var btn = { Learning: [0, 0, 0, 0], Young: [0, 0, 0, 0], Mature: [0, 0, 0, 0] };
      revs.forEach(function (r) { if (t - K.dayKey(r.id) >= stx.days || !r.ease || r.type > 2) return; var g = r.type === 1 ? (r.lastIvl >= 21 ? "Mature" : "Young") : "Learning"; btn[g][r.ease - 1]++; });
      html += '<section class="osr-card-panel"><h3>Answer buttons</h3><p class="dim small">Last ' + stx.days + ' days. Correct means anything but Again.</p><table class="osr-table compact"><thead><tr><th></th><th class="num">Again</th><th class="num">Hard</th><th class="num">Good</th><th class="num">Easy</th><th class="num">Correct</th></tr></thead><tbody>' +
        Object.keys(btn).map(function (g) { var b = btn[g], n = b[0] + b[1] + b[2] + b[3]; return "<tr><td>" + g + "</td>" + b.map(function (x) { return '<td class="num">' + x.toLocaleString() + "</td>"; }).join("") + '<td class="num">' + (n ? Math.round((n - b[0]) * 100 / n) + "%" : "—") + "</td></tr>"; }).join("") + "</tbody></table></section>";
      // hours
      /** @type {any[]} */ var hrs = []; for (i = 0; i < 24; i++) hrs.push({ n: 0, ok: 0 });
      revs.forEach(function (r) { if (t - K.dayKey(r.id) < stx.days) { var h = new Date(r.id).getHours(); hrs[h].n++; if (r.ease > 1) hrs[h].ok++; } });
      html += chartBox("Hourly breakdown", "Reviews by hour of day, last " + stx.days + " days", bars(hrs.map(function (x, h) { return { v: x.n, label: h + ":00 · " + (x.n ? Math.round(x.ok * 100 / x.n) + "% passed" : "no reviews") }; }), "var(--rf-accent)", ["0:00", "12:00", "23:00"]));
      html += moreStats(C, cards, revs, t);
      var box = $(".osr-stats", body), tmp = D.createElement("div");
      tmp.innerHTML = html; wireCharts(tmp);
      $$("[data-cid]", tmp).forEach(function (a) { a.onclick = function () { O.go("browse", { q: "cid:" + a.dataset.cid }); }; });
      Array.prototype.slice.call(tmp.children).forEach(function (n) { n.classList.add("osr-late"); box.appendChild(n); });
    }, reduced() ? 0 : 340);
  };
  function tile(v, /** @type {string} */ l) { return '<div class="osr-tile"><b>' + (typeof v === "number" ? v.toLocaleString() : v) + "</b><span>" + l + "</span></div>"; }
  // Sessions, time, weekdays, retention trend, maturing, answer times,
  // workload ahead, learning new cards and the cards that keep slipping.
  function moreStats(/** @type {OSRCol} */ C, /** @type {OSRCard[]} */ cards, /** @type {OSRReview[]} */ revs, t) {
    var days = stx.days, html = "", i, inP = revs.filter(function (r) { return t - K.dayKey(r.id) < days; });
    var fmtMin = function (/** @type {number} */ ms) { var m = ms / 60000; return m < 1 ? "<1 min" : m < 90 ? Math.round(m) + " min" : (m / 60).toFixed(1) + " h"; };
    var labels = /** @type {Record<string, any>} */ ({}), dayLabel = function (/** @type {number} */ k) { return labels[k] || (labels[k] = new Date(Date.now() - k * 864e5).toLocaleDateString(undefined, { day: "numeric", month: "short" })); };
    // sessions: reviews with gaps under 10 minutes
    /** @type {any[]} */ var sess = [], /** @type {any} */ cur = null;
    inP.forEach(function (r) {
      if (!cur || r.id - cur.end > 10 * 60000) { cur = { start: r.id, end: r.id, n: 0, ms: 0 }; sess.push(cur); }
      cur.end = r.id; cur.n++; cur.ms += Math.min(r.time || 0, 60000);
    });
    var byDay = /** @type {Record<string, any>} */ ({}); inP.forEach(function (r) { var k = K.dayKey(r.id); byDay[k] = (byDay[k] || 0) + 1; });
    var bestK = null; for (var k in byDay) if (bestK == null || byDay[k] > byDay[bestK]) bestK = k;
    var longest = sess.reduce(function (a, x) { return x.ms > a.ms ? x : a; }, { ms: 0, n: 0 });
    var totMs = sess.reduce(function (a, x) { return a + x.ms; }, 0);
    html += '<section class="osr-card-panel"><h3>Sessions</h3><div class="osr-tiles">' +
      tile(sess.length, "study sessions") + tile(sess.length ? fmtMin(totMs / sess.length) : "—", "average session") + tile(sess.length ? Math.round(inP.length / sess.length) : 0, "cards a session") +
      tile(longest.ms ? fmtMin(longest.ms) : "—", "longest session") + tile(bestK != null ? byDay[bestK] : 0, "most in a day" + (bestK != null ? " (" + dayLabel(t - bestK) + ")" : "")) +
      tile(totMs ? (inP.length / (totMs / 60000)).toFixed(1) : "—", "cards a minute") + "</div>" +
      '<p class="dim small">A session is a run of reviews with no gap longer than 10 minutes. Times count up to a minute a card, as Anki does.</p></section>';
    // study time per day
    /** @type {number[]} */ var mins = []; for (i = 0; i < days; i++) mins.push(0);
    inP.forEach(function (r) { var k = t - K.dayKey(r.id); if (k >= 0 && k < days) mins[days - 1 - k] += Math.min(r.time || 0, 60000) / 60000; });
    var avgMin = mins.reduce(function (a, b) { return a + b; }, 0) / days;
    html += chartBox("Study time", "Minutes a day · average " + (avgMin < 1 ? avgMin.toFixed(1) : Math.round(avgMin)) + " min", bars(mins.map(function (v, j) { return { v: Math.round(v), label: dayLabel(days - 1 - j) }; }), "var(--rf-accent)", [days - 1 + " days ago", "", "Today"], "min"));
    // weekdays
    var WDN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], wd = WDN.map(function () { return { n: 0, ok: 0 }; });
    inP.forEach(function (r) { var d = new Date(r.id).getDay(); wd[d].n++; if (r.ease > 1) wd[d].ok++; });
    var order = [1, 2, 3, 4, 5, 6, 0];
    html += chartBox("Days of the week", "Reviews on each day, last " + days + " days", bars(order.map(function (d) { var x = wd[d]; return { v: x.n, label: WDN[d], tip: WDN[d] + ": " + x.n.toLocaleString() + " reviews" + (x.n ? " · " + Math.round(x.ok * 100 / x.n) + "% passed" : "") }; }), "var(--rf-accent)", ["Mon", "Thu", "Sun"]));
    // retention by week
    var weeks = Math.max(4, Math.min(52, Math.round(days / 7))), /** @type {any[]} */ wk = [];
    for (i = 0; i < weeks; i++) wk.push({ n: 0, ok: 0 });
    revs.forEach(function (r) { if (r.type !== 1) return; var k = Math.floor((t - K.dayKey(r.id)) / 7); if (k >= 0 && k < weeks) { var x = wk[weeks - 1 - k]; x.n++; if (r.ease > 1) x.ok++; } });
    if (wk.some(function (x) { return x.n; })) {
      html += chartBox("Retention by week", "Share of review cards remembered each week · target " + Math.round(C.confFor(C.d.conf.curDeck).retention * 100) + "%",
        bars(wk.map(function (x, j) { var p = x.n ? Math.round(x.ok * 100 / x.n) : 0; return { v: p, label: "Week of " + dayLabel((weeks - 1 - j) * 7 + 6), tip: "Week of " + dayLabel((weeks - 1 - j) * 7 + 6) + ": " + (x.n ? p + "% of " + x.n : "no reviews") }; }), "var(--rf-good, #4a8f6b)", [weeks + " weeks ago", "", "This week"], "%"));
    }
    // maturing and lapses
    /** @type {number[]} */ var mat = [], lap = 0, matN = 0; for (i = 0; i < days; i++) mat.push(0);
    inP.forEach(function (r) { var k = t - K.dayKey(r.id); if (r.ivl >= 21 && (r.lastIvl || 0) < 21 && r.ease > 1) { mat[days - 1 - k]++; matN++; } if (r.type === 1 && r.ease === 1) lap++; });
    html += chartBox("Cards maturing", matN.toLocaleString() + " cards reached an interval of 21 days or more · " + lap.toLocaleString() + " forgotten", bars(mat.map(function (v, j) { return { v: v, label: dayLabel(days - 1 - j) }; }), "var(--rf-active-mature)", [days - 1 + " days ago", "", "Today"]));
    // answer times
    var secs = inP.filter(function (r) { return r.time > 0; }).map(function (r) { return Math.min(r.time, 60000) / 1000; });
    if (secs.length) html += chartBox("Answer time", "Median " + median(secs).toFixed(1) + "s a card, last " + days + " days", hist(secs, [2, 5, 10, 20, 30, 60.1], ["<2s", "2–5s", "5–10s", "10–20s", "20–30s", "30–60s"], "var(--rf-accent)"));
    // learning new cards
    var firsts = /** @type {Record<string, any>} */ ({}), steps = /** @type {Record<string, any>} */ ({}), grad = /** @type {Record<string, any>} */ ({});
    revs.forEach(function (r) {
      if (firsts[r.cid] == null && r.type === 0) firsts[r.cid] = r;
      if (r.type === 0 && !grad[r.cid]) { steps[r.cid] = (steps[r.cid] || 0) + 1; if (r.ivl > 0) grad[r.cid] = r.id; }
    });
    var fresh = Object.keys(firsts).filter(function (cid) { return t - K.dayKey(firsts[cid].id) < days; });
    var firstOk = fresh.filter(function (cid) { return firsts[cid].ease >= 3; }).length;
    var graduated = fresh.filter(function (cid) { return grad[cid]; });
    var stepAvg = graduated.length ? graduated.reduce(function (a, cid) { return a + steps[cid]; }, 0) / graduated.length : 0;
    html += '<section class="osr-card-panel"><h3>Learning new cards</h3><div class="osr-tiles">' +
      tile(fresh.length, "new cards started") + tile(fresh.length ? Math.round(firstOk * 100 / fresh.length) + "%" : "—", "right first time") +
      tile(graduated.length, "graduated") + tile(stepAvg ? stepAvg.toFixed(1) : "—", "tries to graduate") +
      tile(days ? (fresh.length / days).toFixed(1) : 0, "new cards a day") + "</div>" +
      '<p class="dim small">“Right first time” is Good or Easy on a card’s first showing. A card graduates when it leaves the learning steps.</p></section>';
    // workload ahead
    /** @type {number[]} */ var ahead = []; for (i = 0; i < 30; i++) ahead.push(0);
    var overdue = 0, lateDays = 0;
    cards.forEach(function (/** @type {OSRCard} */ c) {
      if (c.queue === 2 || c.queue === 3) { var dd = c.due - t; if (dd < 0) { overdue++; lateDays -= dd; } else if (dd < 30) ahead[dd]++; }
    });
    var a7 = ahead.slice(0, 7).reduce(function (a, b) { return a + b; }, 0), a30 = ahead.reduce(function (a, b) { return a + b; }, 0);
    var peak = 0; ahead.forEach(function (v, j) { if (v > ahead[peak]) peak = j; });
    html += '<section class="osr-card-panel"><h3>Workload ahead</h3><div class="osr-tiles">' +
      tile(Math.round(a7 / 7), "reviews a day, next 7 days") + tile(Math.round(a30 / 30), "reviews a day, next 30 days") +
      tile(ahead[peak], "busiest day (" + (peak === 0 ? "today" : peak === 1 ? "tomorrow" : dayLabel(-peak)) + ")") +
      tile(overdue, "overdue") + tile(overdue ? (lateDays / overdue).toFixed(1) + "d" : "—", "average lateness") + "</div>" +
      '<p class="dim small">Reviews already scheduled; new cards and cards you forget will add to these.</p></section>';
    // the cards that keep slipping
    var leeches = cards.filter(function (/** @type {OSRCard} */ c) { return c.lapses >= 2 && c.queue !== -1; }).sort(function (a, b) { return b.lapses - a.lapses; }).slice(0, 10);
    var tagged = cards.filter(function (/** @type {OSRCard} */ c) { var n = C.note[c.nid]; return n && (n.tags || []).some(function (x) { return x.toLowerCase() === "leech"; }); }).length;
    if (leeches.length) {
      html += '<section class="osr-card-panel"><h3>Cards you keep forgetting</h3><p class="dim small">Most lapses first' + (tagged ? " · " + plural(tagged, "card") + " tagged leech" : "") + '. Rewording a card, splitting it or adding a picture often fixes it; the tutor helps too.</p><div class="osr-scrollx"><table class="osr-table compact osr-leech"><thead><tr><th>Card</th><th class="num">Forgotten</th><th class="num">Recall now</th><th class="num">Reviews</th></tr></thead><tbody>' +
        leeches.map(function (/** @type {OSRCard} */ c) {
          var R = C.retrievability(c), f = O.cardFront ? O.cardFront(c) : "";
          return '<tr><td><button type="button" class="osr-link" data-cid="' + c.id + '">' + esc(f.length > 90 ? f.slice(0, 87) + "…" : f || "Card") + '</button></td><td class="num">' + c.lapses + '</td><td class="num">' + (R == null ? "—" : Math.round(R * 100) + "%") + '</td><td class="num">' + (c.reps || 0) + "</td></tr>";
        }).join("") + "</tbody></table></div></section>";
    }
    return html;
  }
  function median(a) { a = a.slice().sort(function (/** @type {number} */ x, y) { return x - y; }); return a.length ? a[Math.floor(a.length / 2)] : 0; }
  function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; }
  function legend(/** @type {string[][]} */ items) { return '<div class="osr-legend">' + items.map(function (i) { return '<span><i class="osr-sw" style="background:' + i[1] + '"></i>' + i[0] + "</span>"; }).join("") + "</div>"; }
  /** @param {any=} leg */ function chartBox(/** @type {string} */ title, /** @type {string} */ sub, /** @type {string} */ svg, leg) {
    return '<section class="osr-card-panel osr-chart"><div class="osr-chart-head"><h3>' + esc(title) + '</h3><span class="dim small">' + esc(sub || "") + '</span><button type="button" class="osr-link small" data-x="tbl">Table</button></div>' + (leg || "") + svg + "</section>";
  }
  // Bars: thin marks, 2px gaps, 4px rounded tops on the baseline, hover tooltips.
  /** @param {any=} unit */ function bars(items, /** @type {string} */ color, /** @type {string[]} */ axis, unit) {
    var Wd = 600, H = 150, n = items.length || 1, peak = unit === "%" ? 100 : Math.max.apply(null, items.map(function (x) { return x.v; }).concat([1]));
    var bw = Wd / n, gap = Math.min(2, bw * 0.3);
    var marks = items.map(function (x, /** @type {number} */ i) {
      var h = x.v ? Math.max(2, x.v / peak * (H - 18)) : 0, X = i * bw + gap / 2, w = bw - gap;
      return '<g class="osr-bar" data-tip="' + esc(x.tip || (x.label + ": " + x.v.toLocaleString() + (unit === "%" ? "%" : unit === "min" ? " min" : ""))) + '"><rect class="hit" x="' + X.toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="' + H + '"/>' +
        (h ? '<path d="' + topRounded(X, H - h, w, h) + '" fill="' + color + '"/>' : "") + "</g>";
    }).join("");
    return svgWrap(Wd, H, marks, axis, items.map(function (x) { return [x.label, x.v]; }), ["", unit === "%" ? "Percent" : unit === "min" ? "Minutes" : unit || "Cards"]);
  }
  function topRounded(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) {
    var r = Math.min(4, w / 2, h);
    return "M" + x.toFixed(1) + "," + (y + h).toFixed(1) + "V" + (y + r).toFixed(1) + "Q" + x.toFixed(1) + "," + y.toFixed(1) + " " + (x + r).toFixed(1) + "," + y.toFixed(1) +
      "H" + (x + w - r).toFixed(1) + "Q" + (x + w).toFixed(1) + "," + y.toFixed(1) + " " + (x + w).toFixed(1) + "," + (y + r).toFixed(1) + "V" + (y + h).toFixed(1) + "Z";
  }
  function stacked(per, pal, /** @type {number} */ days) {
    var Wd = 600, H = 150, n = per.length, peak = Math.max.apply(null, per.map(function (x) { return x.learn + x.review + x.relearn; }).concat([1]));
    var bw = Wd / n, gap = Math.min(2, bw * 0.3), t = K.today();
    var marks = per.map(function (x, /** @type {number} */ i) {
      var X = i * bw + gap / 2, w = bw - gap, y = H, parts = "", segs = [["learn", x.learn], ["review", x.review], ["relearn", x.relearn]].filter(function (s) { return s[1]; });
      segs.forEach(function (s, j) {
        var h = s[1] / peak * (H - 18), top = j === segs.length - 1;
        var hh = Math.max(1, h - (j ? 2 : 0));
        parts += top ? '<path d="' + topRounded(X, y - hh, w, hh) + '" fill="' + pal[s[0]] + '"/>' : '<rect x="' + X.toFixed(1) + '" y="' + (y - hh).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '" fill="' + pal[s[0]] + '"/>';
        y -= h;
      });
      var day = new Date(Date.now() - (n - 1 - i) * 864e5);
      return '<g class="osr-bar" data-tip="' + esc(day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) + " · learning " + x.learn + ", review " + x.review + ", relearning " + x.relearn) + '"><rect class="hit" x="' + X.toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="' + H + '"/>' + parts + "</g>";
    }).join("");
    void t;
    return svgWrap(Wd, H, marks, [days - 1 + " days ago", "", "Today"], per.map(function (x, /** @type {number} */ i) { return [new Date(Date.now() - (n - 1 - i) * 864e5).toLocaleDateString(), x.learn + " / " + x.review + " / " + x.relearn]; }), ["Day", "Learning / Review / Relearning"]);
  }
  function hist(vals, /** @type {number[]} */ edges, /** @type {string[]} */ labels, /** @type {string} */ color) {
    var counts = labels.map(function () { return 0; });
    vals.forEach(function (v) { for (var i = 0; i < edges.length; i++) if (v < edges[i]) { counts[i]++; return; } });
    return bars(counts.map(function (v, i) { return { v: v, label: labels[i] }; }), color, [labels[0], "", labels[labels.length - 1]]);
  }
  function svgWrap(/** @type {number} */ Wd, /** @type {number} */ H, marks, axis, rows, heads) {
    return '<div class="osr-plot' + (/<rect (?!class="hit")|<path /.test(marks) ? "" : " is-empty") + '"><svg viewBox="0 0 ' + Wd + " " + H + '" preserveAspectRatio="none" role="group" aria-label="Chart (arrow keys step through the bars; the Table link shows the numbers)"><line class="base" x1="0" x2="' + Wd + '" y1="' + (H - 0.5) + '" y2="' + (H - 0.5) + '"/>' + marks + '</svg><div class="osr-axis">' + (axis || []).map(function (a) { return "<span>" + esc(a) + "</span>"; }).join("") + '</div><div class="osr-tip" hidden></div></div>' +
      '<table class="osr-table compact osr-datatable" hidden><thead><tr><th>' + esc(heads[0]) + "</th><th>" + esc(heads[1]) + "</th></tr></thead><tbody>" + rows.map(function (r) { return "<tr><td>" + esc(r[0]) + '</td><td class="num">' + esc(String(r[1])) + "</td></tr>"; }).join("") + "</tbody></table>";
  }
  function wireCharts(/** @type {HTMLElement} */ root) {
    $$(".osr-plot", root).forEach(function (p) {
      var tip = $(".osr-tip", p);
      var bars = $$(".osr-bar", p);
      bars.forEach(function (bar, i) {
        bar.tabIndex = i ? -1 : 0; bar.setAttribute("role", "img"); bar.setAttribute("aria-label", bar.dataset.tip);
        bar.onkeydown = function (e) {
          if (!/^Arrow(Left|Right)$/.test(e.key)) return;
          var next = bars[i + (e.key === "ArrowLeft" ? -1 : 1)];
          if (next) { e.preventDefault(); bar.tabIndex = -1; next.tabIndex = 0; next.focus(); }
        };
        bar.onfocus = function () {
          var r = bar.getBoundingClientRect();
          bar.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: r.left + r.width / 2 }));
        };
        bar.onblur = function () { tip.hidden = true; bar.classList.remove("on"); };
      });
      p.addEventListener("mousemove", function (e) {
        var g = e.target.closest && e.target.closest(".osr-bar");
        $$(".osr-bar.on", p).forEach(function (x) { if (x !== g) x.classList.remove("on"); });
        if (!g) { tip.hidden = true; return; }
        g.classList.add("on"); tip.textContent = g.dataset.tip; tip.hidden = false;
        var r = p.getBoundingClientRect(), x = e.clientX - r.left;
        tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, x - tip.offsetWidth / 2)) + "px";
      });
      p.addEventListener("mouseleave", function () { tip.hidden = true; $$(".osr-bar.on", p).forEach(function (x) { x.classList.remove("on"); }); });
    });
    $$('[data-x="tbl"]', root).forEach(function (b) {
      b.onclick = function () { var box = b.closest(".osr-chart"), t = $(".osr-datatable", box), p = $(".osr-plot", box); var on = t.hidden; t.hidden = !on; p.hidden = on; b.textContent = on ? "Chart" : "Table"; };
    });
  }

  // Deck options: see tabsx.js

  // for the screen files after this one
  Object.assign(H, { isDark: isDark, tile: tile, legend: legend, chartBox: chartBox, bars: bars, wireCharts: wireCharts });
  // for progress.js
  H.charts = { bars: bars, chartBox: chartBox, wireCharts: wireCharts, legend: legend, tile: tile, ring: H.ring, habit: H.habit, isDark: isDark, reduced: H.reduced };
})(window);
