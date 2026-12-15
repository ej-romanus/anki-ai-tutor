/* Onigiri Reviewer Dock, 7 Custom Flags, Pomodoro Countdown & More Menu */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var O = host && host.OSR;
  var Oni = host && host.OSROnigiri;
  if (!O || !Oni) return;

  var FLAG_DEFS = [
    { num: 1, name: "Red", color: "#ef4444" },
    { num: 2, name: "Orange", color: "#f97316" },
    { num: 3, name: "Green", color: "#22c55e" },
    { num: 4, name: "Blue", color: "#3b82f6" },
    { num: 5, name: "Pink", color: "#ec4899" },
    { num: 6, name: "Turquoise", color: "#14b8a6" },
    { num: 7, name: "Purple", color: "#a855f7" }
  ];

  var openMenu = null; // null | "flags" | "more"

  function currentCard() {
    return (O.rev && O.rev.card) || null;
  }

  function closePop() {
    var doc = W.document;
    var p = doc && doc.getElementById("oni-rv-pop");
    if (p) p.remove();
    openMenu = null;
  }

  function showPopover(kind) {
    var doc = W.document;
    if (openMenu === kind) { closePop(); return; }
    closePop();
    openMenu = kind;

    var cfg = Oni.getConfig();
    var pop = doc.createElement("div");
    pop.id = "oni-rv-pop";
    pop.className = "oni-rv-pop";

    if (kind === "flags") {
      var custom = cfg.onigiri_reviewer_flag_icons || {};
      var card = currentCard();
      var curFlag = card ? (card.flags || 0) : 0;
      FLAG_DEFS.forEach(function (fd) {
        var meta = custom[fd.num] || {};
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-rv-pop-row" + (curFlag === fd.num ? " is-on" : "");
        b.innerHTML = '<span class="oni-rv-flagdot" style="background:' + (meta.color || fd.color) + '"></span>' +
          '<span>' + (meta.label || ("Flag " + fd.num + " · " + fd.name)) + '</span>';
        b.onclick = function () {
          if (card && O.col) {
            O.col.flag([card.id], card.flags === fd.num ? 0 : fd.num);
            O.save();
            var fl = doc.getElementById("_flag");
            if (fl) { fl.hidden = !card.flags; fl.dataset.flag = card.flags || 0; }
          }
          closePop();
        };
        pop.appendChild(b);
      });
    } else {
      var items = [
        { label: "📝 Card Hashi Note", fn: function () {
          var c = currentCard();
          var deckName = (c && O.col && O.col.deck[c.did] && O.col.deck[c.did].name) || "";
          Oni.openHashiNotes({ note: { title: "Card Note" + (deckName ? " · " + deckName.split("::").pop() : ""), deck: deckName, cardId: c ? c.id : null, body: "" } });
        } },
        { label: "✏️ Edit Card", fn: function () { try { W.pycmd && W.pycmd("edit"); } catch (e) {} } },
        { label: "🍅 Toggle Pomodoro", fn: function () {
          var st = Oni.pomodoro.state();
          if (st.running) Oni.pomodoro.pause(); else Oni.pomodoro.start(st.phase === "idle" ? "work" : st.phase);
        } },
        { label: "🧘 Toggle Zen Mode", fn: function () {
          cfg.maxHide = !cfg.maxHide; Oni.save(); Oni.applyChrome(W);
        } },
        { label: "⚙️ Reviewer Settings", fn: function () { Oni.openSettingsPage("reviewer"); } }
      ];
      items.forEach(function (it) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-rv-pop-row";
        b.textContent = it.label;
        b.onclick = function () { closePop(); it.fn(); };
        pop.appendChild(b);
      });
    }
    doc.body.appendChild(pop);
  }

  function formatSec(sec) {
    var s = Math.max(0, Math.round(sec || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  function renderDock() {
    var doc = W.document;
    if (!doc || !doc.body || !doc.body.classList.contains("card")) return;
    var cfg = Oni.getConfig();
    var dockCfg = cfg.reviewer_dock || {};
    var existing = doc.getElementById("oni-rv-dock");
    if (dockCfg.enabled === false) {
      if (existing) existing.remove();
      return;
    }
    if (!existing) {
      existing = doc.createElement("div");
      existing.id = "oni-rv-dock";
      existing.className = "oni-rv-dock";
      doc.body.appendChild(existing);
    }
    existing.innerHTML = "";

    if (dockCfg.show_flags !== false) {
      var fBtn = doc.createElement("button");
      fBtn.type = "button";
      fBtn.className = "oni-rv-btn";
      fBtn.textContent = "⚑ Flags";
      fBtn.onclick = function (e) { e.stopPropagation(); showPopover("flags"); };
      existing.appendChild(fBtn);
    }

    if (dockCfg.show_pomodoro !== false && cfg.pomodoro && cfg.pomodoro.show_reviewer_chip !== false) {
      var st = Oni.pomodoro.state();
      var pBtn = doc.createElement("button");
      pBtn.type = "button";
      pBtn.className = "oni-rv-btn" + (st.running ? " is-active" : "");
      pBtn.dataset.oniPomoPill = "1";
      pBtn.textContent = (st.phase === "short_break" || st.phase === "long_break" ? "☕ " : "🍅 ") + formatSec(st.remainingSec);
      pBtn.title = st.running ? "Click to pause Pomodoro" : "Click to start Pomodoro focus";
      pBtn.onclick = function () {
        var cur = Oni.pomodoro.state();
        if (cur.running) Oni.pomodoro.pause(); else Oni.pomodoro.start(cur.phase === "idle" ? "work" : cur.phase);
      };
      existing.appendChild(pBtn);
    }

    if (dockCfg.show_tutor !== false) {
      var tBtn = doc.createElement("button");
      tBtn.type = "button";
      tBtn.className = "oni-rv-btn";
      tBtn.textContent = "✨ Tutor";
      tBtn.onclick = function () { try { W.pycmd && W.pycmd("osr:tutor"); } catch (e) {} };
      existing.appendChild(tBtn);
    }

    if (dockCfg.show_more !== false) {
      var mBtn = doc.createElement("button");
      mBtn.type = "button";
      mBtn.className = "oni-rv-btn";
      mBtn.textContent = "⋯ More";
      mBtn.onclick = function (e) { e.stopPropagation(); showPopover("more"); };
      existing.appendChild(mBtn);
    }
  }

  Oni.pomodoro.onChange(function (st) {
    var doc = W.document;
    var pill = doc && doc.querySelector("[data-oni-pomo-pill]");
    if (pill) {
      pill.classList.toggle("is-active", !!st.running);
      pill.textContent = (st.phase === "short_break" || st.phase === "long_break" ? "☕ " : "🍅 ") + formatSec(st.remainingSec);
    }
  });

  W.document.addEventListener("click", function (e) {
    if (openMenu && !e.target.closest("#oni-rv-pop") && !e.target.closest("#oni-rv-dock")) closePop();
  });

  host.addEventListener("osr-onigiri-save", renderDock);
  if (W.document.readyState !== "loading") setTimeout(renderDock, 40);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(renderDock, 40); });
})(window);
