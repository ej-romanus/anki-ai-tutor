// Anki Design — redesigned congrats page.
// A session debrief: a brief confetti burst, the deck name, one-line
// session result, proportional accuracy bar, and a list of other decks
// with work. Data is bootstrapped from window.__baCongratsData (set by
// Python before this script runs).
(function () {
  "use strict";
  if (window.__ankiDesignCongrats) return;
  window.__ankiDesignCongrats = true;

  function send(cmd) {
    try { if (typeof pycmd === "function") pycmd("ba:" + cmd); } catch (_) {}
  }

  function fmtN(n) {
    if (n == null) return "0";
    return Number(n).toLocaleString((window.ONIGIRI_LOCALIZATION || {}).locale || "en");
  }
  // Time as a sequence of [digit, unit] pairs so each unit can be a
  // separate flex item aligned with the other labels on a single y-line.
  // Returns the result-row HTML for the time half (the digits + units).
  function fmtTimeHTML(totalSec) {
    var s = Math.max(0, Math.round(totalSec || 0));
    var parts = [];
    if (s >= 3600) {
      var h = Math.floor(s / 3600);
      parts.push([h, 'hr']);
      var rm = Math.floor((s % 3600) / 60);
      if (rm) parts.push([rm, 'min']);
    } else if (s >= 60) {
      var m = Math.floor(s / 60);
      parts.push([m, 'min']);
      var rs = s % 60;
      if (rs) parts.push([rs, 'sec']);
    } else {
      parts.push([s, 'sec']);
    }
    return parts.map(function (p) {
      return '<span class="ba-cg-result-n">' + p[0] + '</span>'
           + '<span class="ba-cg-result-u">' + p[1] + '</span>';
    }).join('');
  }
  function fmtPace(sec) {
    if (!sec) return "";
    var x = sec;
    if (x < 10) return (Math.round(x * 10) / 10) + window.onigiriText("s");
    return Math.round(x) + window.onigiriText("s");
  }
  function pct(n, total) {
    if (!total) return 0;
    return Math.round((n / total) * 100);
  }

  // ---- DOM builders ---- //

  function headHTML(deckName, did) {
    var didAttr = did ? ' data-did="' + did + '"' : '';
    // The deck title doubles as a deck-options trigger — same affordance
    // as the gear elsewhere in the addon.
    return ''
      + '<header class="ba-cg-head">'
      +   '<h1 class="ba-cg-title"' + didAttr + ' tabindex="0"'
      +     window.onigiriTemplate(' title="Deck options"')
      +     ' onclick="if(window.__adDeckOpts) window.__adDeckOpts(' + (did || 0) + ', event)">'
      +     escapeHTML(deckName)
      +   '</h1>'
      +   (window.__baCongratsData && window.__baCongratsData.congratsMessage
            ? '<p class="ba-cg-msg" style="margin:6px 0 0;opacity:.75;font-size:13.5px;">' + escapeHTML(window.__baCongratsData.congratsMessage) + '</p>'
            : '')
      + '</header>';
  }

  // Hero result — single editorial line: "58 CARDS · 10M 13S".
  function resultHTML(d) {
    var n = d.thisDeck || 0;
    var t = d.timeSec || 0;
    if (n === 0) {
      var other = d.todayTotal || 0;
      return ''
        + '<div class="ba-cg-empty">'
        +   window.onigiriTemplate('<span class="ba-cg-empty-h">No reviews on this deck today.</span>')
        +   (other > 0
              ? ' ' + escapeHTML(window.onigiriText('You did {n} reviews on other decks.').replace('{n}', fmtN(other)))
              : (d.otherDecks && d.otherDecks.length ? window.onigiriText(' Pick something below to start.') : ''))
        + '</div>';
    }
    return ''
      + '<div class="ba-cg-result">'
      +   '<span class="ba-cg-result-n">' + fmtN(n) + '</span>'
      +   window.onigiriTemplate('<span class="ba-cg-result-u">cards</span>')
      +   '<span class="ba-cg-result-sep" aria-hidden="true">·</span>'
      +   fmtTimeHTML(t)
      + '</div>';
  }

  // Proportional bar + 4-cell legend (label + count, no separate %).
  function accuracyHTML(d) {
    var b = d.breakdown || {};
    var again = b.again || 0, hard = b.hard || 0, good = b.good || 0, easy = b.easy || 0;
    var total = again + hard + good + easy;
    if (total === 0) return '';
    function seg(cls, n) {
      var p = (n / total) * 100;
      if (p <= 0) return '';
      // Even a 1% segment still gets a visible hair of width.
      var w = p < 0.6 ? 0.6 : p;
      return '<span class="ba-cg-seg ' + cls + '" style="width:' + w + '%"></span>';
    }
    function cell(cls, label, n) {
      var z = n === 0 ? ' is-zero' : '';
      return ''
        + '<div class="ba-cg-key ' + cls + z + '">'
        +   '<span class="ba-cg-key-n">' + fmtN(n) + '</span>'
        +   '<span class="ba-cg-key-l">' + label + '</span>'
        + '</div>';
    }
    return ''
      + '<div class="ba-cg-acc">'
      +   window.onigiriTemplate('<div class="ba-cg-bar" role="img" aria-label="Session accuracy">')
      +     seg('again', again)
      +     seg('hard',  hard)
      +     seg('good',  good)
      +     seg('easy',  easy)
      +   '</div>'
      +   '<div class="ba-cg-keys">'
      +     cell('again', window.onigiriText('Again'), again)
      +     cell('hard',  window.onigiriText('Hard'),  hard)
      +     cell('good',  window.onigiriText('Good'),  good)
      +     cell('easy',  window.onigiriText('Easy'),  easy)
      +   '</div>'
      + '</div>';
  }

  // Quiet supporting strip — pace + today-total.
  function asideHTML(d) {
    var n = d.thisDeck || 0;
    var t = d.timeSec || 0;
    var today = d.todayTotal || 0;
    if (n === 0) return '';
    var parts = [];
    if (n > 0 && t > 0) {
      parts.push(fmtPace(t / n) + window.onigiriText(' per card'));
    }
    if (today > n) {
      parts.push(fmtN(today) + window.onigiriText(' across all decks today'));
    }
    if (!parts.length) return '';
    return '<div class="ba-cg-aside">' + parts.join(' · ') + '</div>';
  }

  function dl() { return window.__adDeckList; }

  // The list itself is rendered by __adDeckList.render() — same code path
  // as the home page. We only emit the section header + an empty container
  // here; the render call after mount() fills it in.
  function decksBlockHTML(decks) {
    if (!decks || !decks.length) {
      return ''
        + '<div class="ba-cg-clear">'
        +   window.onigiriTemplate('<b>Everything’s clear.</b> No other decks have cards to study right now. ')
        +   window.onigiriText('Come back tomorrow, or ')
        +   window.onigiriTemplate('<a href="javascript:void(0)" onclick="bridgeCommand(\'customStudy\')">try custom study</a>.')
        + '</div>';
    }
    return window.onigiriTemplate('<div class="ba-cg-decks-h">Keep going</div>')
      +    '<div class="ad-list ad-list--congrats"></div>';
  }

  function footHTML() {
    return ''
      + '<div class="ba-cg-foot">'
      +   window.onigiriText('Want to study off-schedule? ')
      +   window.onigiriTemplate('<a href="javascript:void(0)" onclick="bridgeCommand(\'customStudy\')">Custom study</a>.')
      + '</div>';
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c];
    });
  }

  function build() {
    var d = window.__baCongratsData || {};
    var deckName = d.deckName || window.onigiriTemplate(window.onigiriText('this deck'));
    var wrap = document.createElement('div');
    wrap.className = 'ba-cg';
    // Custom-study link is offered exactly once. When otherDecks is empty,
    // the "Everything's clear" block already includes it; the foot strip
    // would just repeat the same call to action.
    var hasOthers = !!(d.otherDecks && d.otherDecks.length);
    var host = window.OSRHostWin || window.parent;
    var Oni = host && host.OSROnigiri;
    var OSR = host && host.OSR;
    var cfg = Oni ? Oni.getConfig() : {};
    var profStripHtml = "";
    // The Nook strip only when the Nook game is on (it said "Lv 0" with the game off).
    if (Oni && (cfg.showCongratsProfileBar !== undefined ? cfg.showCongratsProfileBar : cfg.showOverviewProfileBar) && cfg.restaurant_level && cfg.restaurant_level.enabled && Oni.nook && Oni.pack && Oni.pack.on()) {
      var np = Oni.nook.getProgress();
      var who = (OSR && OSR.settings && ((OSR.settings().profile || {}).name)) || cfg.userName || "You";
      profStripHtml = '<div class="ba-cg-prof-strip"><span><b>' + escapeHTML(who) + '</b> · ' + escapeHTML(np.name || "Nook") + ' level ' + np.level + '</span><span>' + np.taiyaki_coins + ' coins · ' + np.pct + '% to next level</span></div>';
    }
    var learnNoticeHtml = "";
    if (OSR && OSR.col && (cfg.showNextLearningCardNoticeOnCongrats || cfg.showNextLearningCardNoticeOnOverview)) {
      var nowSec = Math.floor(Date.now() / 1000);
      var soon = (OSR.col.d.cards || []).filter(function (c) { return (c.queue === 1 || c.queue === 3) && c.due > nowSec && c.due - nowSec < 86400; }).sort(function (a, b) { return a.due - b.due; })[0];
      if (soon) {
        var mins = Math.max(1, Math.round((soon.due - nowSec) / 60));
        learnNoticeHtml = '<div class="ba-cg-learn-notice">' + (window.OSRIcon ? window.OSRIcon("timer") + " " : "") + 'Next learning card due in <b>' + mins + ' min</b>.</div>';
      }
    }
    wrap.innerHTML = ''
      + profStripHtml
      + learnNoticeHtml
      + headHTML(deckName, d.deckId || 0)
      + resultHTML(d)
      + accuracyHTML(d)
      + asideHTML(d)
      + decksBlockHTML(d.otherDecks)
      + (hasOthers ? footHTML() : '')
      + '<div class="ba-cg-cta"><button type="button" class="osr-btn primary" data-cg-home>' + escapeHTML(window.onigiriText('Back to decks')) + '</button></div>';
    var homeBtn = wrap.querySelector('[data-cg-home]');
    if (homeBtn) homeBtn.addEventListener('click', function () { send('decks'); });

    // Render the deck list via the shared component so this view uses the
    // EXACT same code path as the home page. Click handlers (chevron, gear,
    // name) are wired by __adDeckList.render(); we just pass the callbacks.
    var listEl = wrap.querySelector('.ad-list--congrats');
    var decks = (window.__baCongratsData || {}).otherDecks || [];
    if (listEl && dl() && decks.length) {
      dl().render(listEl, decks, {
        header: false,
        onStudy: function (did) { send('study:' + did); },
      });
    }

    // Enter on the deck title opens deck options too.
    var title = wrap.querySelector('.ba-cg-title');
    if (title) {
      title.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          var did = parseInt(title.getAttribute('data-did') || '0', 10);
          if (did && window.__adDeckOpts) window.__adDeckOpts(did, e);
        }
      });
    }

    return wrap;
  }

  // The result numbers count up from zero as the screen settles in.
  function countUp(root) {
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (_) {}
    var els = root.querySelectorAll('.ba-cg-result-n, .ba-cg-key-n');
    Array.prototype.forEach.call(els, function (b) {
      var m = /^(\d[\d,]*)$/.exec(b.textContent.trim()); if (!m) return;
      var n = +m[1].replace(/,/g, ''); if (n < 2) return;
      var t0 = 0;
      function step(t) {
        if (!t0) t0 = t;
        var k = Math.min(1, (t - t0) / 650), e = 1 - Math.pow(1 - k, 3);
        b.textContent = Math.round(n * e).toLocaleString();
        if (k < 1) requestAnimationFrame(step);
      }
      b.textContent = '0';
      setTimeout(function () { requestAnimationFrame(step); }, 120);
    });
  }

  function mount() {
    if (document.querySelector('.ba-cg')) return;
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', mount);
      return;
    }
    var stock = document.querySelector('.congrats');
    if (stock) stock.setAttribute('aria-hidden', 'true');
    var built = build();
    document.body.appendChild(built);
    countUp(built);
    try {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch (_) {}
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
