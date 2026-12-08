/* Socratic review UI, shared by the Anki window and the phone page.
   The session sends events to tutor.apply(); the page sends commands with
   tutor.cmd(), over pycmd in Anki or window.tutorTransport on the phone. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const RATINGS = ["again", "hard", "good", "easy"];
  let busy = false;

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
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([el]).catch(() => {});
  }

  function scrollDown() { const log = $("log"); log.scrollTop = log.scrollHeight; }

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
        case "outside": tutor.setOutside(ev.on); break;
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
      tutor.setOutside(info.outside);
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
      el.querySelectorAll("img").forEach((img) => img.addEventListener("load", scrollDown));
    },

    addGrade(g) {
      const el = document.createElement("div");
      el.className = "grade";
      el.style.setProperty("--c", `var(--${g.rating})`);
      const due = g.applied ? (g.next_due ? `next in ${esc(g.next_due)}` : "") : "practice";
      el.innerHTML = `
        <div class="top"><span class="chev">›</span><span class="r">${esc(g.rating)}</span>
          <span class="due">${due}</span><span class="q">${esc(g.front.split("\n")[0])}</span></div>
        <div class="detail">
          <div class="v ev">${esc(g.evidence)}</div>
          <div class="k">Front</div><div class="v">${esc(g.front)}</div>${figures(g.front_images)}
          <div class="k">Back</div><div class="v">${esc(g.back)}</div>${figures(g.back_images)}
        </div>`;
      el.querySelector(".top").onclick = () => el.classList.toggle("open");
      append(el);
      typeset(el);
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

    setOutside(on) {
      const box = $("outside");
      if (box) box.checked = !!on;
    },

    toggleOutside() {
      tutor.cmd("outside", $("outside").checked);
    },

    setBusy(on) {
      busy = on;
      $("typing").classList.toggle("on", on);
      $("send").disabled = on;
      if (on) scrollDown();
      else if (!window.tutorTransport) $("input").focus();  // no keyboard pop-up on phones
    },

    notice(text, isError) {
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
      if (!text || busy) return;
      box.value = "";
      autosize();
      tutor.cmd("send", text);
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
    const box = $("input");
    box.addEventListener("input", autosize);
    box.addEventListener("keydown", (e) => {
      // On a phone, Return makes a new line; the Send button sends.
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !window.tutorTransport) { e.preventDefault(); tutor.send(); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const z = document.querySelector(".zoom");
      if (z) z.remove();
      else if (!window.tutorTransport) tutor.cmd("end");
    });
    if (!window.tutorTransport) tutor.cmd("ready");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();

  window.tutor = tutor;
})();
