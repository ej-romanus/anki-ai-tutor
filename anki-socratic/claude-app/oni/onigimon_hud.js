/* Onigimon Draggable Reviewer Battle & Care HUD (1:1 Onigiri + Ankimon port) */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var Oni = host && host.OSROnigiri;
  var Addons = host && host.OSRAddons;
  if (!Oni) return;

  var minimized = false;
  var bagOpen = false;
  var dragging = null;

  var TYPE_COLORS = {
    normal: "#8d8f7e", fire: "#dc6b3c", water: "#4c89d9", electric: "#cfa01d",
    grass: "#4e9d59", ice: "#55adc4", fighting: "#b84b44", poison: "#9654a8",
    ground: "#b88f4c", flying: "#788cd9", psychic: "#d95d87", bug: "#84a334",
    rock: "#a18c4d", ghost: "#6b5ca5", dragon: "#6354d6", dark: "#695b51",
    steel: "#7a8ea3", fairy: "#d1739d"
  };

  function spriteUrl(id, shiny) {
    if (Addons && Addons.ankimon && Addons.ankimon.spriteForPokedexId) {
      return Addons.ankimon.spriteForPokedexId(id, shiny);
    }
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + (Number(id) || 25) + ".png";
  }

  function safeFallbackUrl() {
    return (Addons && Addons.ankimon && Addons.ankimon.OFFLINE_POKEBALL_SVG) ||
      Oni.assetUrl("oni/assets/pokesprite/items/ball-poke.png");
  }

  function hpColor(pct) {
    if (pct <= 25) return "#ef4444";
    if (pct <= 50) return "#f59e0b";
    return "#22c55e";
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function applyPos(el, pos) {
    if (!pos || pos.x == null || pos.y == null) {
      el.style.left = "";
      el.style.top = "";
      el.style.right = "18px";
      el.style.bottom = "84px";
      return;
    }
    var x = Math.max(8, Math.min((W.innerWidth || 1000) - 220, Number(pos.x)));
    var y = Math.max(8, Math.min((W.innerHeight || 700) - 100, Number(pos.y)));
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.left = x + "px";
    el.style.top = y + "px";
  }

  function wireDrag(el, grip) {
    if (!grip) return;
    grip.onpointerdown = function (e) {
      e.stopPropagation();
      e.preventDefault();
      var r = el.getBoundingClientRect();
      dragging = { startX: e.clientX, startY: e.clientY, origX: r.left, origY: r.top, moved: false };
      grip.setPointerCapture && grip.setPointerCapture(e.pointerId);
    };
    grip.onpointermove = function (e) {
      if (!dragging) return;
      var dx = e.clientX - dragging.startX;
      var dy = e.clientY - dragging.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragging.moved = true;
      applyPos(el, { x: dragging.origX + dx, y: dragging.origY + dy });
    };
    grip.onpointerup = function () {
      if (!dragging) return;
      var r = el.getBoundingClientRect();
      if (dragging.moved) {
        var cfg = Oni.getConfig().onigimon;
        cfg.hudPos = { x: Math.round(r.left), y: Math.round(r.top) };
        Oni.save();
      }
      dragging = null;
    };
  }

  function render() {
    var doc = W.document;
    if (!doc || !doc.body || !doc.body.classList.contains("card")) return;
    var existing = doc.getElementById("onigimon-hud-host");
    var cfg = Oni.getConfig();
    var ok = Addons && Addons.isInstalled("1908235722") && cfg.onigimon && cfg.onigimon.enabled && cfg.onigimon.show_reviewer_hud !== false;
    if (!ok) {
      if (existing) existing.remove();
      return;
    }
    var pay = Oni.onigimon.widgetPayload();
    var mon = pay && (pay.companion || pay.activeCompanion);
    if (!pay || !mon) {
      if (existing) existing.remove();
      return;
    }
    var care = mon.care || { mood: mon.happiness != null ? mon.happiness : 80, hunger: mon.hunger != null ? mon.hunger : 80 };
    var wild = pay.wild;
    var party = pay.party || [];
    var bag = pay.bag || {};

    if (!existing) {
      existing = doc.createElement("div");
      existing.id = "onigimon-hud-host";
      existing.className = "onigimon-hud-host";
      doc.body.appendChild(existing);
    }
    applyPos(existing, pay.hudPos);
    existing.classList.toggle("is-min", minimized);
    existing.classList.toggle("has-wild", !!wild);

    var pid = mon.pokedex_id || mon.pokedexId || 25;
    var hp = mon.hp != null ? mon.hp : (mon.max_hp || 45);
    var maxHp = Math.max(1, mon.max_hp || 45);
    var hpPct = Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100)));
    var needXp = Math.max(40, (mon.level || 5) * 25);
    var xpPct = Math.max(0, Math.min(100, Math.round(((mon.xp || 0) / needXp) * 100)));
    var monImg = mon.sprite_url || spriteUrl(pid, mon.shiny);
    var monTypes = (mon.types || ["Normal"]).map(function (t) {
      var tc = TYPE_COLORS[String(t).toLowerCase()] || "#64748b";
      return '<span class="oh-type" style="background:' + tc + '">' + esc(t) + '</span>';
    }).join("");

    var wildHtml = "";
    if (wild && !minimized) {
      var wHp = wild.hp != null ? wild.hp : (wild.max_hp || 30);
      var wMax = Math.max(1, wild.max_hp || 30);
      var wPct = Math.max(0, Math.min(100, Math.round((wHp / wMax) * 100)));
      var wImg = wild.sprite_url || spriteUrl(wild.pokedex_id, wild.shiny);
      wildHtml =
        '<div class="oh-vs">VS</div>' +
        '<div class="oh-side oh-wild">' +
          '<img class="onigimon-hud-sprite is-wild" src="' + esc(wImg) + '" data-pid="' + Number(wild.pokedex_id || 25) + '" alt="' + esc(wild.name) + '">' +
          '<div class="onigimon-hud-info">' +
            '<div class="onigimon-hud-top"><span>Wild ' + esc(wild.name) + (wild.shiny ? ' ✨' : '') + '</span><span class="onigimon-hud-lv is-wild">Lv ' + (wild.level || 5) + '</span></div>' +
            '<div class="onigimon-hud-bars">' +
              '<div class="onigimon-hud-bar" title="HP ' + wHp + '/' + wMax + '"><i style="width:' + wPct + '%;background:' + hpColor(wPct) + '"></i></div>' +
            '</div>' +
            '<div class="oh-sub">' + ((wild.types || [])[0] || "Normal") + ' · ' + wHp + '/' + wMax + ' HP</div>' +
          '</div>' +
        '</div>';
    }

    var bagPop = "";
    if (bagOpen && !minimized) {
      var potCnt = bag.potion || 0;
      var supCnt = bag.super_potion || 0;
      var gbCnt = bag.greatballs || 0;
      var ubCnt = bag.ultraballs || 0;
      bagPop =
        '<div class="oh-bag-pop">' +
          '<button type="button" class="oh-qbtn" data-act="use" data-item="potion" ' + (potCnt <= 0 ? "disabled" : "") + '>Potion (' + potCnt + ')</button>' +
          '<button type="button" class="oh-qbtn" data-act="use" data-item="super_potion" ' + (supCnt <= 0 ? "disabled" : "") + '>Super (' + supCnt + ')</button>' +
          (wild ? '<button type="button" class="oh-qbtn" data-act="catch" data-ball="greatballs" ' + (gbCnt <= 0 ? "disabled" : "") + '>Great (' + gbCnt + ')</button>' : '') +
          (wild ? '<button type="button" class="oh-qbtn" data-act="catch" data-ball="ultraballs" ' + (ubCnt <= 0 ? "disabled" : "") + '>Ultra (' + ubCnt + ')</button>' : '') +
          '<button type="button" class="oh-qbtn" data-act="open">PC &amp; Market</button>' +
        '</div>';
    }

    var actionsHtml = !minimized ? (
      '<div class="oh-actions">' +
        (wild ? '<button type="button" class="oh-act is-primary" data-act="catch" data-ball="pokeballs" title="Throw Pokéball (' + (bag.pokeballs || 0) + ' left)">🎾 Catch (' + (bag.pokeballs || 0) + ')</button>' : '') +
        (party.length > 1 ? '<button type="button" class="oh-act" data-act="cycle" title="Switch lead party member">⇄ Swap</button>' : '') +
        '<button type="button" class="oh-act" data-act="bag" title="Quick Bag items">🎒 Bag</button>' +
        '<button type="button" class="oh-act" data-act="open" title="Open Onigimon Care, Battle & PC">PC</button>' +
      '</div>'
    ) : "";

    existing.innerHTML =
      bagPop +
      '<div class="oh-row">' +
        '<span class="oh-grip" title="Drag HUD">⋮⋮</span>' +
        '<div class="oh-side">' +
          '<img class="onigimon-hud-sprite" src="' + esc(monImg) + '" data-pid="' + Number(pid) + '" alt="' + esc(mon.name || "Onigimon") + '">' +
          '<div class="onigimon-hud-info">' +
            '<div class="onigimon-hud-top"><span>' + esc(mon.nickname || mon.name) + (mon.shiny ? ' ✨' : '') + '</span><span class="onigimon-hud-lv">Lv ' + (mon.level || 1) + '</span></div>' +
            '<div class="oh-meta">' + monTypes + (mon.status ? '<span class="oh-status">' + esc(mon.status.toUpperCase()) + '</span>' : '') + '</div>' +
            '<div class="onigimon-hud-bars">' +
              '<div class="onigimon-hud-bar" title="HP ' + hp + '/' + maxHp + '"><i style="width:' + hpPct + '%;background:' + hpColor(hpPct) + '"></i></div>' +
              '<div class="onigimon-hud-bar" title="XP ' + xpPct + '%"><i style="width:' + xpPct + '%;background:#3b82f6"></i></div>' +
              '<div class="onigimon-hud-bar" title="Mood ' + Math.round(care.mood || 0) + '%"><i style="width:' + Math.round(care.mood || 0) + '%;background:#f59e0b"></i></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        wildHtml +
        '<button type="button" class="onigimon-hud-min" title="' + (minimized ? "Expand" : "Minimize") + '">' + (minimized ? "+" : "−") + '</button>' +
      '</div>' +
      actionsHtml;

    existing.querySelectorAll("img.onigimon-hud-sprite").forEach(function (img) {
      var imgPid = Number(img.dataset.pid || 0);
      if (imgPid && Addons && Addons.ankimon && Addons.ankimon.cacheSprite) {
        Addons.ankimon.cacheSprite(imgPid, false).then(function (du) {
          if (du && img.isConnected) img.src = du;
        });
      }
      img.onerror = function () {
        if (img.dataset.fbDone) return;
        img.dataset.fbDone = "1";
        img.src = safeFallbackUrl();
      };
    });

    wireDrag(existing, existing.querySelector(".oh-grip"));

    existing.querySelector(".onigimon-hud-min").onclick = function (e) {
      e.stopPropagation();
      minimized = !minimized;
      if (minimized) bagOpen = false;
      render();
    };

    existing.querySelectorAll("[data-act]").forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var act = btn.dataset.act;
        if (act === "open") {
          bagOpen = false;
          Oni.openOnigimon();
        } else if (act === "cycle") {
          Addons.ankimon.cycleParty();
          render();
        } else if (act === "bag") {
          bagOpen = !bagOpen;
          render();
        } else if (act === "catch") {
          var ball = btn.dataset.ball || "pokeballs";
          var res = Addons.ankimon.attemptCatch(ball);
          bagOpen = false;
          if (res.ok) {
            Oni.notify({ id: "ankimon_caught", variant: "onigimon", name: "Caught " + res.pokemon.name + "!", description: "Lv. " + res.pokemon.level + " added to Party/PC.", iconImage: res.pokemon.sprite_url });
          } else {
            Oni.notify({ id: "ankimon_miss", variant: "onigimon", name: res.escaped ? "Broke free!" : "Catch Failed", description: res.escaped ? ("Odds were " + res.odds + "%. Weaken HP on reviews & try again!") : (res.error || "Cannot throw."), emoji: "⚪" });
          }
          render();
        } else if (act === "use") {
          var item = btn.dataset.item;
          var ur = Addons.ankimon.useBattleItem(item, mon.ankimon_id);
          bagOpen = false;
          if (!ur.ok) Oni.notify({ title: "Bag", body: ur.error || "Cannot use.", emoji: "🎒" });
          render();
        }
      };
    });

    existing.onclick = function (e) {
      if (e.target.closest("button") || e.target.closest(".oh-grip")) return;
      Oni.openOnigimon();
    };
  }

  (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-review", render) : host.addEventListener("osr-onigiri-review", render));
  (window.osrHostListen ? window.osrHostListen(host, "osr-onigiri-save", render) : host.addEventListener("osr-onigiri-save", render));
  (window.osrHostListen ? window.osrHostListen(host, "osr-addons-changed", render) : host.addEventListener("osr-addons-changed", render));
  if (W.document.readyState !== "loading") setTimeout(render, 40);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(render, 40); });
})(window);
