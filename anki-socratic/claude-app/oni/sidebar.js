/* Anki Design — left sidebar (info + nav).
   Prepends a <aside class="ba-side"> to <body> on every themed page. The
   sidebar shows: identity + today's standing (date, streak, due/new/learning)
   + primary nav + quick actions + sync/settings. Python pushes live data via
   window.__baSetStanding({...}) after each render. */
(function () {
  "use strict";
  function escH(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  if (window.__ankiDesignSide) return;
  window.__ankiDesignSide = true;

  function send(cmd) {
    try { if (typeof pycmd === "function") pycmd("ba:" + cmd); } catch (e) {}
  }

  // ---- icons (inline SVG, stroke uses currentColor) -------------------- //
  // Lightweight stroke set tuned to feel editorial, not iconographic.
  // Each icon is structured so the parts most worth animating on hover are
  // wrapped in groups with stable class hooks (see sidebar.css).
  var ICONS = {
    reading:
      '<path d="M3 5.5C5.5 4.3 8.5 4.3 12 6.5c3.5-2.2 6.5-2.2 9-1v13c-2.5-1.2-5.5-1.2-9 1-3.5-2.2-6.5-2.2-9-1z"/><path d="M12 6.5v13"/>',
    exam:
      '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5"/><path d="M9.5 2.5h5"/><path d="M12 2.5v3.5"/>',
    decks:
      '<g class="ba-i-decks-top"><path d="M3 7l9-4 9 4-9 4-9-4z"/></g>' +
      '<g class="ba-i-decks-mid"><path d="M3 12l9 4 9-4"/></g>' +
      '<g class="ba-i-decks-bot"><path d="M3 17l9 4 9-4"/></g>',
    add:
      '<g class="ba-i-plus">' +
        '<path d="M12 5v14"/><path d="M5 12h14"/>' +
      '</g>',
    browse:
      '<g class="ba-i-search-lens">' +
        '<circle cx="11" cy="11" r="6.5"/>' +
      '</g>' +
      '<g class="ba-i-search-handle">' +
        '<path d="M20 20l-4.3-4.3"/>' +
      '</g>',
    stats:
      '<g class="ba-i-bars">' +
        '<path class="ba-i-bar ba-i-bar-1" d="M4 19V9"/>' +
        '<path class="ba-i-bar ba-i-bar-2" d="M10 19V5"/>' +
        '<path class="ba-i-bar ba-i-bar-3" d="M16 19v-8"/>' +
      '</g>' +
      '<path d="M22 19h-22"/>',
    create:
      '<g class="ba-i-plus">' +
        '<path d="M12 5v14"/><path d="M5 12h14"/>' +
      '</g>',
    submit:
      '<g class="ba-i-submit">' +
        '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>' +
      '</g>',
    "import":
      '<g class="ba-i-import">' +
        '<path class="ba-i-import-stem"  d="M12 4v12"/>' +
        '<path class="ba-i-import-head"  d="M6 10l6-6 6 6"/>' +
      '</g>' +
      '<path d="M4 20h16"/>',
    sync:
      '<g class="ba-i-sync">' +
        '<path d="M21 12a9 9 0 1 1-3-6.7"/>' +
        '<path d="M21 4v5h-5"/>' +
      '</g>',
    settings:
      '<g class="ba-i-gear">' +
        '<circle cx="12" cy="12" r="3"/>' +
        '<path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h0a1.6 1.6 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 1 1.5h0a1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v0a1.6 1.6 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>' +
      '</g>',
  };
  // Kome deliberately uses the fixed Font Awesome Solid set. Unlike
  // Classic's settings-backed Lucide icons, these are part of its visual
  // language and are not individually customizable.
  var FONT_AWESOME_ICONS = {
    decks: "layer-group",
    add: "circle-plus",
    browse: "magnifying-glass",
    stats: "chart-column",
    create: "folder-plus",
    "import": "file-import",
    ready_inbox: "inbox",
    ready_warm_up: "sun",
    ready_today: "calendar-check",
    ready_cool_down: "moon"
  };
  // The single-file build carries the icons as data: URLs in
  // window.__OSR_SVGS__ (keyed by their path in the app); elsewhere they load
  // from the icon folder.
  function inlineIcon(rel, url) {
    var svgs = window.__OSR_SVGS__;
    return (svgs && svgs[rel]) || url;
  }
  function iconSVG(name, extraClass) {
    var fontAwesome = FONT_AWESOME_ICONS[name];
    if (fontAwesome) {
      var assetBase = (window.__baOpts && window.__baOpts.assetBase)
        || "/_addons/1011095603/things_theme/web/icons";
      var iconCls = "ba-side-icon ba-side-icon--fa" + (extraClass ? " " + extraClass : "");
      return '<i class="' + iconCls + '" style="--rf-side-icon-url:url(\''
        + inlineIcon('oni/icons/fa-' + fontAwesome + '.svg', assetBase + '/fa-' + fontAwesome + '.svg') + '\')" aria-hidden="true"></i>';
    }
    var body = ICONS[name];
    if (!body) return "";
    var cls = "ba-side-icon" + (extraClass ? " " + extraClass : "");
    return '<svg class="' + cls + '" viewBox="0 0 24 24" width="14" height="14" '
         + 'fill="none" stroke="currentColor" stroke-width="1.7" '
         + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
         + body + '</svg>';
  }

  // ---- nav rows -------------------------------------------------------- //
  // Sync row needs an extra <svg> for the success-check overlay that fades
  // in over the cloud icon when a sync completes with real changes. Both
  // glyphs live in a positioned wrapper so we can cross-fade them without
  // shifting the row layout.
  var SYNC_CHECK_SVG =
    '<svg class="ba-sync-check" viewBox="0 0 24 24" width="14" height="14" ' +
      'fill="none" stroke="currentColor" stroke-width="2.2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M5 12.5l4.5 4.5L19 7"/>' +
    '</svg>';

  function makeRow(it) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ba-side-item";
    b.setAttribute("data-cmd", it.cmd);
    if (it.active) b.setAttribute("data-active", "true");
    if (it.cls) b.classList.add(it.cls);
    var iconName = it.icon || it.cmd;
    var iconBlock = (it.cmd === "sync")
      ? '<span class="ba-sync-iconwrap">' + iconSVG(iconName) + SYNC_CHECK_SVG + '</span>'
      : iconSVG(iconName);
    // .ba-side-l-text wraps the label so the sync row can rewrite it in
    // place ("Sync" → "Syncing…" → "Synced") without touching siblings.
    var trAttr = it.trKey ? (' data-oni-tr="' + it.trKey + '" data-oni-tr-fallback="' + String(it.trFallback || it.label || "").replace(/"/g, "&quot;") + '"') : "";
    var inner = iconBlock
              + '<span class="ba-side-l"><span class="ba-side-l-text"' + trAttr + '>'
              + it.label + '</span></span>';
    if (it.dot) inner += '<span class="ba-side-dot"></span>';
    if (it.key) inner += '<span class="ba-side-key">' + it.key + "</span>";
    b.innerHTML = inner;
    var host = (window.OSRHostWin || window.parent).OSR, hover;
    var navigate = host && host.press && /^(decks|browse|stats|settings|add|import|exam)$/.test(it.cmd);
    if (navigate) {
      b.addEventListener("pointerenter", function (e) {
        if (e.pointerType === "mouse") hover = setTimeout(function () { host.prepare(it.cmd); }, 50);
      });
      b.addEventListener("pointerleave", function () { clearTimeout(hover); });
    }
    // :active provides immediate feedback. Only commit navigation after
    // the pager has had the chance to cancel a drag.
    b.addEventListener("click", function (e) {
      e.preventDefault();
      if (navigate) host.press(it.cmd, window);
      else send(it.cmd);
    });
    return b;
  }

  // Morphing "New deck" row. Idle: looks like any sidebar action row. Active:
  // the label swaps for an inline input — Enter creates, Esc/blur cancels.
  // The icon column anchors the transition so nothing jumps. We hold the open
  // state on the wrapper element and toggle a single `data-state` so all
  // transitions are CSS-driven.
  function makeNewDeckRow() {
    var row = document.createElement("div");
    row.className = "ba-side-item ba-side-act ba-side-newdeck";
    row.setAttribute("data-cmd", "create");
    row.setAttribute("data-state", "idle");
    // The icon slot holds two SVGs stacked in the same 14×14 box: the
    // idle plus and the active submit (right arrow). They cross-fade as
    // the state changes — the shared horizontal stroke of both glyphs
    // makes the swap read as a morph rather than a flicker.
    //
    // Label + input share their own flex slot so they overlap in place;
    // CSS fades one in as the other fades out — no layout shift.
    row.innerHTML =
      '<span class="ba-side-newdeck-icons" aria-hidden="true">' +
        iconSVG("create", "ba-side-newdeck-icon--plus") +
        iconSVG("submit", "ba-side-newdeck-icon--submit") +
      '</span>' +
      '<span class="ba-side-newdeck-swap">' +
        window.onigiriTemplate('<span class="ba-side-newdeck-label">New deck</span>') +
        '<input type="text" class="ba-side-newdeck-input" autocomplete="off" ' +
          window.onigiriTemplate('spellcheck="false" placeholder="Name a deck…" tabindex="-1" />') +
      '</span>';

    var input = row.querySelector(".ba-side-newdeck-input");
    var iconBtn = row.querySelector(".ba-side-newdeck-icons");

    function open() {
      if (row.getAttribute("data-state") === "active") { input.focus(); return; }
      row.setAttribute("data-state", "active");
      input.removeAttribute("tabindex");
      // Defer focus one frame so the layout swap finishes before the caret
      // is placed — otherwise the input can scroll its parent.
      requestAnimationFrame(function () { input.focus(); });
    }
    function close() {
      row.setAttribute("data-state", "idle");
      input.setAttribute("tabindex", "-1");
      input.value = "";
    }
    function submit() {
      var name = input.value.trim();
      if (!name) { close(); return; }
      send("create:" + name);
      // The Python handler calls mw.reset(); the deck list will refresh.
      close();
    }

    // Click on the row (outside the input/icon) opens it.
    row.addEventListener("click", function (e) {
      if (row.getAttribute("data-state") === "active") return;
      e.preventDefault();
      open();
    });
    // Keyboard activation when the row itself is focused (idle state).
    row.tabIndex = 0;
    row.addEventListener("keydown", function (e) {
      if (row.getAttribute("data-state") === "idle" &&
          (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        open();
      }
    });

    input.addEventListener("click", function (e) { e.stopPropagation(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
      else if (e.key === "Escape") { e.preventDefault(); close(); }
    });
    input.addEventListener("blur", function () {
      // Defer so other in-flight handlers (e.g. our own submit) run first.
      setTimeout(function () {
        if (document.activeElement !== input) close();
      }, 80);
    });

    // In active state the icon doubles as a submit affordance — clicking
    // it is equivalent to pressing Enter from the input. mousedown's
    // preventDefault keeps the input focused so the submit reads its
    // current value (and avoids the blur-then-close race).
    iconBtn.addEventListener("mousedown", function (e) {
      if (row.getAttribute("data-state") === "active") e.preventDefault();
    });
    iconBtn.addEventListener("click", function (e) {
      if (row.getAttribute("data-state") !== "active") return; // idle: let it bubble
      e.preventDefault();
      e.stopPropagation();
      submit();
    });

    // Public hook used by the Python handler when "ba:create" comes from a
    // keyboard shortcut or external trigger.
    window.__baFocusNewDeck = open;

    return row;
  }

  // ---- active-cards donut ----------------------------------------------- //
  var DONUT_STATES = [
    { key: "new",        label: window.onigiriText("New"),        cls: "new" },
    { key: "learning",   label: window.onigiriText("Learning"),   cls: "learning" },
    { key: "relearning", label: window.onigiriText("Relearning"), cls: "relearning" },
    { key: "young",      label: window.onigiriText("Young"),      cls: "young" },
    { key: "mature",     label: window.onigiriText("Mature"),     cls: "mature" },
  ];
  function openDonutState(key) {
    send("donut-open:" + key);
  }

  function buildDonut() {
    var wrap = document.createElement("div");
    wrap.className = "ba-side-donut-block";
    var segments = '';
    for (var j = 0; j < DONUT_STATES.length; j++) {
      segments += '<circle class="ba-side-donut-segment ba-side-donut-segment--'
        + DONUT_STATES[j].cls + '" data-donut-segment="'
        + DONUT_STATES[j].key + '" cx="50" cy="50" r="40" pathLength="100" />';
    }
    wrap.innerHTML =
      '<div class="ba-side-section-title">' +
        window.onigiriTemplate('<span>Active cards</span>') +
      '</div>' +
      '<div class="ba-side-donut-row">' +
        '<div class="ba-side-donut-ring" data-donut-ring>' +
          '<svg class="ba-side-donut-svg" viewBox="0 0 100 100" aria-hidden="true">' +
            '<circle class="ba-side-donut-track" cx="50" cy="50" r="40" pathLength="100" />' +
            segments +
          '</svg>' +
          '<div class="ba-side-donut-core">' +
            '<strong data-donut-total>—</strong>' +
          '</div>' +
        '</div>' +
        '<ul class="ba-side-donut-legend"></ul>' +
      '</div>';
    var legend = wrap.querySelector(".ba-side-donut-legend");
    for (var i = 0; i < DONUT_STATES.length; i++) {
      var s = DONUT_STATES[i];
      var li = document.createElement("li");
      li.className = "ba-side-donut-item ba-side-donut-item--" + s.cls;
      li.setAttribute("role", "button");
      li.setAttribute("tabindex", "0");
      li.innerHTML =
        '<span class="ba-side-donut-dot"></span>' +
        '<span class="ba-side-donut-l">' + s.label + '</span>' +
        '<span class="ba-side-donut-v" data-donut-v="' + s.key + '">—</span>';
      (function (key) {
        li.addEventListener("click", function () { openDonutState(key); });
        li.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDonutState(key);
          }
        });
      })(s.key);
      legend.appendChild(li);
    }
    return wrap;
  }

  function renderDonut(states) {
    var scope = document.querySelector(".ba-side");
    if (!states || !scope) return;
    var i, total = 0;
    for (i = 0; i < DONUT_STATES.length; i++) total += (states[DONUT_STATES[i].key] || 0);

    var totalEl = scope.querySelector("[data-donut-total]");
    if (totalEl) {
      var totalText = fmtNum(total);
      totalEl.textContent = totalText;
      totalEl.style.fontSize = "";
      totalEl.classList.toggle("is-compact", totalText.length >= 4);
      totalEl.classList.toggle("is-tiny", totalText.length >= 6);
      totalEl.classList.toggle("is-micro", totalText.length >= 7);
      var fitDonutTotal = function () {
        if (!totalEl.isConnected) return;
        var rEl = totalEl.closest && totalEl.closest("[data-donut-ring]");
        var maxW = rEl && rEl.clientWidth ? Math.floor(rEl.clientWidth * 0.58) : 45;
        var sw = totalEl.scrollWidth || totalEl.getBoundingClientRect().width;
        if (sw > maxW && maxW > 0) {
          var cur = parseFloat(window.getComputedStyle(totalEl).fontSize) || 14;
          var next = Math.max(8, Math.floor(cur * (maxW / sw) * 10) / 10);
          totalEl.style.fontSize = next + "px";
        }
      };
      fitDonutTotal();
      if (window.requestAnimationFrame) window.requestAnimationFrame(fitDonutTotal);
    }

    var ring = scope.querySelector("[data-donut-ring]");
    if (ring) {
      var cursor = 0;
      for (i = 0; i < DONUT_STATES.length; i++) {
        var amount = states[DONUT_STATES[i].key] || 0;
        var percent = total ? (amount / total) * 100 : 0;
        var segment = ring.querySelector(
          '[data-donut-segment="' + DONUT_STATES[i].key + '"]'
        );
        if (segment) {
          if (percent > 0) {
            // Large slices get a true arc with rounded, separated ends.
            // Tiny slices become a round dot centered in their allocation,
            // matching the compact reference without disappearing entirely.
            var gap = Math.min(5, percent * 0.72);
            var length = percent <= 5.5 ? 0.01 : Math.max(0.01, percent - gap);
            var start = percent <= 5.5
              ? cursor + percent / 2
              : cursor + gap / 2;
            segment.style.strokeDasharray = length.toFixed(2) + ' '
              + (100 - length).toFixed(2);
            segment.style.strokeDashoffset = (-start).toFixed(2);
            segment.style.opacity = '1';
          } else {
            segment.style.strokeDasharray = '0 100';
            segment.style.opacity = '0';
          }
        }
        cursor += percent;
      }
    }

    var vEls = scope.querySelectorAll("[data-donut-v]");
    for (i = 0; i < vEls.length; i++) {
      var k = vEls[i].getAttribute("data-donut-v");
      vEls[i].textContent = fmtNum(states[k] || 0);
    }
    var legendItems = scope.querySelectorAll(".ba-side-donut-item");
    for (i = 0; i < legendItems.length; i++) {
      var cls = DONUT_STATES[i] ? DONUT_STATES[i].label : "";
      legendItems[i].title = cls + ": " + fmtNum(states[DONUT_STATES[i].key] || 0) + " cards — click to browse";
    }
  }

  // ---- recent progress ------------------------------------------------- //
  function buildProgress() {
    var wrap = document.createElement("div");
    wrap.className = "ba-side-progress-block";
    var bars = "";
    for (var i = 0; i < 14; i++) {
      bars += '<span class="ba-side-progress-col"><i data-progress-bar="' + i + '"></i></span>';
    }
    wrap.innerHTML =
      '<div class="ba-side-section-title">' +
        window.onigiriTemplate('<span>Progress</span>') +
        window.onigiriTemplate('<span class="ba-side-progress-meta"><b data-x="streak">—</b>d streak</span>') +
      '</div>' +
      '<div class="ba-side-progress-chart">' + bars + '</div>' +
      window.onigiriTemplate('<div class="ba-side-progress-days"><span>14 days ago</span><span>Today</span></div>');
    return wrap;
  }

  function renderProgress(values) {
    if (!values || !values.length) return;
    var peak = Math.max.apply(Math, values.concat([1]));
    var bars = document.querySelectorAll("[data-progress-bar]");
    for (var i = 0; i < bars.length; i++) {
      var count = Number(values[i] || 0);
      var height = count ? Math.max(8, (count / peak) * 100) : 3;
      bars[i].style.height = height + "%";
      bars[i].classList.toggle("is-empty", count === 0);
      bars[i].title = fmtNum(count) + " cards reviewed";
    }
    var chart = document.querySelector(".ba-side-progress-chart");
    if (chart) chart.classList.toggle("is-blank", !values.some(function (v) { return +v > 0; }));
  }

  // ---- tasks checklist ---------------------------------------------------- //
  function taskEncode(text) {
    try { return encodeURIComponent(text); } catch (e) { return text; }
  }

  function buildTasks() {
    var wrap = document.createElement("div");
    wrap.className = "ba-side-tasks-block";
    wrap.innerHTML =
      '<div class="ba-side-section-title">' +
        window.onigiriTemplate('<span>Tasks</span>') +
        window.onigiriTemplate('<button type="button" class="ba-side-tasks-add-btn" aria-label="Add task">') +
          '<svg class="ba-side-tasks-add-icon" viewBox="0 0 24 24" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M5 12h14"/><path d="M12 5v14"/>' +
          '</svg>' +
        '</button>' +
      '</div>' +
      '<form class="ba-side-tasks-form" style="display:none;">' +
        window.onigiriTemplate('<input type="text" class="ba-side-tasks-input" placeholder="New task…" maxlength="200" />') +
      '</form>' +
      '<ul class="ba-side-tasks-list"></ul>';

    var addBtn = wrap.querySelector(".ba-side-tasks-add-btn");
    var form = wrap.querySelector(".ba-side-tasks-form");
    var input = wrap.querySelector(".ba-side-tasks-input");

    addBtn.addEventListener("click", function () {
      var open = form.style.display !== "none";
      form.style.display = open ? "none" : "block";
      if (!open) input.focus();
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      send("task-add:" + taskEncode(v));
      input.value = "";
      form.style.display = "none";
    });

    renderTasks(window.__baTasksData || []);
    return wrap;
  }

  function buildReadyToGo() {
    var wrap = document.createElement("div");
    wrap.className = "ba-side-ready-block";
    wrap.innerHTML = window.onigiriTemplate('<div class="ba-side-section-title"><span>Ready to go</span></div>');
    var actions = document.createElement("div");
    actions.className = "ba-side-ready-actions";
    [
      { cmd: "ready:inbox", label: window.onigiriText("Inbox"), icon: "ready_inbox" },
      { cmd: "ready:warm_up", label: window.onigiriText("Warm up"), icon: "ready_warm_up" },
      { cmd: "ready:today", label: window.onigiriText("Today"), icon: "ready_today" },
      { cmd: "ready:cool_down", label: window.onigiriText("Cool-Down"), icon: "ready_cool_down" }
    ].forEach(function (it) { actions.appendChild(makeRow(it)); });
    wrap.appendChild(actions);
    return wrap;
  }

  // The action grid is page 1 of a sideways pager; page 2 holds Onigiri's
  // four "Ready to go" decks. Swipe (touch or trackpad) or use the dots;
  // it always opens on page 1. Phones keep the grid as the bottom tab bar
  // (CSS flattens the pager there).
  function buildActionPager(actions) {
    var pager = document.createElement("div");
    pager.className = "ba-side-pager";
    var track = document.createElement("div");
    track.className = "ba-side-pager-track";
    track.setAttribute("aria-roledescription", "carousel");
    actions.classList.add("ba-side-pager-page");
    var ready = document.createElement("nav");
    ready.className = "ba-side-ready-actions ba-side-pager-page";
    ready.setAttribute("aria-label", window.onigiriText("Ready to go"));
    [
      { cmd: "ready:inbox", label: window.onigiriText("Inbox"), icon: "ready_inbox" },
      { cmd: "ready:warm_up", label: window.onigiriText("Warm up"), icon: "ready_warm_up" },
      { cmd: "ready:today", label: window.onigiriText("Today"), icon: "ready_today" },
      { cmd: "ready:cool_down", label: window.onigiriText("Cool-Down"), icon: "ready_cool_down" }
    ].forEach(function (it) { ready.appendChild(makeRow(it)); });
    track.appendChild(actions);
    track.appendChild(ready);
    pager.appendChild(track);

    var dots = document.createElement("div");
    dots.className = "ba-side-pager-dots";
    var names = [window.onigiriText("Actions"), window.onigiriText("Ready to go")];
    names.forEach(function (n, i) {
      var d = document.createElement("button");
      d.type = "button";
      d.className = "ba-side-pager-dot";
      d.setAttribute("aria-label", n);
      d.addEventListener("click", function () { go(i); });
      dots.appendChild(d);
    });
    pager.appendChild(dots);

    function page() { return track.clientWidth ? Math.round(track.scrollLeft / track.clientWidth) : 0; }
    function paint() {
      var p = page();
      Array.prototype.forEach.call(dots.children, function (d, i) { d.setAttribute("aria-current", i === p ? "true" : "false"); });
      actions.inert = p !== 0; ready.inert = p !== 1;
    }
    function go(i) {
      var smooth = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      track.scrollTo({ left: i * track.clientWidth, behavior: smooth ? "smooth" : "auto" });
    }
    // The dots follow the swipe as it happens: --p runs 0 → 1 with the scroll.
    var t = null, raf = 0;
    function follow() {
      raf = 0;
      var w = track.clientWidth, p = w ? Math.max(0, Math.min(1, track.scrollLeft / w)) : 0;
      dots.style.setProperty("--p", p.toFixed(4));
    }
    track.addEventListener("scroll", function () {
      if (!raf) raf = requestAnimationFrame(follow);
      clearTimeout(t); t = setTimeout(paint, 60);
    }, { passive: true });
    // a mouse with no sideways scroll: drag the page across
    var drag = null;
    track.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      drag = { x: e.clientX, left: track.scrollLeft, moved: false };
    });
    window.addEventListener("pointermove", function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      if (Math.abs(dx) > 6) { drag.moved = true; track.classList.add("is-dragging"); track.scrollLeft = drag.left - dx; }
    });
    window.addEventListener("pointerup", function () {
      if (!drag) return;
      var moved = drag.moved, from = Math.round(drag.left / (track.clientWidth || 1));
      track.classList.remove("is-dragging");
      if (moved) {
        var delta = track.scrollLeft - drag.left;
        go(Math.abs(delta) > track.clientWidth * 0.2 ? (delta > 0 ? 1 : 0) : from);
        // swallow the click that ends a drag
        var stop = function (ev) { ev.stopPropagation(); ev.preventDefault(); track.removeEventListener("click", stop, true); };
        track.addEventListener("click", stop, true);
        // a drag released outside the track sends no click: don't eat the next real one
        setTimeout(function () { track.removeEventListener("click", stop, true); }, 0);
      }
      drag = null;
    });
    pager.addEventListener("keydown", function (e) {
      if (e.target.closest && e.target.closest(".ba-side-newdeck-input")) return;
      if (e.key === "ArrowRight" && page() === 0) { go(1); e.preventDefault(); }
      else if (e.key === "ArrowLeft" && page() === 1) { go(0); e.preventDefault(); }
    });
    setTimeout(function () { follow(); paint(); }, 0);
    return pager;
  }

  function renderTasks(tasks) {
    var list = document.querySelector(".ba-side-tasks-list");
    if (!list) return;
    list.innerHTML = "";
    if (!tasks || !tasks.length) {
      var empty = document.createElement("li");
      empty.className = "ba-side-tasks-empty";
      empty.textContent = window.onigiriText("No tasks yet.");
      list.appendChild(empty);
      return;
    }
    for (var i = 0; i < tasks.length; i++) {
      (function (t) {
        var li = document.createElement("li");
        li.className = "ba-side-task" + (t.done ? " ba-side-task--done" : "");

        var box = document.createElement("button");
        box.type = "button";
        box.className = "ba-side-task-box";
        box.setAttribute("aria-label", t.done ? window.onigiriText("Mark not done") : window.onigiriText("Mark done"));
        box.setAttribute("aria-pressed", t.done ? "true" : "false");
        box.addEventListener("click", function () { send("task-toggle:" + t.id); });

        var label = document.createElement("span");
        label.className = "ba-side-task-text";
        label.textContent = t.text;

        var del = document.createElement("button");
        del.type = "button";
        del.className = "ba-side-task-del";
        del.setAttribute("aria-label", window.onigiriText("Remove task"));
        del.innerHTML =
          '<svg class="ba-side-task-del-icon" viewBox="0 0 24 24" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>' +
          '</svg>';
        del.addEventListener("click", function () { send("task-remove:" + t.id); });

        li.appendChild(box);
        li.appendChild(label);
        li.appendChild(del);
        list.appendChild(li);
      })(tasks[i]);
    }
  }

  function build() {
    var aside = document.createElement("aside");
    aside.className = "ba-side";
    var sidebarOpts = (window.__baOpts && window.__baOpts.sidebar) || {};
    var heroStat = sidebarOpts.heroStat;
    if (heroStat !== "due" && heroStat !== "new" && heroStat !== "learn") heroStat = "all";
    var HERO_LABELS = {
      all: window.onigiriText("To Study Today"),
      due: window.onigiriText("Due Today"),
      new: window.onigiriText("New Cards"),
      learn: window.onigiriText("In Learning")
    };

    aside.innerHTML = ''
      // Hero — a single configurable stat (Settings → sidebar_hero_stat).
      + '<div class="ba-side-hero">'
      +   '<div class="ba-side-hero-label">' + HERO_LABELS[heroStat] + '</div>'
      +   '<div class="ba-side-hero-num">'
      +     '<span class="ba-side-hero-n" data-x="' + heroStat + '">—</span>'
      +     window.onigiriTemplate('<span class="ba-side-hero-unit">cards</span>')
      +   '</div>'
      + '</div>';

    // Settings → Appearance → sidebar hero off: drop the block entirely.
    if (sidebarOpts.hero === false) {
      var heroEl = aside.querySelector(".ba-side-hero");
      if (heroEl) heroEl.remove();
    }

    // Command-K palette launcher. Rendered as a button styled like a
    // search input so it reads as "click here to search anything", and
    // hints the ⌘K shortcut on the right. Actual palette UI is in
    // web/cmdk.js (injected on every themed page). Sending the pycmd
    // routes through Python so any open embed (AddCards/Browser/Stats/
    // Settings) is torn down before the palette opens.
    var cmdk = document.createElement("button");
    cmdk.type = "button";
    cmdk.className = "ba-side-cmdk";
    cmdk.setAttribute("aria-label", window.onigiriText("Open command palette"));
    // Mac users see ⌘K; everyone else sees Ctrl+K (both bindings fire).
    var modGlyph = /Mac|iPod|iPhone|iPad/i.test(navigator.platform || "")
      ? '<span class="ba-side-cmdk-key">⌘</span>'
      : '<span class="ba-side-cmdk-key ba-side-cmdk-key--w">Ctrl</span>';
    cmdk.innerHTML =
      '<svg class="ba-side-cmdk-ico" viewBox="0 0 24 24" width="14" height="14" ' +
        'fill="none" stroke="currentColor" stroke-width="1.7" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>' +
      '</svg>' +
      window.onigiriTemplate('<span class="ba-side-cmdk-l">Search anything…</span>') +
      '<span class="ba-side-cmdk-kbd">' +
        modGlyph +
        '<span class="ba-side-cmdk-key">K</span>' +
      '</span>';
    cmdk.addEventListener("click", function (e) {
      e.preventDefault();
      // Always route through Python so it can pick the right host: mw.web
      // when there's no embed, or the dedicated cmdk_overlay when an embed
      // (Browse/Add/Stats/Settings) is up. Opening __baCmdkOpen directly in
      // mw.web would render the palette behind the embed.
      send("cmdk-open");
    });
    // Settings → Windows → "Command palette" off: no pill, no hotkey hint.
    if (!(window.__baOpts && window.__baOpts.cmdk === false)) {
      aside.appendChild(cmdk);
    }

    // The six primary actions stay compact in a two-column grid.
    var actions = document.createElement("nav");
    actions.className = "ba-side-actions-grid";
    [
      { cmd: "decks",  label: window.onigiriText("Decks"),  trKey: "decks",  trFallback: "Decks",  key: "D", active: true },
      { cmd: "add",    label: window.onigiriText("Add"),    trKey: "add",    trFallback: "Add",    key: "A" },
      { cmd: "browse", label: window.onigiriText("Browse"), trKey: "browse", trFallback: "Browse", key: "B" },
      { cmd: "stats",  label: window.onigiriText("Stats"),  trKey: "stats",  trFallback: "Stats",  key: "T" },
    ].forEach(function (it) { actions.appendChild(makeRow(it)); });
    actions.appendChild(makeNewDeckRow());
    actions.appendChild(makeRow({ cmd: "import", label: window.onigiriText("Import file"), cls: "ba-side-act" }));
    aside.appendChild(buildActionPager(actions));
    // Socratic Review: exam practice, a full-width row under the grid
    // (phones reach it from More; the tab bar has no room).
    aside.appendChild(makeRow({ cmd: "exam", label: window.onigiriText("Exam practice"), cls: "ba-side-exam" }));
    var readRow = makeRow({ cmd: "reading", label: window.onigiriText("Reading"), cls: "ba-side-exam" });
    readRow.classList.add("ba-side-reading");
    aside.appendChild(readRow);

    // Personal planning and study charts follow the navigation, mirroring
    // Things' information-dense but calm sidebar hierarchy.
    if (sidebarOpts.ready !== false) aside.appendChild(buildReadyToGo());
    if (sidebarOpts.tasks !== false) aside.appendChild(buildTasks());
    if (sidebarOpts.donut !== false) aside.appendChild(buildDonut());
    if (sidebarOpts.progress !== false) aside.appendChild(buildProgress());

    // Foot — sync + settings.
    var foot = document.createElement("div");
    foot.className = "ba-side-foot";
    [
      { cmd: "sync",     label: window.onigiriText("Sync"),     trKey: "sync",     trFallback: "Sync",     key: window.onigiriText("Y"), dot: true },
      { cmd: "settings", label: window.onigiriText("Settings"), trKey: "settings", trFallback: "Settings", key: ",", cls: "ba-side-settings" },
    ].forEach(function (it) { foot.appendChild(makeRow(it)); });
    aside.appendChild(foot);

    return aside;
  }

  // ---- state cache (so Python can push before the DOM is built) ------- //
  var pending = { standing: null, active: null, sync: null, tasks: null };

  function applyStanding(d) {
    if (!d) return;
    var keys = ["streak", "all", "due", "new", "learn", "today", "todayMin", "total", "dueTotal"];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var els = document.querySelectorAll('[data-x="' + k + '"]');
      if (!els.length) continue;
      var v = d[k];
      var txt = (typeof v === "number") ? fmtNum(v) : (v == null ? "—" : String(v));
      for (var j = 0; j < els.length; j++) els[j].textContent = txt;
    }
    // 7-day mini-grid (oldest → today). Each entry true/false.
    if (d.last7 && d.last7.length === 7) {
      var dots = document.querySelectorAll(".ba-side-7d-dot");
      for (var k2 = 0; k2 < 7; k2++) {
        if (!dots[k2]) continue;
        dots[k2].classList.toggle("ba-on", !!d.last7[k2]);
      }
    }
    // In single-deck mode the hero owns Due/New/Learning, so hide the
    // sidebar copy to avoid doubling the same numbers.
    var aside = document.querySelector(".ba-side");
    if (aside) aside.classList.toggle("ba-side--single", !!d.singleDeck);

    if (d.states) renderDonut(d.states);
    if (d.last14) renderProgress(d.last14);
  }
  function applyActive(cmd) {
    var els = document.querySelectorAll(".ba-side-item");
    for (var i = 0; i < els.length; i++) {
      if (els[i].getAttribute("data-cmd") === cmd) els[i].setAttribute("data-active", "true");
      else els[i].removeAttribute("data-active");
      if (els[i].hasAttribute("data-active")) els[i].setAttribute("aria-current", "page");
      else els[i].removeAttribute("aria-current");
    }
  }
  // The sync row drives a small state machine:
  //
  //   idle  ──click──▶  active  ──result(ok)──▶  reveal-ok   ──▶  idle
  //                          └──result(noop)──▶ reveal-noop ──▶  idle
  //                          └──result(error)─▶ reveal-err  ──▶  idle
  //
  // applySync() owns the standing class state (pending/full/active) and
  // the resting label. applySyncResult() owns the brief "Synced" reveal
  // — and during that reveal it locks the label so applySync() can't
  // overwrite it from a parallel `gui_hooks.sync_did_finish` refresh.
  var syncResultTimer = null;

  function applySync(state) {
    var el = document.querySelector('.ba-side-item[data-cmd="sync"]');
    if (!el) return;
    var revealing = el.hasAttribute("data-sync-result");
    var text = el.querySelector(".ba-side-l-text");
    el.classList.remove("ba-sync-pending", "ba-sync-full");
    // Keep the spin going while the reveal plays — it cross-fades into
    // the check, no abrupt stop.
    if (!revealing) el.classList.remove("ba-sync-active");
    if (state === "pending") el.classList.add("ba-sync-pending");
    else if (state === "full") el.classList.add("ba-sync-full");
    else if (state === "active") {
      el.classList.add("ba-sync-active");
      if (text && !revealing) text.textContent = window.onigiriText("Syncing…");
    } else if (!revealing && text) {
      text.textContent = window.onigiriText("Sync");
    }
  }

  function applySyncProgress(d) {
    // Anki's `progress.normal_sync.stage` is a localized full sentence
    // ("Checking…", "Uploading notes…") that would jitter the row width
    // if shown directly. We stash it on a data attr for inspection /
    // future use; the visible feedback is the spinning icon + "Syncing…"
    // label, which is enough to convey "work is in flight."
    if (!d) return;
    var el = document.querySelector('.ba-side-item[data-cmd="sync"]');
    if (!el) return;
    if (d.stage) el.setAttribute("data-sync-stage", d.stage);
    if (d.added) el.setAttribute("data-sync-added", d.added);
    if (d.removed) el.setAttribute("data-sync-removed", d.removed);
  }

  function applySyncResult(kind) {
    var el = document.querySelector('.ba-side-item[data-cmd="sync"]');
    if (!el) return;
    var text = el.querySelector(".ba-side-l-text");
    el.setAttribute("data-sync-result", kind);
    // Different reveals for "real changes happened" vs "heartbeat / no
    // changes" vs "error" — see styles below for the actual motion.
    if (kind === "ok" && text) text.textContent = window.onigiriText("Synced");
    else if (kind === "error" && text) text.textContent = window.onigiriText("Sync failed");
    // "noop" — keep the label as it was (usually "Syncing…"); we let it
    // fade back to "Sync" with the icon's settle bounce.

    var hold = (kind === "noop") ? 800 : 1800;
    clearTimeout(syncResultTimer);
    syncResultTimer = setTimeout(function () {
      el.removeAttribute("data-sync-result");
      el.classList.remove("ba-sync-active");
      el.removeAttribute("data-sync-stage");
      el.removeAttribute("data-sync-added");
      el.removeAttribute("data-sync-removed");
      var t = el.querySelector(".ba-side-l-text");
      if (t) t.textContent = window.onigiriText("Sync");
    }, hold);
  }

  function renderOnigiriHub(aside) {
    if (!aside) aside = document.querySelector(".ba-side");
    if (!aside) return;
    var host = window.OSRHostWin || window.parent;
    var Oni = host && host.OSROnigiri;
    var Addons = host && host.OSRAddons;
    if (!Oni || !Oni.getConfig) return;
    var cfg = Oni.getConfig();
    var isRight = cfg.sidebarPosition === "right";
    aside.classList.toggle("is-right", isRight);
    document.body.classList.toggle("ba-side-right", isRight);

    var old = aside.querySelector(".ba-side-oni-hub");
    var stripPref = cfg.things_theme && cfg.things_theme.sidebar_games_strip;
    var anyActive = typeof Oni.hasActiveGame === "function" ? Oni.hasActiveGame(cfg) : false;
    var showStrip = stripPref === false ? false : (stripPref === true || anyActive);
    if (!showStrip) { if (old) old.remove(); return; }
    var hub = old;
    if (!hub) {
      hub = document.createElement("div");
      hub.className = "ba-side-oni-hub";
      var foot = aside.querySelector(".ba-side-foot");
      if (foot) aside.insertBefore(hub, foot);
      else aside.appendChild(hub);
    }

    function lineIco(d) {
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;vertical-align:-2px">' + d + '</svg>';
    }
    var ICO_NOOK = lineIco('<path d="M3 10h18l-1.5 9a2 2 0 0 1-2 1.7h-11a2 2 0 0 1-2-1.7L3 10Z"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>');
    var ICO_HEX = lineIco('<polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2"/>');
    var ICO_MON = lineIco('<circle cx="12" cy="12" r="9"/><path d="M3 12h6m6 0h6"/><circle cx="12" cy="12" r="3"/>');
    var ICO_POMO = lineIco('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6"/>');
    var ICO_KIT = lineIco('<path d="M4 11h16v2a8 8 0 0 1-16 0v-2Z"/><path d="M6 11V8a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3"/>');
    var ICO_HASHI = lineIco('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>');
    var ICO_PREP = lineIco('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>');
    var ICO_ADDON = lineIco('<path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><rect x="6" y="6" width="12" height="12" rx="2"/>');
    var ICO_MAIL = lineIco('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>');

    // The games (and their level line) come with the optional games pack.
    var games = !!(Oni.pack && Oni.pack.on() && Oni.nook);
    var src = cfg.profile_level_game || "nook";
    var lvlText = !games ? "" : ICO_NOOK + " <span>Nook Lv " + Oni.nook.getProgress().level + " · " + (cfg.restaurant_level.taiyaki_coins || 0) + "</span>";
    var openLvl = function () { Oni.openNook(); };
    if (!games) {
      lvlText = "";
    } else if (src === "hexagon") {
      var hl = Oni.hexagon.levelFromLands(Object.keys(Oni.hexagon.getState().tiles || {}).length);
      lvlText = ICO_HEX + " <span>Hexagon Lv " + hl + " · " + (Oni.hexagon.getState().hex_coins || 0) + "</span>";
      openLvl = function () { Oni.openHexagon(); };
    } else if (src === "onigimon") {
      var mon = Oni.onigimon.activeCompanion();
      lvlText = ICO_MON + " <span>" + (mon ? ((mon.nickname || mon.name) + " Lv " + (mon.level || 1)) : "Onigimon") + "</span>";
      openLvl = function () { Oni.openOnigimon(); };
    }

    var unread = Oni.comms ? Oni.comms.unreadCount() : 0;
    var pst = Oni.pomodoro.state();
    var pMin = Math.floor(Math.max(0, pst.remainingSec || 0) / 60);
    var pSec = Math.round(Math.max(0, pst.remainingSec || 0) % 60);
    var pClock = pMin + ":" + (pSec < 10 ? "0" : "") + pSec;

    // Optional secondary Onigiri Profile bar (off by default — top .osr-prof is the unified profile card)
    var profHtml = "";
    if (games && cfg.g_nook_profile_bar === true) {
      var nookP = Oni.nook.getProgress();
      var pStyle = cfg.profileStyle || "ring";
      var pMode = cfg.profilePictureMode || "image";
      var cType = cfg.profilePictureContentType || "image";
      var isDark = document.documentElement.getAttribute("data-rf-theme") === "dark";
      var picData = isDark ? (cfg.profilePictureDataDark || cfg.profilePictureDataLight) : (cfg.profilePictureDataLight || cfg.profilePictureDataDark);
      var picCol = isDark ? (cfg.profilePictureColorDark || "#475569") : (cfg.profilePictureColorLight || "#cbd5e1");
      var ringCol = isDark ? (cfg.profileRingColorDark || "#38bdf8") : (cfg.profileRingColorLight || "#0077c8");
      var ringCss = pStyle === "ring" ? ("box-shadow:0 0 0 2.5px " + ringCol + ";") : "";
      var avBg = pMode === "accent" ? "var(--rf-accent,#0077c8)" : pMode === "color" ? picCol : (picData ? "transparent" : picCol);
      var avInner = "";
      if (pMode === "image" && cType === "image" && picData) {
        avInner = '<img src="' + escH(picData) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">';
      } else {
        avInner = '<span style="font-weight:700;font-size:13px;color:#fff;">' + escH((cfg.profilePictureLetter || cfg.userName || "U")[0].toUpperCase()) + '</span>';
      }
      var showBar = pStyle === "bar" || cfg.g_nook_profile_bar === true;
      var nameFont = cfg.profileNameFont ? ("font-family:" + cfg.profileNameFont + ",sans-serif;") : "";
      var nameSize = cfg.profileNameSize ? ("font-size:" + Math.max(11, Math.min(20, Number(cfg.profileNameSize))) + "px;") : "font-size:12px;";
      var lvlSize = cfg.profileLevelSize ? ("font-size:" + Math.max(9.5, Math.min(15, Number(cfg.profileLevelSize))) + "px;") : "font-size:10.5px;";
      var barFill = cfg.profileLevelBarMode === "custom" && cfg.profileLevelBarCustomColor
        ? cfg.profileLevelBarCustomColor
        : cfg.profileLevelBarMode === "gradient"
          ? ("linear-gradient(90deg," + ringCol + ",#a855f7)")
          : ringCol;
      // Profile settings can arrive in an imported theme or profile file: escape them.
      avBg = escH(avBg); ringCss = escH(ringCss); nameFont = escH(nameFont); barFill = escH(barFill);
      profHtml =
        '<div class="ba-side-oni-prof is-' + escH(pStyle) + '" style="display:flex;align-items:center;gap:9px;margin-bottom:8px;cursor:pointer;" title="Open Profile Card">' +
          '<div style="width:30px;height:30px;border-radius:50%;flex:0 0 30px;display:grid;place-items:center;overflow:hidden;background:' + avBg + ';' + ringCss + '">' + avInner + '</div>' +
          '<div style="min-width:0;flex:1;">' +
            '<div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' + nameFont + nameSize + '">' + escH(cfg.userName || "USER") + '</div>' +
            '<div style="opacity:.68;' + lvlSize + '">Level ' + nookP.level + ' · Nook</div>' +
            (showBar ? '<div style="height:4px;border-radius:999px;background:rgba(127,127,127,.2);margin-top:3px;overflow:hidden;"><i style="display:block;height:100%;width:' + nookP.pct + '%;background:' + barFill + ';"></i></div>' : '') +
          '</div>' +
        '</div>';
    }

    hub.innerHTML =
      profHtml +
      (!games ? "" : '<button type="button" class="ba-side-oni-lvl" data-oni-go="level"><span style="display:inline-flex;align-items:center;gap:5px;">' + lvlText + '</span><span style="display:inline-flex;align-items:center;gap:3px;">' + (unread ? (ICO_MAIL + " " + unread) : "›") + '</span></button>') +
      '<div class="ba-side-oni-pills">' +
        '<button type="button" class="ba-side-oni-pill' + (pst.running ? " is-on" : "") + '" data-oni-go="pomo" title="Pomodoro Timer">' + ICO_POMO + ' ' + pClock + '</button>' +
        (!games ? "" :
        '<button type="button" class="ba-side-oni-pill" data-oni-go="nook" title="Nook &amp; Store">' + ICO_NOOK + '</button>' +
        '<button type="button" class="ba-side-oni-pill" data-oni-go="hex" title="Hexagon Land">' + ICO_HEX + '</button>' +
        '<button type="button" class="ba-side-oni-pill' + (Addons && Addons.isInstalled("1908235722") ? " is-on" : "") + '" data-oni-go="mon" title="Onigimon">' + ICO_MON + '</button>' +
        '<button type="button" class="ba-side-oni-pill' + (Addons && Addons.isInstalled("427107295") ? " is-on" : "") + '" data-oni-go="kit" title="Onigiri Kitchen">' + ICO_KIT + '</button>') +
        '<button type="button" class="ba-side-oni-pill" data-oni-go="hashi" title="Hashi Notes">' + ICO_HASHI + '</button>' +
        '<button type="button" class="ba-side-oni-pill" data-oni-go="prep" title="Prep Station">' + ICO_PREP + '</button>' +
        (!games ? "" : '<button type="button" class="ba-side-oni-pill" data-oni-go="addons" title="Add-ons">' + ICO_ADDON + '</button>') +
      '</div>';

    var profEl = hub.querySelector(".ba-side-oni-prof");
    if (profEl) profEl.onclick = function () { if (Oni.openProfileDrawer) Oni.openProfileDrawer(); else Oni.openSettingsPage("profile"); };

    function on(sel, fn) { var b = hub.querySelector(sel); if (b) b.onclick = fn; }
    on('[data-oni-go="level"]', openLvl);
    hub.querySelector('[data-oni-go="pomo"]').onclick = function () {
      var st = Oni.pomodoro.state();
      if (st.running) Oni.pomodoro.pause(); else Oni.pomodoro.start(st.phase === "idle" ? "work" : st.phase);
    };
    on('[data-oni-go="nook"]', function () { Oni.openNook(); });
    on('[data-oni-go="hex"]', function () { Oni.openHexagon(); });
    on('[data-oni-go="mon"]', function () { Oni.openOnigimon(); });
    on('[data-oni-go="kit"]', function () { Oni.openKitchen(); });
    hub.querySelector('[data-oni-go="hashi"]').onclick = function () { Oni.openHashiNotes(); };
    hub.querySelector('[data-oni-go="prep"]').onclick = function () { Oni.openPrepStation(); };
    on('[data-oni-go="addons"]', function () { Oni.openSettingsPage("addons"); });
  }

  function inject() {
    if (document.querySelector(".ba-side")) return;
    var aside = build();
    document.body.insertBefore(aside, document.body.firstChild || null);
    document.body.classList.add("ba-with-side");
    if (pending.standing) applyStanding(pending.standing);
    if (pending.active)   applyActive(pending.active);
    if (pending.sync)     applySync(pending.sync);
    if (pending.tasks)    renderTasks(pending.tasks);
    renderOnigiriHub(aside);
    var host = window.OSRHostWin || window.parent;
    if (host && !aside._oniWired) {
      aside._oniWired = true;
      // The host outlives this screen (and its frame): unhook when the sidebar is gone,
      // or a dead frame keeps re-rendering on every save, review and tick.
      var unPomo = null;
      var off = function () {
        host.removeEventListener("osr-onigiri-save", redraw);
        host.removeEventListener("osr-onigiri-review", redraw);
        if (unPomo) { unPomo(); unPomo = null; }
      };
      var redraw = function () { if (!aside.isConnected) { off(); return; } renderOnigiriHub(); };
      host.addEventListener("osr-onigiri-save", redraw);
      host.addEventListener("osr-onigiri-review", redraw);
      if (host.OSROnigiri && host.OSROnigiri.pomodoro) unPomo = host.OSROnigiri.pomodoro.onChange(redraw);
      if (window.osrDispose) window.osrDispose(off);
    }
  }

  // ---- public hooks ---------------------------------------------------- //
  function fmtNum(n) {
    if (n === null || n === undefined) return "—";
    return (typeof n === "number") ? n.toLocaleString() : String(n);
  }
  window.__baSetStanding = function (d) {
    pending.standing = d || pending.standing;
    applyStanding(d);
  };
  window.__baSetActive = function (cmd) {
    pending.active = cmd;
    applyActive(cmd);
  };
  window.__baSetSync = function (state) {
    pending.sync = state;
    applySync(state);
  };
  window.__baSetSyncProgress = function (d) {
    applySyncProgress(d);
  };
  window.__baSetSyncResult = function (kind) {
    applySyncResult(kind);
  };
  window.__baSetTasks = function (tasks) {
    pending.tasks = tasks || pending.tasks;
    renderTasks(tasks);
  };

  // Bootstrap from the <head>-embedded standing data (set by the addon
  // before any body script runs) — eliminates the eval-vs-IIFE race.
  if (window.__baStandingData) pending.standing = window.__baStandingData;
  if (window.__baTasksData) pending.tasks = window.__baTasksData;

  if (document.readyState !== "loading") inject();
  else document.addEventListener("DOMContentLoaded", inject);

})();
