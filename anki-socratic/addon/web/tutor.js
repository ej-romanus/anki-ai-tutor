/* Socratic review UI, shared by the Anki window and the phone page.
   The session sends events to tutor.apply(); the page sends commands with
   tutor.cmd(), over pycmd in Anki or window.tutorTransport on the phone. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const RATINGS = ["again", "hard", "good", "easy"];
  let busy = false;
  // An answer is on its way but the session hasn't said "busy" yet: a
  // double tap on Send, or a held Return key, must not send it twice.
  let sending = false, sendingTimer = 0;
  let mode = "web", sourceCount = 0;
  let micState = "idle";
  const PLACEHOLDER = "Type your answer…";
  const MODE_NOTES = {
    card: "Only what's on the card.",
    sources: "The card, plus your sources for this deck.",
    web: "The card, your sources, its own knowledge and the web.",
  };
  const DIAG = {
    D1_COMPLETE_CRISP: "Complete", D2_PARTIAL_OR_FUZZY: "Partial", D3_ROTE_WITHOUT_DEPTH: "Rote, no depth",
    D4_MISCONCEPTION: "Misconception", D5_BLANK_OR_WRONG: "Blank / wrong",
  };
  const CALIB = { OVERCONFIDENT: "overconfident", UNDERCONFIDENT: "underconfident", CALIBRATED: "well calibrated" };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Small, safe markdown: escape first, then paragraphs, lists, bold, italics, code.
  function md(text) {
    const lines = esc(text).split("\n");
    let out = "", list = null, para = [];
    const inline = (s) => s
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    const flushPara = () => { if (para.length) { out += "<p>" + inline(para.join("<br>")) + "</p>"; para = []; } };
    const flushList = () => { if (list) { out += `<${list.tag}>` + list.items.map((i) => `<li>${inline(i)}</li>`).join("") + `</${list.tag}>`; list = null; } };
    for (const line of lines) {
      const ul = line.match(/^\s*[-*•]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const tag = ul ? "ul" : "ol";
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push((ul || ol)[1]);
      } else if (!line.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
    return out;
  }

  // In Anki, media files are served from the page's <base>, so a plain file
  // name loads; the phone page supplies its own URL builder.
  function mediaUrl(name) {
    return window.tutorMedia ? window.tutorMedia(name) : encodeURIComponent(name);
  }

  const pct = (v) => (100 * v).toFixed(3) + "%";

  // A diagram, optionally with parts covered (image occlusion). Covered
  // parts are tapped to reveal them.
  function figure(item) {
    const name = typeof item === "string" ? item : item.name;
    const masks = (typeof item === "string" ? [] : item.masks) || [];
    const boxes = masks.map((m) =>
      `<button class="mask" style="left:${pct(m.x)};top:${pct(m.y)};width:${pct(m.w)};height:${pct(m.h)}" title="Tap to reveal">${esc(m.label || "?")}</button>`).join("");
    return `<div class="fig"><img class="diagram" src="${mediaUrl(name)}" alt="${esc(name)}" title="Click to enlarge">${boxes}</div>`;
  }
  const figures = (items) => (items || []).map(figure).join("");

  function zoom(fig) {
    const overlay = document.createElement("div");
    overlay.className = "zoom";
    overlay.appendChild(fig.cloneNode(true));
    overlay.onclick = (e) => { if (!e.target.classList.contains("mask")) overlay.remove(); };
    document.body.appendChild(overlay);
  }

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!t.classList) return;
    if (t.classList.contains("mask")) { e.stopPropagation(); t.classList.toggle("revealed"); return; }
    if (t.classList.contains("diagram") && !t.closest(".zoom")) { e.stopPropagation(); zoom(t.closest(".fig")); }
  });

  function typeset(el) {
    if (!(window.MathJax && MathJax.typesetPromise)) return;
    // Equations change the height once drawn: follow if the student is at the bottom.
    MathJax.typesetPromise([el]).then(() => { if (pinned) scrollDown(); }).catch(() => {});
  }

  // pinned: the student is at the bottom of the conversation. Late growth
  // (images, equations) follows it then, and leaves them be if they scrolled up.
  let pinned = true;
  function scrollDown() { const log = $("log"); log.scrollTop = log.scrollHeight; pinned = true; }
  $("log").addEventListener("scroll", () => {
    const log = $("log");
    pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  }, { passive: true });

  function append(el) {
    $("thread").insertBefore(el, $("typing"));
    scrollDown();
  }

  function host(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return url; }
  }

  const tutor = {
    cmd(name, arg) {
      if (window.tutorTransport) { window.tutorTransport(name, arg); return; }
      const msg = "tutor:" + name + (arg === undefined ? "" : ":" + JSON.stringify(arg));
      whenBridgeReady(() => pycmd(msg));
    },

    // One session event (see controller.py).
    apply(ev) {
      switch (ev.kind) {
        case "init": tutor.init(ev); break;
        case "message": tutor.addMessage(ev.role, ev.text, ev.sources); break;
        case "images": tutor.showImages(ev.images); break;
        case "grade": tutor.addGrade(ev); break;
        case "stats": tutor.setStats(ev); break;
        case "busy": tutor.setBusy(ev.on); break;
        case "notice": tutor.notice(ev.text, ev.error); break;
        case "mode": tutor.setMode(ev.mode); break;
        case "sources": sourceCount = ev.count; tutor.setMode(mode); break;
        case "applied": tutor.applied(ev); break;
        case "ungraded": tutor.ungraded(ev); break;
        case "ended": if (window.tutorEnded) window.tutorEnded(ev); break;
      }
    },

    init(info) {
      const parts = info.deck.split("::");
      $("deckName").textContent = parts.pop();
      $("deckPath").textContent = parts.join(" › ");
      const b = [];
      b.push(`<span class="badge ${info.fsrs ? "on" : ""}">${info.fsrs ? "FSRS on" : "SM-2"}</span>`);
      if (info.practice) b.push(`<span class="badge warn">Practice · schedule unchanged</span>`);
      b.push(`<span class="badge">${esc(info.model)}</span>`);
      $("badges").innerHTML = b.join("");
      tutor.setCounts(info.counts);
      sourceCount = info.sources || 0;
      tutor.setMode(info.mode);
    },

    addMessage(role, text, sources) {
      const el = document.createElement("div");
      el.className = "msg " + role;
      if (role === "tutor") {
        const src = (sources || []).map((s) =>
          `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(host(s.url))}</a>`).join("");
        el.innerHTML = `<div class="who">Tutor</div><div class="body">${md(text)}</div>` +
          (src ? `<div class="sources"><span>Sources</span>${src}</div>` : "");
      } else el.innerHTML = `<div class="body">${esc(text)}</div>`;
      append(el);
      typeset(el);
    },

    showImages(items) {
      if (!items || !items.length) return;
      const el = document.createElement("div");
      el.className = "figure";
      el.innerHTML = figures(items);
      append(el);
      el.querySelectorAll("img").forEach((img) => img.addEventListener("load", () => { if (pinned) scrollDown(); }));
    },

    addGrade(g) {
      const el = document.createElement("div");
      el.className = "grade";
      el.style.setProperty("--c", `var(--${g.rating})`);
      el.style.setProperty("--cb", `var(--${g.rating}-bg)`);
      el.style.setProperty("--cf", `var(--${g.rating}-fg)`);
      const due = g.applied ? (g.next_due ? `next in ${esc(g.next_due)}` : "") : "practice";
      // The card method's Idea-Unit scorecard, shown without opening the card.
      const units = (g.idea_units || []).map((u) =>
        `<span class="iu ${esc(u.status.toLowerCase())}" title="${esc(u.status)}">${esc(u.unit)}</span>`).join("");
      const facts = [];
      if (g.diagnosis) facts.push(esc(DIAG[g.diagnosis] || g.diagnosis));
      if (g.hints_used) facts.push(`${g.hints_used} hint${g.hints_used > 1 ? "s" : ""}`);
      if (g.understanding_verified === true) facts.push("understanding checked");
      else if (g.understanding_verified === false) facts.push("understanding shaky");
      if (CALIB[g.confidence]) facts.push(CALIB[g.confidence]);
      const muts = (g.mutations || []).map((m) => `
        <div class="mut" data-mid="${esc(m.id)}">
          <div class="mut-text"><b>${esc(m.label)}</b>${m.reason ? " · " + esc(m.reason) : ""}
            ${(m.cards || []).map((c) => `<div class="mut-card"><span>${esc(c.front)}</span><span>${esc(c.answer)}</span></div>`).join("")}
            ${m.hook ? `<div class="mut-card"><span>${esc(m.hook)}</span></div>` : ""}</div>
          <button class="btn small" onclick="this.disabled = true; tutor.cmd('mutation', '${esc(m.id)}')">Apply</button>
        </div>`).join("");
      el.innerHTML = `
        <div class="top"><span class="chev">›</span><span class="r">${esc(g.rating)}</span>
          <span class="due">${due}</span><span class="q">${esc(g.front.split("\n")[0])}</span></div>
        ${units || facts.length ? `<div class="score">${units}${facts.length ? `<span class="facts">${facts.join(" · ")}</span>` : ""}</div>` : ""}
        ${muts ? `<div class="muts"><div class="k">Suggested change${(g.mutations || []).length > 1 ? "s" : ""} to your deck</div>${muts}</div>` : ""}
        <div class="detail">
          <div class="v ev">${esc(g.evidence)}</div>
          <div class="k">Front</div><div class="v">${esc(g.front)}</div>${figures(g.front_images)}
          <div class="k">Back</div><div class="v">${esc(g.back)}</div>${figures(g.back_images)}
        </div>`;
      el.querySelector(".top").onclick = () => el.classList.toggle("open");
      // Only the latest grade can be taken back (Anki's undo goes one step).
      document.querySelectorAll(".grade .undo-row").forEach((r) => r.remove());
      const undo = document.createElement("div");
      undo.className = "undo-row";
      undo.innerHTML = `${g.capped_from ? `<span class="capped">Capped from ${esc(g.capped_from)}: ${g.rating === "again" ? "a hint was used" : "understanding not shown"}</span>` : ""}` +
        `<button class="btn small" data-x="undo">Undo grade</button><button class="btn small" data-x="dispute">Dispute…</button>`;
      undo.querySelector('[data-x="undo"]').onclick = (e) => { e.stopPropagation(); e.target.disabled = true; tutor.cmd("undo_grade", ""); };
      undo.querySelector('[data-x="dispute"]').onclick = (e) => {
        e.stopPropagation();
        const why = window.prompt("What did the tutor get wrong about this grade?");
        if (why != null) { e.target.disabled = true; tutor.cmd("undo_grade", why); }
      };
      el.appendChild(undo);
      append(el);
      typeset(el);
    },

    ungraded(ev) {
      const all = document.querySelectorAll(".grade");
      const last = all[all.length - 1];
      if (last) last.classList.add("undone"), last.querySelector(".undo-row")?.remove();
      tutor.notice(ev.text, false);
    },

    applied(ev) {
      const row = document.querySelector(`.mut[data-mid="${CSS.escape(ev.id)}"]`);
      if (!row) return;
      row.classList.add("done");
      const b = row.querySelector("button");
      if (b) b.replaceWith(Object.assign(document.createElement("span"), { className: "done-text", textContent: ev.text }));
    },

    setStats(s) {
      const total = RATINGS.reduce((a, r) => a + s.tally[r], 0);
      $("gradedN").textContent = total;
      RATINGS.forEach((r) => ($("t-" + r).textContent = s.tally[r]));
      $("bar").innerHTML = total
        ? RATINGS.map((r) => `<span style="width:${(100 * s.tally[r]) / total}%;background:var(--${r})"></span>`).join("")
        : "";
      tutor.setCounts(s.counts);
    },

    setCounts(c) {
      $("c-new").textContent = c.new;
      $("c-learning").textContent = c.learning;
      $("c-review").textContent = c.review;
    },

    setMode(m) {
      mode = m || "web";
      document.querySelectorAll("#mode [data-mode]").forEach((b) => {
        const on = b.dataset.mode === mode;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
      let note = MODE_NOTES[mode] || "";
      if (mode !== "card") note += sourceCount ? ` ${sourceCount} source${sourceCount > 1 ? "s" : ""}.` : " No sources added yet.";
      $("modeNote").textContent = note;
    },

    setBusy(on) {
      busy = on;
      sending = false;
      clearTimeout(sendingTimer);
      $("typing").classList.toggle("on", on);
      $("send").disabled = on;
      if (on) scrollDown();
      else if (!window.tutorTransport) $("input").focus();  // no keyboard pop-up on phones
    },

    notice(text, isError) {
      if (sending) { sending = false; clearTimeout(sendingTimer); $("send").disabled = busy; }
      // An Apply that failed can be tried again.
      document.querySelectorAll(".mut:not(.done) button:disabled").forEach((b) => { b.disabled = false; });
      const el = document.createElement("div");
      el.className = "notice" + (isError ? " err" : "");
      el.textContent = text;
      append(el);
    },

    // The student's message comes back as an event, so it shows wherever
    // the session is open.
    send() {
      const box = $("input");
      const text = box.value.trim();
      if (!text || busy || sending) return;
      box.value = "";
      autosize();
      sending = true;
      $("send").disabled = true;
      // The session answers with "busy" (or a notice); if neither comes, let
      // the student try again rather than leave Send dead.
      clearTimeout(sendingTimer);
      sendingTimer = setTimeout(() => { sending = false; $("send").disabled = busy; }, 4000);
      tutor.cmd("send", text);
    },

    // Speaking an answer (desktop): the window records and transcribes; the
    // text lands in the box to check before sending.
    enableMic() { $("mic").hidden = false; document.body.classList.add("has-mic"); },

    micState(state) {
      micState = state;
      const b = $("mic"), box = $("input");
      b.dataset.state = state;
      b.disabled = state === "working";
      const label = { idle: "Speak your answer", recording: "Stop and transcribe", working: "Transcribing…" }[state] || "";
      b.title = label;
      b.setAttribute("aria-label", label);
      box.placeholder = state === "recording" ? "Listening… click the mic again when you've finished."
        : state === "working" ? "Transcribing…" : PLACEHOLDER;
    },

    dictated(text) {
      const box = $("input");
      box.value = box.value.trim() ? box.value.replace(/\s*$/, " ") + text : text;
      autosize();
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    },

    // Clear the page for another session (the phone reuses it).
    reset() {
      Array.from($("thread").children).forEach((el) => { if (el.id !== "typing") el.remove(); });
      tutor.setStats({ tally: { again: 0, hard: 0, good: 0, easy: 0 }, counts: { new: 0, learning: 0, review: 0 } });
      $("badges").innerHTML = "";
      tutor.setBusy(false);
    },
  };

  // Anki defines pycmd only once its Qt web channel connects, which can be
  // after DOMContentLoaded. Wait for it rather than lose the message.
  function whenBridgeReady(fn) {
    if (typeof pycmd === "function") fn();
    else setTimeout(() => whenBridgeReady(fn), 30);
  }

  function autosize() {
    const box = $("input");
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 180) + "px";
  }

  function setup() {
    $("mode").addEventListener("click", (e) => {
      const b = e.target.closest("[data-mode]");
      if (b && b.dataset.mode !== mode) tutor.cmd("mode", b.dataset.mode);
    });
    const box = $("input");
    box.addEventListener("input", autosize);
    box.addEventListener("keydown", (e) => {
      // On a phone, Return makes a new line; the Send button sends.
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !window.tutorTransport) {
        e.preventDefault();
        if (!e.repeat) tutor.send();
      }
    });
    $("mic").addEventListener("click", () => { if (micState !== "working") tutor.cmd("mic"); });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const z = document.querySelector(".zoom");
      if (z) z.remove();
      else if (micState === "recording") tutor.cmd("mic");  // stop listening, don't end the session
      else if (!window.tutorTransport) tutor.cmd("end");
    });
    if (!window.tutorTransport) tutor.cmd("ready");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();

  window.tutor = tutor;
})();
