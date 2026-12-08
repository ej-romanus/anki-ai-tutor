/* Phone page: deck list, then the same session view as the Anki window,
   talking to the add-on's server on the computer (see phone.py). */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const token = new URLSearchParams(location.search).get("t") || "";
  const HOST = document.documentElement.dataset.computer || "computer";  // "Mac" or "PC"
  $("manifest").href = "/manifest.webmanifest?t=" + encodeURIComponent(token);

  let session = null;  // id of the session on screen
  let sessionDeck = null;
  let makeFromSession = false;
  let after = 0;       // last event seen
  let gen = 0;         // bumps whenever the view changes, to stop old poll loops

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function api(path, body) {
    const opts = { headers: { "X-Token": token }, cache: "no-store" };
    if (body !== undefined) {
      opts.method = "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(path, opts);
    let data;
    try { data = await r.json(); } catch (e) { data = {}; }
    if (!r.ok && !data.error) data.error = "Your " + HOST + " answered with an error (" + r.status + ").";
    return data;
  }

  function status(text, isError) {
    const el = $("status");
    el.textContent = text || "";
    el.classList.toggle("err", !!isError);
  }

  // -- session view ---------------------------------------------------------

  window.tutorMedia = (name) => "/media/" + encodeURIComponent(name) + "?t=" + encodeURIComponent(token);

  window.tutorTransport = async (name, arg) => {
    if (!session) return;
    if (name === "make") { showMake(sessionDeck, true); return; }
    if (name === "end") {
      if (!confirm("End this session? Your grades are already saved.")) return;
    }
    try {
      const r = await api("/api/cmd", { session, name, arg });
      if (r.error) tutor.notice(r.error, true);
      if (r.gone) showDecks();
    } catch (e) {
      tutor.notice("Can't reach your " + HOST + ". Check that Anki is open and you're on the same Wi-Fi.", true);
    }
  };

  window.tutorEnded = (ev) => {
    if (!$("makeView").hidden) { session = null; gen++; makeFromSession = false; return; }  // don't pull the student off the make page
    const note = ev.graded ? "Session ended. Your grades are saved in Anki." : "Session ended.";
    showDecks(note);
  };

  async function poll(mine) {
    let failures = 0;
    while (mine === gen && session) {
      let r;
      try {
        r = await api(`/api/events?session=${encodeURIComponent(session)}&after=${after}`);
        failures = 0;
      } catch (e) {
        failures++;
        if (failures === 2) tutor.notice("Lost the connection to your " + HOST + ". Retrying…", true);
        await sleep(Math.min(10000, 1500 * failures));
        continue;
      }
      if (mine !== gen) return;
      if (r.gone) { showDecks(); return; }
      if (r.error) { tutor.notice(r.error, true); await sleep(5000); continue; }
      for (const ev of r.events || []) {
        after = ev.seq;
        tutor.apply(ev);
        if (mine !== gen) return;  // the session ended
      }
      if (r.ended) return;
    }
  }

  function openSession(id, deckId) {
    session = id;
    sessionDeck = deckId || null;
    after = 0;
    const mine = ++gen;
    tutor.reset();
    $("decksView").hidden = true;
    $("makeView").hidden = true;
    $("sessionView").hidden = false;
    document.body.classList.add("in-session");
    poll(mine);
  }

  // -- deck list ------------------------------------------------------------

  const expanded = new Set(JSON.parse(localStorage.getItem("socratic.expanded") || "[]"));

  function deckRow(d, depth) {
    const hasKids = d.children && d.children.length;
    const open = hasKids && (expanded.has(d.id) || (!d.collapsed && !expanded.has(-d.id)));
    const n = (v, cls) => `<span class="n ${cls}${v ? "" : " zero"}">${v}</span>`;
    let html = `<div class="deck" data-id="${d.id}" style="--depth:${depth}">
      <button class="twisty${hasKids ? "" : " none"}" data-toggle="${d.id}" aria-label="Show sub-decks">${hasKids ? (open ? "▾" : "▸") : ""}</button>
      <span class="name">${esc(d.name)}</span>
      ${n(d.new, "c-new")}${n(d.learn, "c-learn")}${n(d.review, "c-due")}
    </div>`;
    if (open) html += d.children.map((c) => deckRow(c, depth + 1)).join("");
    return html;
  }

  let lastDecks = null;

  function render(data) {
    lastDecks = data;
    $("deckList").innerHTML =
      `<div class="deck head"><span class="name">Deck</span><span class="n c-new">New</span><span class="n c-learn">Learn</span><span class="n c-due">Due</span></div>` +
      data.decks.map((d) => deckRow(d, 0)).join("");
    const s = data.session;
    $("resume").innerHTML = s
      ? `<button class="resume" data-resume="${esc(s.id)}"><span>Continue session</span><b>${esc(s.deck.split("::").pop())}</b></button>`
      : "";
  }

  async function loadDecks() {
    try {
      const r = await api("/api/decks");
      if (r.error) { status(r.error, true); return; }
      render(r);
      if (!$("status").dataset.keep) status(r.sync || "");
    } catch (e) {
      status("Can't reach your " + HOST + ". Check that Anki is open, the " + HOST + " is awake, and you're on the same Wi-Fi.", true);
    }
  }

  // -- make flashcards -------------------------------------------------------

  window.makeTransport = (name, args) => api("/api/make", { name, args });

  function showMake(deckId, fromSession) {
    makeFromSession = !!fromSession;
    $("decksView").hidden = true;
    $("sessionView").hidden = true;
    $("makeView").hidden = false;
    $("mkBack").textContent = fromSession ? "‹ Session" : "‹ Decks";
    window.maker.open(deckId);
  }

  window.makeClose = () => {
    $("makeView").hidden = true;
    if (makeFromSession && session) $("sessionView").hidden = false;  // the poll loop kept running
    else showDecks();
  };

  $("makeOpen").addEventListener("click", () => showMake(null, false));

  function showDecks(note) {
    session = null;
    gen++;
    $("makeView").hidden = true;
    $("sessionView").hidden = true;
    $("decksView").hidden = false;
    document.body.classList.remove("in-session");
    if (note) { status(note); $("status").dataset.keep = "1"; setTimeout(() => { delete $("status").dataset.keep; loadDecks(); }, 4000); }
    loadDecks();
  }

  async function startDeck(id, name) {
    const active = lastDecks && lastDecks.session;
    if (active && active.deck_id !== id &&
        !confirm(`End the session on ${active.deck.split("::").pop()} and start ${name}?`)) return;
    status("Starting " + name + "…");
    try {
      const r = await api("/api/start", { deck_id: id });
      if (r.error) { status(r.error, true); return; }
      status("");
      openSession(r.session, id);
    } catch (e) {
      status("Can't reach your " + HOST + ".", true);
    }
  }

  $("deckList").addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-toggle]");
    if (toggle && !toggle.classList.contains("none")) {
      const id = Number(toggle.dataset.toggle);
      const isOpen = toggle.textContent === "▾";
      expanded.delete(id); expanded.delete(-id);
      expanded.add(isOpen ? -id : id);
      localStorage.setItem("socratic.expanded", JSON.stringify([...expanded]));
      render(lastDecks);
      return;
    }
    const row = e.target.closest(".deck[data-id]");
    if (row) startDeck(Number(row.dataset.id), row.querySelector(".name").textContent);
  });

  $("resume").addEventListener("click", (e) => {
    const b = e.target.closest("[data-resume]");
    if (b) openSession(b.dataset.resume, lastDecks && lastDecks.session ? lastDecks.session.deck_id : null);
  });

  // Refresh counts when coming back to the app.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !session && $("makeView").hidden) loadDecks();
  });

  if (!token) status("Open this page from the link or QR code in Anki (Tools › Socratic Review › Use on your phone).", true);
  else loadDecks();
})();
