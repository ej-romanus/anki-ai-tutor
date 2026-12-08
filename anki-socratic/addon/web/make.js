/* Make flashcards: the deck's sources, and cards made from sources, the
   internet or a request (generator.py). Shared by the Anki window and the
   phone page; it talks to the add-on through window.makeTransport(name,
   args), which returns a promise of the reply. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const KIND = { pdf: "PDF", image: "Image", text: "Text", data: "Data", audio: "Audio", video: "Video" };

  let deckId = null;
  let sources = [];
  const unticked = new Set();  // sources left out of the next batch of cards
  let result = null, resultJob = null, resultDeck = null;
  let started = false, epoch = 0;

  async function call(name, args) {
    try {
      const r = await window.makeTransport(name, args || {});
      return r || {};
    } catch (e) {
      return { error: "Can't reach Anki. Check that it's open." };
    }
  }

  function status(id, text, isError) {
    const el = $(id);
    el.textContent = text || "";
    el.classList.toggle("err", !!isError);
  }

  function size(s) {
    if (s.chars) return s.chars.toLocaleString() + " characters";
    if (!s.size) return "";
    return s.size > 1e6 ? (s.size / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(s.size / 1e3)) + " KB";
  }

  function renderSources() {
    $("mkSources").innerHTML = sources.length
      ? sources.map((s) => `<li>
          <label><input type="checkbox" data-src="${esc(s.id)}" ${unticked.has(s.id) ? "" : "checked"}>
          <span class="kind k-${esc(s.media || s.kind)}">${KIND[s.media || s.kind] || esc(s.kind)}</span>
          <span class="nm" title="${esc(s.url || s.name)}">${esc(s.name)}</span></label>
          <span class="sz">${esc(size(s))}</span>
          <button class="x" data-remove="${esc(s.id)}" title="Remove" aria-label="Remove ${esc(s.name)}">×</button></li>`).join("")
      : `<li class="empty">None yet.</li>`;
    renderFrom();
  }

  function chosen() { return sources.filter((s) => !unticked.has(s.id)).map((s) => s.id); }

  function renderFrom() {
    const n = chosen().length, web = $("mkWeb").checked;
    const parts = [];
    if (n) parts.push(`${n} source${n > 1 ? "s" : ""}`);
    if (web) parts.push("the internet");
    if ($("mkRequest").value.trim()) parts.push("your request");
    $("mkFrom").textContent = parts.length ? "From " + parts.join(" + ") + "." : "Tick a source, use the internet, or say what to cover.";
  }

  async function loadDeck(id) {
    deckId = Number(id);
    unticked.clear();
    const r = await call("sources", { deck_id: deckId });
    if (r.error) { status("mkSrcStatus", r.error, true); return; }
    sources = r.sources || [];
    renderSources();
  }

  async function waitJob(id, statusId, mine) {
    for (;;) {
      await sleep(1200);
      if (mine !== epoch) return null;
      const r = await call("job", { id });
      if (r.error && !r.status) { status(statusId, r.error, true); return null; }
      if (r.status === "running") { if (r.stage) status(statusId, r.stage); continue; }
      if (r.status === "error") { status(statusId, r.error, true); return null; }
      return r;
    }
  }

  async function afterSourceJob(r) {
    if (!r.job) {
      if (r.error) status("mkSrcStatus", r.error, true);
      else { sources = r.sources || sources; renderSources(); status("mkSrcStatus", r.note || ""); }
      return;
    }
    status("mkSrcStatus", "Adding…");
    const done = await waitJob(r.job, "mkSrcStatus", epoch);
    if (!done) return;
    const out = done.result || {};
    sources = out.sources || sources;
    renderSources();
    status("mkSrcStatus", (out.errors || []).join(" ") || out.note || "", !!(out.errors || []).length);
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(",", 2)[1] || "");
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  async function addFiles(files) {
    for (const f of files) {
      status("mkSrcStatus", "Uploading " + f.name + "…");
      let data;
      try { data = await readFile(f); } catch (e) { status("mkSrcStatus", "Couldn't read " + f.name, true); continue; }
      const r = await call("add_file", { deck_id: deckId, name: f.name, data });
      if (r.error) { status("mkSrcStatus", r.error, true); return; }
      if (r.job) { await afterSourceJob(r); continue; }  // a recording, being transcribed
      sources = r.sources || sources;
      renderSources();
    }
    if (!$("mkSrcStatus").classList.contains("err")) status("mkSrcStatus", "");
  }

  function options() {
    return {
      deck_id: deckId,
      request: $("mkRequest").value.trim(),
      source_ids: chosen(),
      web: $("mkWeb").checked,
      learner_level: $("mkLevel").value,
      retention: $("mkHorizon").value,
      profile: $("mkProfile").value,
      count: Number($("mkCount").value) || 0,
      allow_mcq: $("mkMcq").checked,
      pretest: $("mkPretest").checked,
      critic: $("mkCritic").checked,
    };
  }

  async function generate() {
    const opts = options();
    if (!opts.source_ids.length && !opts.request && !opts.web) {
      status("mkStatus", "Tick a source, use the internet, or say what the cards should cover.", true);
      return;
    }
    $("mkGo").disabled = true;
    status("mkStatus", "Starting…");
    const mine = ++epoch;
    const r = await call("generate", opts);
    if (r.error) { status("mkStatus", r.error, true); $("mkGo").disabled = false; return; }
    const done = await waitJob(r.job, "mkStatus", mine);
    $("mkGo").disabled = false;
    if (!done) return;
    result = done.result; resultJob = r.job; resultDeck = deckId;
    status("mkStatus", "");
    renderResult();
  }

  const MODE = { SOURCE: "from your sources", DATA: "from your data", HYBRID: "from your sources and the internet", INTERNET: "from the internet / Claude's knowledge" };

  function renderResult() {
    const res = result;
    $("mkResult").hidden = false;
    $("mkResultTitle").textContent = `${res.cards.length} card${res.cards.length === 1 ? "" : "s"} ${MODE[res.mode] || ""}`;
    const meta = [];
    if (res.critic_report && res.critic_report.length) meta.push(`the check rewrote or dropped ${res.critic_report.length} of ${res.drafted}`);
    if (res.critic_error) meta.push("the check didn't finish: " + res.critic_error);
    const verify = res.cards.filter((c) => c.confidence_flag === "VERIFY").length;
    if (verify) meta.push(`${verify} flagged to verify`);
    if ((res.skipped_sources || []).length) meta.push("left out (too large): " + res.skipped_sources.join(", "));
    const metaText = meta.join(" · ");
    $("mkMeta").textContent = metaText.charAt(0).toUpperCase() + metaText.slice(1);

    const map = (res.schema_map || []).concat((res.confusable_pairs || []).map((p) => "Easily confused: " + p));
    $("mkMapBox").hidden = !map.length;
    $("mkMap").innerHTML = `<ul>${map.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` +
      (res.protocol ? `<p class="mk-protocol">${esc(res.protocol)}</p>` : "");
    $("mkPretestBox").hidden = !(res.pretest || []).length;
    $("mkPretestList").innerHTML = (res.pretest || []).map((p) =>
      `<div class="pt"><div>${esc(p.question)}</div><details><summary>Answer</summary>${esc(p.answer)}</details></div>`).join("");
    $("mkCriticBox").hidden = !(res.critic_report || []).length;
    $("mkCritic").innerHTML = `<ul>${(res.critic_report || []).map((c) => `<li><b>${esc(c.id)}</b> ${esc(c.defect)} · ${esc(c.action)}</li>`).join("")}</ul>`;

    $("mkCards").innerHTML = res.cards.map((c, i) => `
      <li class="mk-c">
        <label class="mk-pick"><input type="checkbox" data-card="${i}" checked></label>
        <div class="mk-cbody">
          <div class="f">${esc(c.front)}</div>
          <div class="a">${esc(c.answer)}</div>
          ${c.elaboration ? `<div class="e">${esc(c.elaboration)}</div>` : ""}
          ${c.visual_cue ? `<pre class="v">${esc(c.visual_cue)}</pre>` : ""}
          <div class="tags">
            <span>${esc(c.card_type)}</span><span>${esc(c.bloom_level)}</span><span>${esc(c.retrieval_mode)}</span>
            ${c.interleave_cluster ? `<span>cluster: ${esc(c.interleave_cluster)}</span>` : ""}
            ${c.sibling_group_id ? `<span>set: ${esc(c.sibling_group_id)}</span>` : ""}
            ${c.confidence_flag && c.confidence_flag !== "GROUNDED" ? `<span class="flag">${esc(c.confidence_flag.replace("_", " ").toLowerCase())}</span>` : ""}
            ${c.source_ref ? `<span class="ref" title="${esc(c.source_ref)}">${esc(c.source_ref)}</span>` : ""}
          </div>
        </div>
      </li>`).join("");
    updateAddButton();
    status("mkAddStatus", "");
    $("mkResult").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function picked() {
    return Array.from(document.querySelectorAll("#mkCards [data-card]")).filter((b) => b.checked).map((b) => Number(b.dataset.card));
  }

  function updateAddButton() {
    const n = picked().length;
    const deck = $("mkDeck").selectedOptions[0];
    $("mkAddCards").textContent = `Add ${n} card${n === 1 ? "" : "s"} to ${deck ? deck.textContent.trim().split("›").pop().trim() : "deck"}`;
    $("mkAddCards").disabled = !n;
  }

  async function addCards() {
    const idx = picked();
    if (!idx.length || !resultJob) return;
    $("mkAddCards").disabled = true;
    const r = await call("add_cards", { job: resultJob, indices: idx, deck_id: deckId });
    if (r.error) { status("mkAddStatus", r.error, true); $("mkAddCards").disabled = false; return; }
    status("mkAddStatus", r.note || `Added ${r.added} cards.`);
    document.querySelectorAll("#mkCards [data-card]").forEach((b) => { if (b.checked) { b.checked = false; b.disabled = true; b.closest("li").classList.add("added"); } });
    updateAddButton();
  }

  function setup() {
    $("mkDeck").addEventListener("change", (e) => { loadDeck(e.target.value); if (result) updateAddButton(); });
    $("mkSources").addEventListener("change", (e) => {
      const b = e.target.closest("[data-src]");
      if (!b) return;
      if (b.checked) unticked.delete(b.dataset.src); else unticked.add(b.dataset.src);
      renderFrom();
    });
    $("mkSources").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-remove]");
      if (!b) return;
      const s = sources.find((x) => x.id === b.dataset.remove);
      if (s && !confirm(`Remove ${s.name} from this deck's sources?`)) return;
      const r = await call("remove_source", { deck_id: deckId, id: b.dataset.remove });
      if (r.error) status("mkSrcStatus", r.error, true); else { sources = r.sources || []; renderSources(); }
    });
    $("mkFiles").addEventListener("click", async () => {
      if (window.makeDesktop) afterSourceJob(await call("pick_files", { deck_id: deckId }));
      else $("mkFileInput").click();
    });
    $("mkFileInput").addEventListener("change", (e) => { addFiles(Array.from(e.target.files || [])); e.target.value = ""; });
    $("mkAddUrl").addEventListener("click", async () => {
      const url = $("mkUrl").value.trim();
      if (!url) return;
      $("mkUrl").value = "";
      afterSourceJob(await call("add_url", { deck_id: deckId, url }));
    });
    $("mkUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") $("mkAddUrl").click(); });
    $("mkAddText").addEventListener("click", async () => {
      const text = $("mkPasteText").value.trim();
      if (!text) return;
      const r = await call("add_text", { deck_id: deckId, title: $("mkPasteTitle").value.trim(), text });
      if (r.error) { status("mkSrcStatus", r.error, true); return; }
      $("mkPasteText").value = ""; $("mkPasteTitle").value = "";
      $("mkPasteText").closest("details").open = false;
      sources = r.sources || sources; renderSources(); status("mkSrcStatus", "");
    });
    $("mkWeb").addEventListener("change", renderFrom);
    $("mkRequest").addEventListener("input", renderFrom);
    $("mkGo").addEventListener("click", generate);
    $("mkAddCards").addEventListener("click", addCards);
    $("mkCards").addEventListener("change", updateAddButton);
    $("mkAll").addEventListener("click", () => { document.querySelectorAll("#mkCards [data-card]:not(:disabled)").forEach((b) => (b.checked = true)); updateAddButton(); });
    $("mkNone").addEventListener("click", () => { document.querySelectorAll("#mkCards [data-card]").forEach((b) => (b.checked = false)); updateAddButton(); });
    $("mkBack").addEventListener("click", () => { if (window.makeClose) window.makeClose(); });
  }

  // Open the page on a deck (the phone calls this each time it shows it).
  async function open(id) {
    if (!started) { setup(); started = true; }
    epoch++;
    const r = await call("init", { deck_id: id || null });
    if (r.error) { status("mkSrcStatus", r.error, true); return; }
    $("mkDeck").innerHTML = r.decks.map((d) =>
      `<option value="${d.id}">${"  ".repeat(d.depth)}${esc(d.name)}</option>`).join("");
    $("mkDeck").value = String(r.deck_id);
    $("mkWeb").checked = !!r.web_default;
    sources = r.sources || [];
    deckId = Number(r.deck_id);
    unticked.clear();
    renderSources();
    if (result && resultDeck !== deckId) { $("mkResult").hidden = true; result = null; }
  }

  window.maker = { open };
})();
