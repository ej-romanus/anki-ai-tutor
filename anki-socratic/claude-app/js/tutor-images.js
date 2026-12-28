// Tutor visuals are session-only. Never treat a model reply as markup or a URL.
(function (app) {
  "use strict";
  function pictures(html, io) {
    /** @type {any[]} */ var images = [], seen = new Set();
    ["q", "a"].forEach(function (side) {
      var t = document.createElement("template");
      t.innerHTML = html[side];
      var selector = io ? "#image-occlusion-container img[src]" : "img[src]";
      t.content.querySelectorAll(selector).forEach(function (img) {
        var src = img.getAttribute("src").trim();
        if (!src || seen.has(src) || images.length >= 8) return;
        if (/^(?:[a-z]+:|\/\/)/i.test(src) && !/^(?:data:image\/|blob:)/i.test(src)) return;
        seen.add(src);
        var name = /^(data:image\/|blob:)/i.test(src) ? "" : src.split("/").pop();
        try { name = decodeURIComponent(name); } catch (_) {}
        var shapes = io ? Array.from(t.content.querySelectorAll("[data-shape]"), function (el) {
          return { dataset: Object.assign({}, /** @type {HTMLElement} */ (el).dataset), className: el.className };
        }) : [];
        images.push({ src: src, name: name, side: side, shapes: shapes });
      });
    });
    return images;
  }

  function instructions(/** @type {string} */ html, io, /** @type {string} */ mode) {
    var list = pictures(html, io).map(function (p, i) {
      return (i + 1) + " " + (p.side === "q" ? "front" : "back (only when done)");
    });
    return 'You can add one optional top-level "visual" field to your JSON. Include it when asked for a picture or image occlusion, or when a diagram helps. Visual requests are not answer attempts. Keep the question in message. Never use URLs, HTML or Markdown images.\n' +
      (list.length ? 'To send a card image use "visual":{"card":1}. Available images: ' + list.join(", ") + '. You cannot inspect their pixels. ' + (io ? 'The original masks are applied automatically. ' : '') + '\n' : '') +
      'For diagrams and occlusion use "visual":{"draw":[["box",30,60,160,70],["label",110,95,"Start"],["arrow",190,95,295,95],["box",295,60,170,70],["hide",380,95,"Answer"]]}. Draw on a 600 by 320 canvas, origin top left. Use box or oval with x,y,width,height, line or arrow with x1,y1,x2,y2, label or hide with centre x,y,short text. Use real subject content. Hide each tested label with hide, numbered from 1 in order. Do not give it away elsewhere. Ask about the numbered blanks.\n' +
      (mode === "open" ? 'For an internet image use "visual":{"search":"short generic public topic"}. This searches Wikimedia Commons. Never include personal or private information. Results are unseen and may be unavailable or labelled, so never rely on them for grading or use them to reveal a tested answer.\n' : '');
  }

  function actions(panel, send) {
    var hints = panel.querySelector(".osr-tt-hints");
    function add(/** @type {string} */ title, /** @type {string} */ request) {
      var b = panel.ownerDocument.createElement("button");
      b.type = "button"; b.className = "osr-link"; b.textContent = title;
      b.onclick = function () { send(request); };
      hints.insertBefore(b, hints.querySelector(".osr-tt-kbd"));
    }
    add("Show image", "Show me a relevant image or diagram without giving away the answer.");
    if (app.settings().tutorMode === "open") add("Web image", "Search Wikimedia Commons for a relevant image. Use visual.search and keep the question answerable without the image.");
    add("Occlude", "Quiz me with image occlusion. Hide the key labels in a diagram.");
    var short = { "I don’t know": "Hint", "I don't know": "Hint", "Go deeper": "Deeper", "Show image": "Image", "Web image": "Web" };
    hints.querySelectorAll("button").forEach(function (b) {
      var title = b.textContent;
      if (!short[title]) return;
      b.setAttribute("aria-label", title);
      b.textContent = "";
      ["full", "short"].forEach(function (size) {
        var label = b.ownerDocument.createElement("span");
        label.className = "osr-action-" + size;
        label.textContent = size === "full" ? title : short[title];
        b.appendChild(label);
      });
    });
  }

  function reply(/** @type {OSRCard} */ card, turns, res, guard) {
    var v = res.visual || {}, io = app.ioInfo(card), first = !turns.some(function (t) { return t.who === "t"; });
    var state = { guard: guard, revealed: false, boxes: [] };
    if (Number.isInteger(v.card) || first) {
      var images = pictures(app.col.renderCard(card), io);
      var pic = images[(Number.isInteger(v.card) ? v.card : 1) - 1];
      if (pic && (pic.side === "q" || res.done)) {
        if (!io || pic.shapes.some(function (s) { return s.className === "cloze" && /^(rect|ellipse|polygon)$/.test(s.dataset.shape); })) {
          if (io || Number.isInteger(v.card) || (!v.draw && !v.search)) return Object.assign(state, { pic: pic });
        }
      }
    }
    if (Array.isArray(v.draw)) {
      var draw = v.draw.slice(0, 60).filter(function (p) {
        return Array.isArray(p) && p.length === (p[0] === "hide" || p[0] === "label" ? 4 : 5) &&
          ["box", "oval", "line", "arrow", "label", "hide"].includes(p[0]) &&
          (p.length === 5 || (typeof p[3] === "string" && p[3].length > 0 && p[3].length <= 80)) &&
          p.slice(1, p.length === 4 ? 3 : 5).every(function (n, i) { return Number.isFinite(n) && n >= 0 && n <= (i % 2 ? 320 : 600); });
      });
      // a slip in one shape loses that shape, not the whole diagram
      if (draw.length) return Object.assign(state, { draw: draw });
    }
    if (app.settings().tutorMode === "open" && typeof v.search === "string") {
      var query = v.search.trim();
      if (/^[\p{L}\p{M}\d ()-]{2,90}$/u.test(query)) return Object.assign(state, { search: query });
    }
    return null;
  }

  function history(v) {
    if (!v) return "";
    var info = v.draw ? JSON.stringify(v.draw) : v.search ? "Commons search for " + v.search : "card image";
    return " [Visual: " + info + (v.failed ? ", unavailable" : v.peeked ? ", student revealed masks" : "") + "]";
  }

  function themeColor(el, /** @type {string} */ prop, fallback) {
    try {
      var v = el.ownerDocument.defaultView.getComputedStyle(el.ownerDocument.documentElement).getPropertyValue(prop).trim();
      return v || fallback;
    } catch (_) { return fallback; }
  }
  function diagram(canvas, v) {
    canvas.width = 1200; canvas.height = 640;
    var c = canvas.getContext("2d"), number = 0;
    var bg = themeColor(canvas, "--rf-panel", "#f7fafc");
    var stroke = themeColor(canvas, "--rf-accent", "#285667");
    var ink = themeColor(canvas, "--rf-ink-strong", themeColor(canvas, "--rf-ink", "#152e40"));
    var onAccent = themeColor(canvas, "--rf-on-accent", "#ffffff");
    var fill = themeColor(canvas, "--rf-row-hover", "#e8eff3");
    c.scale(2, 2);
    c.fillStyle = bg; c.fillRect(0, 0, 600, 320);
    c.lineWidth = 2.5; c.strokeStyle = stroke; c.lineJoin = "round";
    c.textAlign = "center"; c.textBaseline = "middle"; c.font = "600 19px system-ui";
    v.draw.forEach(function (p) {
      var type = p[0], x = p[1], y = p[2], a = p[3], b = p[4];
      c.beginPath();
      if (type === "box" || type === "oval") {
        c.fillStyle = fill;
        if (type === "box") c.rect(x, y, a, b);
        else c.ellipse(x + a / 2, y + b / 2, a / 2, b / 2, 0, 0, 2 * Math.PI);
        c.fill();
      } else if (type === "line" || type === "arrow") {
        c.moveTo(x, y); c.lineTo(a, b);
        if (type === "arrow") {
          var angle = Math.atan2(b - y, a - x);
          [-0.5, 0.5].forEach(function (d) {
            c.moveTo(a, b); c.lineTo(a - 12 * Math.cos(angle + d), b - 12 * Math.sin(angle + d));
          });
        }
      } else {
        var n = type === "hide" ? ++number : 0;
        var hidden = type === "hide" && !v.revealed && !(v.open && v.open[n]);
        if (hidden) { c.fillStyle = stroke; c.fillRect(x - 24, y - 16, 48, 32); }
        c.fillStyle = hidden ? onAccent : ink;
        c.fillText(hidden ? String(n) : a, x, y, 210);
        return;
      }
      c.stroke();
    });
  }

  async function commons(search) {
    var params = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", origin: "*",
      generator: "search", gsrsearch: search + " filetype:bitmap|drawing", gsrnamespace: "6", gsrlimit: "6",
      prop: "imageinfo", iiprop: "url|mime|extmetadata", iiextmetadatafilter: "Artist|LicenseShortName", iiurlwidth: "960"
    });
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 12000);
    try {
      var response = await fetch("https://commons.wikimedia.org/w/api.php?" + params, {
        credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal
      });
      if (!response.ok) throw Error();
      var json = await response.json(), found = [];
      for (var page of json.query.pages.sort(function (a, b) { return a.index - b.index; })) {
        var info = page.imageinfo && page.imageinfo[0];
        if (!info || !/^image\/(jpeg|png|webp|svg\+xml)$/.test(info.mime)) continue;
        var url = info.thumburl || info.url;
        if (!/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(url)) continue;
        var meta = info.extmetadata || {}, artist = document.createElement("template");
        artist.innerHTML = (meta.Artist || {}).value || "";
        found.push({ url: url, link: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(page.title),
          credit: ["Wikimedia Commons", artist.content.textContent.trim().slice(0, 100), (meta.LicenseShortName || {}).value].filter(Boolean).join(" · ") });
      }
      if (!found.length) throw Error();
      return found;
    } finally { clearTimeout(timeout); }
  }

  function render(node, v) {
    if (!v) return;
    var doc = node.ownerDocument;
    /** @param {any=} text */ function add(parent, /** @type {string} */ tag, text) {
      var el = doc.createElement(tag);
      if (text) el.textContent = text;
      parent.appendChild(el);
      return el;
    }
    var figure = add(node, "figure"), frame = add(figure, "div"), controls = add(figure, "figcaption");
    figure.className = "osr-tutor-picture";
    frame.className = "osr-io";
    var media = add(frame, v.draw ? "canvas" : "img");
    var native = v.pic && v.pic.shapes.length;
    var masked = native || (v.draw && v.draw.some(function (p) { return p[0] === "hide"; }));
    function button(/** @type {string} */ title, action) {
      var b = add(controls, "button", title);
      b.type = "button"; b.className = "osr-link"; b.onclick = action;
      return b;
    }
    var toggle = button("", function () {
      frame.classList.remove("drawing");
      edit.setAttribute("aria-pressed", "false");
      edit.textContent = "Add mask";
      v.revealed = !v.revealed;
      if (v.revealed) {
        v.peeked = true;
        if (app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onReveal(v.guard);
      }
      paint();
    });
    var edit = button("Add mask", function () {
      if (frame.classList.toggle("drawing")) {
        frame.scrollIntoView({ block: "nearest" });
      }
      edit.setAttribute("aria-pressed", String(frame.classList.contains("drawing")));
      edit.textContent = frame.classList.contains("drawing") ? "Done drawing" : "Add mask";
      v.revealed = false;
      paint();
    });
    edit.title = "Drag over the image to cover a label";
    var undo = button("Undo mask", function () { if (v.open) delete v.open["b" + (v.boxes.length - 1)]; v.boxes.pop(); paint(); });
    var zoom = button("Zoom", function () {
      var src = v.draw ? media.toDataURL("image/png") : media.currentSrc || media.src;
      if (!src) return;
      var dlg = doc.createElement("dialog");
      dlg.className = "sr-dialog";
      dlg.style.width = "min(960px, 96vw)";
      dlg.innerHTML = '<div class="sr-row"><h3>Image detail</h3><button type="button" class="osr-btn">Close</button></div><div class="osr-zoom"></div>';
      // the picture as it stands, masks and all: zooming must not give the answer away
      var zFrame = frame.cloneNode(true);
      zFrame.classList.remove("drawing");
      zFrame.style.width = "100%"; zFrame.style.maxWidth = "none";
      zFrame.querySelectorAll("canvas").forEach(function (c) { c.remove(); });
      var zImg = zFrame.querySelector("img");
      if (!zImg) { zImg = doc.createElement("img"); zFrame.insertBefore(zImg, zFrame.firstChild); }
      zImg.alt = "Zoomed visual"; zImg.src = src; zImg.style.width = "100%";
      dlg.querySelector(".osr-zoom").appendChild(zFrame);
      zFrame.onclick = function () { zFrame.classList.toggle("full"); };
      dlg.querySelector("button").onclick = function () { dlg.close(); };
      dlg.onclose = function () { dlg.remove(); };
      doc.body.appendChild(dlg);
      dlg.showModal();
    });
    zoom.title = "Inspect labels at full size";
    function box(rect) {
      var el = add(frame, "span");
      el.className = "osr-tutor-mask";
      position(el, rect);
      return el;
    }
    function position(el, rect) {
      ["left", "top", "width", "height"].forEach(function (key, i) { el.style[key] = rect[i] * 100 + "%"; });
    }
    function paint() {
      frame.querySelectorAll(".osr-tutor-mask, svg.osr-io-masks").forEach(function (m) { m.remove(); });
      if (v.draw) diagram(media, v);
      if (native) {
        var shapes = v.pic.shapes.map(function (s, i) {
          return (v.revealed || (v.open && v.open["n" + i])) && s.className === "cloze" ? { dataset: s.dataset, className: "cloze-highlight" } : s;
        });
        window.OSRCardX.drawIO(frame, "q", frame, shapes);
      }
      if (!v.revealed) v.boxes.forEach(function (r, i) { if (!(v.open && v.open["b" + i])) box(r).dataset.b = i; });
      toggle.hidden = !masked && !v.boxes.length;
      toggle.textContent = v.revealed ? "Hide again" : "Reveal";
      undo.hidden = !v.boxes.length;
    }
    // Tap one mask to see just that label (a peek, as Reveal is for all of them).
    function peek(key) {
      v.open = v.open || {};
      if (v.open[key]) return false;
      v.open[key] = true; v.peeked = true;
      if (app.studyLab && app.studyLab.tutorGuard) app.studyLab.tutorGuard.onReveal(v.guard);
      paint(); return true;
    }
    frame.addEventListener("click", function (e) {
      if (frame.classList.contains("drawing") || v.revealed) return;
      var t = e.target, m = t.closest && t.closest(".osr-tutor-mask");
      if (m && m.dataset.b != null) { peek("b" + m.dataset.b); return; }
      var s = t.closest && t.closest("svg.osr-io-masks [data-i]");
      if (s && v.pic && v.pic.shapes[+s.dataset.i] && v.pic.shapes[+s.dataset.i].className === "cloze") { peek("n" + s.dataset.i); return; }
      if (v.draw && t === media) {
        var r = media.getBoundingClientRect(), px = (e.clientX - r.left) * 600 / r.width, py = (e.clientY - r.top) * 320 / r.height, n = 0;
        v.draw.forEach(function (p) { if (p[0] !== "hide") return; n++; if (Math.abs(px - p[1]) <= 26 && Math.abs(py - p[2]) <= 18) peek(n); });
      }
    });
    /** @type {any} */ var start = null;
    function point(e) {
      var r = frame.getBoundingClientRect();
      function clamp(/** @type {number} */ n) { return Math.max(0, Math.min(1, n)); }
      return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
    }
    frame.onpointerdown = function (e) {
      if (!frame.classList.contains("drawing") || start || e.button !== 0) return;
      e.preventDefault(); frame.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, origin: point(e), preview: box([0, 0, 0, 0]) };
    };
    function rectangle(/** @type {Event} */ e) {
      var p = point(e), a = start.origin;
      return [Math.min(p[0], a[0]), Math.min(p[1], a[1]), Math.abs(p[0] - a[0]), Math.abs(p[1] - a[1])];
    }
    frame.onpointermove = function (e) {
      if (start && start.id === e.pointerId) position(start.preview, rectangle(e));
    };
    frame.onpointerup = function (e) {
      if (!start || start.id !== e.pointerId) return;
      var r = rectangle(e);
      if (r[2] >= 0.01 && r[3] >= 0.01) v.boxes.push(r);
      start = null;
      paint();
    };
    frame.onpointercancel = frame.onlostpointercapture = function (e) {
      if (!start || start.id !== e.pointerId) return;
      start.preview.remove();
      start = null;
    };
    if (v.draw) {
      media.setAttribute("role", "img"); media.setAttribute("aria-label", "Tutor diagram");
      paint(); return;
    }
    controls.hidden = true;
    var status = add(figure, "span", v.search ? "Searching Wikimedia Commons…" : "Loading image…");
    media.alt = "Study image"; media.draggable = false; media.referrerPolicy = "no-referrer";
    media.style.visibility = "hidden";
    function fail() {
      v.failed = true;
      frame.hidden = true;
      status.textContent = v.search ? "No image available. Try a different search or ask for a diagram." : "Image unavailable. Sync card media and try again.";
    }
    media.onerror = fail;
    media.onload = function () {
      var log = node.closest(".osr-tt-log"), follow = log && log.lastElementChild === node;
      paint();
      media.style.visibility = ""; controls.hidden = false; status.remove();
      if (follow) log.scrollTop = log.scrollHeight;
    };
    if (v.search) {
      if (app.settings().tutorMode !== "open") return fail();
      if (!v.result) v.result = commons(v.search);
      v.result.then(function (list) {
        if (app.settings().tutorMode !== "open") return fail();
        var a = add(controls, "a", ""), next = null;
        a.target = "_blank"; a.rel = "noopener noreferrer";
        function show() {
          var result = list[(v.idx || 0) % list.length];
          a.textContent = result.credit; a.href = result.link;
          media.src = result.url;
        }
        // Commons results are unseen: if one is unhelpful, try the next
        if (list.length > 1) {
          next = button("Next image", function () { v.idx = ((v.idx || 0) + 1) % list.length; media.style.visibility = "hidden"; show(); });
          next.title = "Show another Wikimedia Commons result";
        }
        show();
      }).catch(fail);
    } else {
      var src = v.pic.src;
      var url = /^(data:image\/|blob:)/i.test(src) ? Promise.resolve(src) : app.mediaUrl(v.pic.name);
      url.then(function (u) { if (u) media.src = u; else fail(); }).catch(fail);
    }
  }
  app.tutorImages = { instructions: instructions, actions: actions, reply: reply, render: render, history: history };
})(window.OSR);
