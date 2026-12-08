/* Socratic review UI. Python calls tutor.* through webview.eval();
   the page talks back with pycmd("tutor:...").  */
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

  // Media files are served by Anki's media server, which the page's <base>
  // points at, so a plain relative file name loads the image.
  function figures(names) {
    return (names || []).map((n) =>
      `<img class="diagram" src="${encodeURIComponent(n)}" alt="${esc(n)}" title="Click to enlarge">`).join("");
  }

  function zoom(img) {
    const overlay = document.createElement("div");
    overlay.className = "zoom";
    overlay.innerHTML = `<img src="${img.getAttribute("src")}" alt="">`;
    overlay.onclick = () => overlay.remove();
    document.body.appendChild(overlay);
  }

  document.addEventListener("click", (e) => {
    if (e.target.classList && e.target.classList.contains("diagram")) { e.stopPropagation(); zoom(e.target); }
  });

  function typeset(el) {
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([el]).catch(() => {});
  }

  function append(el) {
    $("thread").insertBefore(el, $("typing"));
    const log = $("log");
    log.scrollTop = log.scrollHeight;
  }

  const tutor = {
    cmd(name, arg) {
      const msg = "tutor:" + name + (arg === undefined ? "" : ":" + JSON.stringify(arg));
      whenBridgeReady(() => pycmd(msg));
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
      $("input").focus();
    },

    addMessage(role, text) {
      const el = document.createElement("div");
      el.className = "msg " + role;
      if (role === "tutor") el.innerHTML = `<div class="who">Tutor</div><div class="body">${md(text)}</div>`;
      else el.innerHTML = `<div class="body">${esc(text)}</div>`;
      append(el);
      typeset(el);
    },

    showImages(names) {
      if (!names || !names.length) return;
      const el = document.createElement("div");
      el.className = "figure";
      el.innerHTML = figures(names);
      append(el);
      el.querySelectorAll("img").forEach((img) => img.addEventListener("load", () => {
        $("log").scrollTop = $("log").scrollHeight;
      }));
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

    setBusy(on) {
      busy = on;
      $("typing").classList.toggle("on", on);
      $("send").disabled = on;
      if (on) $("log").scrollTop = $("log").scrollHeight;
      else $("input").focus();
    },

    notice(text, isError) {
      const el = document.createElement("div");
      el.className = "notice" + (isError ? " err" : "");
      el.textContent = text;
      append(el);
    },

    send() {
      const box = $("input");
      const text = box.value.trim();
      if (!text || busy) return;
      box.value = "";
      autosize();
      tutor.addMessage("student", text);
      tutor.cmd("send", text);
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

  document.addEventListener("DOMContentLoaded", () => {
    const box = $("input");
    box.addEventListener("input", autosize);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); tutor.send(); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") tutor.cmd("end"); });
    tutor.cmd("ready");
  });

  window.tutor = tutor;
})();
