/* Things (Kome) Advanced Stats Card on Home (1:1 Onigiri port) */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var O = host && host.OSR;
  var Oni = host && host.OSROnigiri;
  if (!O || !Oni) return;

  var periodMode = 30; // 1 (Today) | 7 | 30 | 90 | 0 (All)

  function dayIso(ts) {
    var d = new Date(Number(ts));
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function fmtDur(totalMs) {
    var m = Math.round((Number(totalMs) || 0) / 60000);
    if (m < 60) return m + "m";
    var h = Math.floor(m / 60);
    var r = m % 60;
    return h + "h " + r + "m";
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function computeStats(col, days) {
    var d = col && col.d;
    if (!d) return null;
    var allRv = d.revlog || [];
    var now = Date.now();
    var startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    var cutoff = days === 1 ? startOfToday.getTime() : days > 0 ? (now - days * 86400000) : 0;
    var rv = cutoff ? allRv.filter(function (r) { return Number(r.id) >= cutoff; }) : allRv;
    var totalRev = rv.length;
    var passRev = 0, againRev = 0, totalMs = 0, newCardsLearned = 0;
    var byHour = new Array(24).fill(0);
    var dayCounts = {};
    var seenNew = {};
    var byDeck = {};

    var cardsById = {};
    (d.cards || []).forEach(function (c) { cardsById[c.id] = c; });

    for (var i = 0; i < rv.length; i++) {
      var r = rv[i];
      var e = Number(r.ease || 0);
      if (e > 1) passRev++; else againRev++;
      var ms = Math.min(180000, Number(r.time) || 0);
      totalMs += ms;
      var dt = new Date(Number(r.id));
      byHour[dt.getHours()]++;
      var dk = dayIso(r.id);
      dayCounts[dk] = (dayCounts[dk] || 0) + 1;
      if (r.type === 0 && !seenNew[r.cid]) { seenNew[r.cid] = true; newCardsLearned++; }
      var c = cardsById[r.cid];
      var did = (c && (c.odid || c.did)) || 1;
      var bd = byDeck[did] || (byDeck[did] = { did: did, total: 0, pass: 0, ms: 0 });
      bd.total++;
      if (e > 1) bd.pass++;
      bd.ms += ms;
    }

    var spanDays = days === 1 ? 1 : days > 0 ? days : Math.max(1, Object.keys(dayCounts).length);
    var activeDays = Object.keys(dayCounts).length;
    var consistency = Math.min(100, Math.round((activeDays / Math.max(1, spanDays)) * 100));
    var retention = totalRev ? Math.round((passRev / totalRev) * 1000) / 10 : 0;
    var lapseRate = totalRev ? Math.round((againRev / totalRev) * 1000) / 10 : 0;
    var minutes = Math.max(0.1, totalMs / 60000);
    var efficiency = totalRev ? (Math.round((totalRev / minutes) * 10) / 10) : 0;
    var velocity = Math.round((newCardsLearned / Math.max(1, spanDays)) * 10) / 10;

    // Streak across all revlog
    var allDays = {};
    for (var j = 0; j < allRv.length; j++) allDays[dayIso(allRv[j].id)] = true;
    var streak = 0;
    var cur = new Date(); cur.setHours(12, 0, 0, 0);
    if (!allDays[dayIso(cur.getTime())]) cur.setDate(cur.getDate() - 1);
    while (allDays[dayIso(cur.getTime())]) { streak++; cur.setDate(cur.getDate() - 1); }

    // Trend buckets (up to 14 points)
    var pts = days === 1 ? 7 : Math.min(14, Math.max(7, spanDays));
    var stepDays = Math.max(1, Math.ceil(spanDays / pts));
    var trend = [];
    for (var k = pts - 1; k >= 0; k--) {
      var sum = 0;
      for (var s = 0; s < stepDays; s++) {
        var dd = new Date(); dd.setDate(dd.getDate() - (k * stepDays + s));
        sum += dayCounts[dayIso(dd.getTime())] || 0;
      }
      trend.push(sum);
    }

    var dist = { new: 0, learn: 0, young: 0, mature: 0 };
    (d.cards || []).forEach(function (c) {
      if (c.queue === -1) return;
      if (c.type === 0) dist.new++;
      else if (c.type === 1 || c.type === 3) dist.learn++;
      else if ((c.ivl || 0) >= 21) dist.mature++;
      else dist.young++;
    });

    var deckRows = Object.keys(byDeck).map(function (did) {
      var row = byDeck[did];
      var name = (col.deck && col.deck[did] && col.deck[did].name) || ("Deck " + did);
      return {
        name: name.split("::").pop(),
        fullName: name,
        total: row.total,
        retention: row.total ? Math.round((row.pass / row.total) * 1000) / 10 : 0,
        sec: row.total ? Math.round((row.ms / row.total) / 100) / 10 : 0
      };
    }).sort(function (a, b) { return b.total - a.total; }).slice(0, 6);

    return {
      totalRev: totalRev,
      retention: retention,
      lapseRate: lapseRate,
      consistency: consistency,
      efficiency: efficiency,
      velocity: velocity,
      durationStr: fmtDur(totalMs),
      streak: streak,
      byHour: byHour,
      trend: trend,
      dist: dist,
      deckRows: deckRows
    };
  }

  function renderSparklineSvg(vals) {
    if (!vals || !vals.length) return "";
    var mx = Math.max(1, Math.max.apply(null, vals));
    var w = 240, h = 58, pad = 4;
    var step = vals.length > 1 ? (w - pad * 2) / (vals.length - 1) : 0;
    var pts = vals.map(function (v, idx) {
      var x = pad + idx * step;
      var y = h - pad - ((v / mx) * (h - pad * 2));
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:66px;overflow:visible;">' +
      '<polyline fill="none" stroke="var(--rf-accent,#2386d8)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + pts + '"/>' +
      vals.map(function (v, idx) {
        var x = pad + idx * step;
        var y = h - pad - ((v / mx) * (h - pad * 2));
        return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.5" fill="var(--rf-accent,#2386d8)"><title>' + v + ' reviews</title></circle>';
      }).join("") +
      '</svg>';
  }

  function render() {
    var doc = W.document;
    var home = doc.querySelector("center.ba-home");
    if (!home) return;
    var existing = doc.querySelector("[data-ba-advanced-stats]");
    var cfg = Oni.getConfig();
    if (!cfg || !cfg.things_theme || !cfg.things_theme.advanced_stats) {
      if (existing) existing.remove();
      return;
    }

    var st = computeStats(O.col, periodMode);
    if (!st) return;
    if (!existing) {
      existing = doc.createElement("section");
      existing.className = "ba-as-card";
      existing.setAttribute("data-ba-advanced-stats", "1");
      home.appendChild(existing);
    }

    var maxHr = Math.max(1, Math.max.apply(null, st.byHour));
    var totCards = Math.max(1, st.dist.new + st.dist.learn + st.dist.young + st.dist.mature);
    var p = function (n) { return ((n / totCards) * 100).toFixed(1) + "%"; };

    existing.innerHTML =
      '<div class="ba-as-head">' +
        '<div class="ba-as-title">📊 Things Advanced Statistics</div>' +
        '<div class="ba-as-periods">' +
          [[1, "Today"], [7, "7d"], [30, "30d"], [90, "90d"], [0, "All"]].map(function (pair) {
            return '<button type="button" data-as-days="' + pair[0] + '"' + (periodMode === pair[0] ? ' class="is-on"' : '') + '>' + pair[1] + '</button>';
          }).join("") +
        '</div>' +
      '</div>' +
      '<div class="ba-as-kpis">' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.retention + '%</div><div class="ba-as-kpi-lbl">Retention (' + st.totalRev.toLocaleString() + ' rev)</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.consistency + '%</div><div class="ba-as-kpi-lbl">Consistency · ' + st.streak + 'd streak</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.efficiency + '/m</div><div class="ba-as-kpi-lbl">Efficiency · ' + st.durationStr + '</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.velocity + '/d</div><div class="ba-as-kpi-lbl">Learning Velocity</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.lapseRate + '%</div><div class="ba-as-kpi-lbl">Lapse Rate</div></div>' +
      '</div>' +
      '<div class="ba-as-charts">' +
        '<div class="ba-as-panel">' +
          '<h4>Review Trend</h4>' +
          renderSparklineSvg(st.trend) +
        '</div>' +
        '<div class="ba-as-panel">' +
          '<h4>Time of Day (24h)</h4>' +
          '<div class="ba-as-bars">' +
            st.byHour.map(function (cnt, hr) {
              var h = Math.round((cnt / maxHr) * 56);
              return '<div class="ba-as-bar-col" title="' + hr + ':00 — ' + cnt + ' reviews"><div class="ba-as-bar" style="height:' + Math.max(2, h) + 'px"></div><span class="ba-as-bar-lbl">' + (hr % 6 === 0 ? hr : "") + '</span></div>';
            }).join("") +
          '</div>' +
        '</div>' +
        '<div class="ba-as-panel">' +
          '<h4>Collection Maturity</h4>' +
          '<div class="ba-as-dist">' +
            '<span style="width:' + p(st.dist.mature) + ';background:#22c55e" title="Mature: ' + st.dist.mature + '"></span>' +
            '<span style="width:' + p(st.dist.young) + ';background:#84cc16" title="Young: ' + st.dist.young + '"></span>' +
            '<span style="width:' + p(st.dist.learn) + ';background:#f59e0b" title="Learning: ' + st.dist.learn + '"></span>' +
            '<span style="width:' + p(st.dist.new) + ';background:#3b82f6" title="New: ' + st.dist.new + '"></span>' +
          '</div>' +
          '<div class="ba-as-legend">' +
            '<span><i style="background:#22c55e"></i>Mature ' + st.dist.mature.toLocaleString() + '</span>' +
            '<span><i style="background:#84cc16"></i>Young ' + st.dist.young.toLocaleString() + '</span>' +
            '<span><i style="background:#f59e0b"></i>Learning ' + st.dist.learn.toLocaleString() + '</span>' +
            '<span><i style="background:#3b82f6"></i>New ' + st.dist.new.toLocaleString() + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      (st.deckRows.length ? (
        '<div class="ba-as-panel" style="margin-top:12px;">' +
          '<h4>Performance by Deck</h4>' +
          '<div class="ba-as-table">' +
            st.deckRows.map(function (r) {
              return '<div class="ba-as-trow"><span class="ba-as-tname" title="' + esc(r.fullName) + '">' + esc(r.name) + '</span><span>' + r.total + ' rev</span><span>' + r.retention + '% ret</span><span>' + r.sec + 's/card</span></div>';
            }).join("") +
          '</div>' +
        '</div>'
      ) : "");

    existing.querySelectorAll("[data-as-days]").forEach(function (btn) {
      btn.onclick = function () {
        periodMode = Number(btn.dataset.asDays);
        render();
      };
    });
  }

  W.__baRefreshAdvancedStats = render;
  (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-save", render) : host.addEventListener("osr-onigiri-save", render));
  if (W.document.readyState !== "loading") setTimeout(render, 60);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(render, 60); });
})(window);
