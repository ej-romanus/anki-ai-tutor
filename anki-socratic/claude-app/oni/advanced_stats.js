/* Things (Kome) Advanced Stats Card on Home (1:1 Onigiri port) */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var O = host && host.OSR;
  var Oni = host && host.OSROnigiri;
  if (!O || !Oni) return;

  var periodDays = 30;

  function computeStats(col, days) {
    var d = col && col.d;
    if (!d) return null;
    var cutoff = Date.now() - days * 86400000;
    var rv = (d.revlog || []).filter(function (r) { return Number(r.id) >= cutoff; });
    var totalRev = rv.length;
    var passRev = rv.filter(function (r) { return r.ease > 1; }).length;
    var retention = totalRev ? Math.round((passRev / totalRev) * 1000) / 10 : 0;
    var totalMs = rv.reduce(function (s, r) { return s + (Number(r.time) || 0); }, 0);
    var secPerCard = totalRev ? Math.round((totalMs / totalRev) / 100) / 10 : 0;

    var dayBuckets = [];
    for (var i = 6; i >= 0; i--) {
      var start = Date.now() - i * 86400000;
      var dayStart = new Date(start); dayStart.setHours(0, 0, 0, 0);
      var t0 = dayStart.getTime(), t1 = t0 + 86400000;
      var cnt = rv.filter(function (r) { return r.id >= t0 && r.id < t1; }).length;
      dayBuckets.push({ label: ["S", "M", "T", "W", "T", "F", "S"][dayStart.getDay()], count: cnt });
    }

    var dist = { new: 0, learn: 0, young: 0, mature: 0 };
    (d.cards || []).forEach(function (c) {
      if (c.queue === -1) return;
      if (c.type === 0) dist.new++;
      else if (c.type === 1 || c.type === 3) dist.learn++;
      else if ((c.ivl || 0) >= 21) dist.mature++;
      else dist.young++;
    });

    return {
      totalRev: totalRev,
      retention: retention,
      perDay: Math.round((totalRev / Math.max(1, days)) * 10) / 10,
      secPerCard: secPerCard,
      dayBuckets: dayBuckets,
      dist: dist
    };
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

    var st = computeStats(O.col, periodDays);
    if (!st) return;
    if (!existing) {
      existing = doc.createElement("section");
      existing.className = "ba-as-card";
      existing.setAttribute("data-ba-advanced-stats", "1");
      home.appendChild(existing);
    }

    var maxDay = Math.max(1, Math.max.apply(null, st.dayBuckets.map(function (b) { return b.count; })));
    var totCards = Math.max(1, st.dist.new + st.dist.learn + st.dist.young + st.dist.mature);
    var p = function (n) { return ((n / totCards) * 100).toFixed(1) + "%"; };

    existing.innerHTML =
      '<div class="ba-as-head">' +
        '<div class="ba-as-title">📊 Advanced Statistics</div>' +
        '<div class="ba-as-periods">' +
          [7, 30, 90].map(function (d) {
            return '<button type="button" data-as-days="' + d + '"' + (periodDays === d ? ' class="is-on"' : '') + '>' + d + 'd</button>';
          }).join("") +
        '</div>' +
      '</div>' +
      '<div class="ba-as-kpis">' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.retention + '%</div><div class="ba-as-kpi-lbl">True Retention (' + periodDays + 'd)</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.totalRev.toLocaleString() + '</div><div class="ba-as-kpi-lbl">Total Reviews</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.perDay + '</div><div class="ba-as-kpi-lbl">Reviews / Day</div></div>' +
        '<div class="ba-as-kpi"><div class="ba-as-kpi-val">' + st.secPerCard + 's</div><div class="ba-as-kpi-lbl">Avg Time / Card</div></div>' +
      '</div>' +
      '<div class="ba-as-charts">' +
        '<div class="ba-as-panel">' +
          '<h4>Last 7 Days Pace</h4>' +
          '<div class="ba-as-bars">' +
            st.dayBuckets.map(function (b) {
              var h = Math.round((b.count / maxDay) * 58);
              return '<div class="ba-as-bar-col" title="' + b.count + ' reviews"><div class="ba-as-bar" style="height:' + Math.max(3, h) + 'px"></div><span class="ba-as-bar-lbl">' + b.label + '</span></div>';
            }).join("") +
          '</div>' +
        '</div>' +
        '<div class="ba-as-panel">' +
          '<h4>Deck Maturity Breakdown</h4>' +
          '<div class="ba-as-dist">' +
            '<div style="width:' + p(st.dist.mature) + ';background:#2fa36b"></div>' +
            '<div style="width:' + p(st.dist.young) + ';background:#6fc66f"></div>' +
            '<div style="width:' + p(st.dist.learn) + ';background:#f59e0b"></div>' +
            '<div style="width:' + p(st.dist.new) + ';background:#55a8ee"></div>' +
          '</div>' +
          '<div class="ba-as-legend">' +
            '<span><i style="background:#2fa36b"></i>Mature ' + st.dist.mature + '</span>' +
            '<span><i style="background:#6fc66f"></i>Young ' + st.dist.young + '</span>' +
            '<span><i style="background:#f59e0b"></i>Learn ' + st.dist.learn + '</span>' +
            '<span><i style="background:#55a8ee"></i>New ' + st.dist.new + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    [].slice.call(existing.querySelectorAll("[data-as-days]")).forEach(function (b) {
      b.onclick = function () { periodDays = Number(b.dataset.asDays) || 30; render(); };
    });
  }

  host.addEventListener("osr-onigiri-save", render);
  if (W.document.readyState !== "loading") setTimeout(render, 40);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(render, 40); });
  W.__baRefreshAdvancedStats = render;
})(window);
