/* Onigimon & Ankimon Companion Care, Battle, Party/PC, Pokédex, Mart & Save Transfer Modal */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function spriteUrl(pokedexId, shiny) {
    var A = G.OSRAddons;
    if (A && A.ankimon && A.ankimon.spriteForPokedexId) {
      return A.ankimon.spriteForPokedexId(pokedexId, shiny);
    }
    var id = Number(pokedexId || 25);
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + id + ".png";
  }

  function safeFallbackUrl(O) {
    var A = G.OSRAddons;
    return (A && A.ankimon && A.ankimon.OFFLINE_POKEBALL_SVG) || O.assetUrl("oni/assets/pokesprite/items/ball-poke.png");
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function meterHtml(label, val, maxVal, color) {
    var mx = Math.max(1, Number(maxVal || 100));
    var cur = Math.max(0, Math.round(Number(val) || 0));
    var pct = Math.max(0, Math.min(100, Math.round((cur / mx) * 100)));
    var disp = mx === 100 ? (pct + "%") : (cur + "/" + mx);
    return '<div style="display:flex;align-items:center;gap:10px;margin:5px 0;">' +
      '<span style="width:92px;font-size:12px;opacity:.8;">' + esc(label) + '</span>' +
      '<div style="flex:1;height:8px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
        '<div style="height:100%;width:' + pct + '%;background:' + color + ';transition:width .25s;"></div>' +
      '</div>' +
      '<span style="min-width:44px;text-align:right;font-size:11.5px;font-weight:600;">' + disp + '</span>' +
    '</div>';
  }

  var SCENARIOS = [
    ["oni/assets/games/onigimon/scenarios/nature/default.jpg", "Meadow"],
    ["oni/assets/games/onigimon/scenarios/beach/default.jpg", "Sunny Beach"],
    ["oni/assets/games/onigimon/scenarios/house/default.jpg", "Cozy Room"]
  ];

  G.OSROnigiriUI.openOnigimon = function () {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O) return;
    var m = O.showModal({
      title: "Onigimon & Ankimon",
      subtitle: "Battle wild encounters, evolve partners, manage your 6-slot Party, Pokédex & Market",
      wide: true
    });
    if (!m) return;

    var tab = "care";

    function wireFallbacks() {
      m.body.querySelectorAll("img[data-mon-img]").forEach(function (img) {
        img.onerror = function () {
          if (img.dataset.fb) return;
          img.dataset.fb = "1";
          img.src = safeFallbackUrl(O);
        };
      });
    }

    function renderGate() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:22px;text-align:center;";
      card.innerHTML =
        '<img src="' + O.assetUrl("oni/assets/pokesprite/items/ball-poke.png") + '" alt="" style="width:58px;height:58px;image-rendering:pixelated;">' +
        '<h3 style="margin:10px 0 6px;">Ankimon Add-on (1908235722) Required</h3>' +
        '<p style="font-size:13px;opacity:.75;max-width:54ch;margin:0 auto 16px;">Onigimon syncs directly with your Ankimon companion collection. Import your Ankimon folder via Neurogenesis Bridge, upload an .ankiaddon / .zip / .json save, or choose a Starter Partner below to begin!</p>';

      var bridgeRow = doc.createElement("div");
      bridgeRow.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-bottom:18px;";
      var brBtn = doc.createElement("button");
      brBtn.type = "button";
      brBtn.className = "oni-m-btn";
      brBtn.textContent = "Import Ankimon from Local Anki";
      brBtn.onclick = function () {
        A.importFromBridge("1908235722").then(function () {
          O.getConfig().onigimon.enabled = true; O.save(); render();
        }, function (e) {
          O.notify({ title: "Bridge Import Failed", body: (e && e.message) || "Could not read local Anki2/addons21/1908235722.", emoji: "⚠️" });
        });
      };
      var fileInp = doc.createElement("input");
      fileInp.type = "file"; fileInp.accept = ".ankiaddon,.zip,.json"; fileInp.style.display = "none";
      fileInp.onchange = function () {
        var f = fileInp.files && fileInp.files[0]; if (!f) return;
        if (/\.json$/i.test(f.name)) {
          f.text().then(function (txt) {
            var r = A.ankimon.importSaveJson(txt);
            if (!r.ok) throw new Error(r.error || "Invalid save JSON");
            O.notify({ title: "Save Imported!", body: r.count + " Pokémon loaded.", emoji: "🎉" });
            render();
          }).catch(function (e) { O.notify({ title: "Import Error", body: e.message, emoji: "⚠️" }); });
          return;
        }
        f.arrayBuffer().then(function (buf) { return A.installFromArchiveBytes(new Uint8Array(buf), f.name); })
          .then(function () { O.getConfig().onigimon.enabled = true; O.save(); render(); })
          .catch(function (e) { O.notify({ title: "Import Error", body: (e && e.message) || "Invalid zip.", emoji: "⚠️" }); });
      };
      var upBtn = doc.createElement("button");
      upBtn.type = "button"; upBtn.className = "oni-m-btn is-ghost"; upBtn.textContent = "Upload .ankiaddon / .zip / .json";
      upBtn.onclick = function () { fileInp.click(); };
      bridgeRow.appendChild(brBtn); bridgeRow.appendChild(upBtn); bridgeRow.appendChild(fileInp);
      card.appendChild(bridgeRow);

      var startersWrap = doc.createElement("div");
      startersWrap.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:8px;";
      ((A && A.ankimon && A.ankimon.STARTERS) || []).forEach(function (st) {
        var pid = st.pokedex_id || st.id;
        var stType = (st.types && st.types.join(" / ")) || st.type || "Normal";
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-card";
        b.style.cssText = "margin:0;cursor:pointer;text-align:center;";
        b.innerHTML =
          '<img data-mon-img="1" src="' + esc(spriteUrl(pid)) + '" alt="' + esc(st.name) + '" style="width:68px;height:68px;object-fit:contain;">' +
          '<div style="font-weight:600;margin-top:4px;">' + esc(st.name) + '</div>' +
          '<div style="font-size:11px;opacity:.65;">' + esc(stType) + '</div>';
        b.onclick = function () {
          A.installStarterPack("1908235722", pid).then(function () {
            O.getConfig().onigimon.enabled = true;
            O.save();
            O.notify({ title: st.name + " joined!", body: "Ankimon Starter Pack installed & Onigimon unlocked.", emoji: "✨" });
            render();
          });
        };
        startersWrap.appendChild(b);
      });
      card.appendChild(startersWrap);
      m.body.appendChild(card);
      wireFallbacks();
    }

    function render() {
      if (!A || !A.isInstalled("1908235722") || A.ankimon.status() !== "ready") { renderGate(); return; }
      var doc = m.doc;
      var cfg = O.getConfig().onigimon;
      var pay = O.onigimon.widgetPayload();
      var mon = (pay && pay.companion) || O.onigimon.activeCompanion();
      var st = (A.ankimon.getStatus && A.ankimon.getStatus()) || { collectionCount: 0, pokecoins: 0, bag: {}, party: [], pokedex: { seen: [], caught: [] }, battleLog: [] };
      var inv = cfg.inventory || {};
      var bag = st.bag || {};
      var wild = st.wild;
      m.body.innerHTML = "";

      var tabs = doc.createElement("div");
      tabs.className = "oni-m-tabs";
      [
        ["care", "Care & Feed"],
        ["battle", wild ? "Battle (Wild!)" : "Battle & Wild"],
        ["gym", "Gyms & Badges (" + ((st.badges && st.badges.length) || 0) + "/8)"],
        ["pc", "Party & PC (" + st.collectionCount + ")"],
        ["dex", "Pokédex (" + ((st.pokedex && st.pokedex.caught && st.pokedex.caught.length) || 0) + ")"],
        ["market", "Market & Mart"],
        ["save", "Save & Import"]
      ].forEach(function (t) {
        var b = doc.createElement("button");
        b.type = "button"; b.className = "oni-m-tab" + (tab === t[0] ? " on" : "");
        b.textContent = t[1];
        b.onclick = function () { tab = t[0]; render(); };
        tabs.appendChild(b);
      });
      m.body.appendChild(tabs);

      if (tab === "care") {
        var scene = doc.createElement("div");
        scene.className = "oni-m-card";
        scene.style.cssText =
          "position:relative;min-height:195px;display:flex;gap:18px;align-items:center;flex-wrap:wrap;overflow:hidden;" +
          "background-image:linear-gradient(to right,rgba(14,18,24,.82),rgba(14,18,24,.5)),url('" + O.assetUrl(cfg.scenario || SCENARIOS[0][0]) + "');" +
          "background-size:cover;background-position:center;color:#fff;";
        if (mon) {
          var cs = {
            hp: mon.hp != null ? mon.hp : (mon.max_hp || 45),
            max_hp: mon.max_hp || 45,
            mood: mon.happiness != null ? mon.happiness : 80,
            hunger: mon.hunger != null ? mon.hunger : 80,
            energy: mon.energy != null ? mon.energy : 80,
            cleanliness: mon.cleanliness != null ? mon.cleanliness : 80
          };
          var monPid = mon.pokedex_id || mon.pokedexId || 25;
          var needXp = Math.max(40, (mon.level || 5) * 25);
          scene.innerHTML =
            '<img data-mon-img="1" src="' + esc(mon.sprite_url || spriteUrl(monPid, mon.shiny)) + '" alt="" style="width:118px;height:118px;object-fit:contain;filter:drop-shadow(0 8px 16px rgba(0,0,0,.45));">' +
            '<div style="flex:1;min-width:220px;">' +
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
                '<b style="font-size:20px;">' + esc(mon.nickname || mon.name) + '</b>' +
                '<span style="padding:3px 9px;border-radius:999px;background:rgba(255,255,255,.18);font-size:12px;">Lv ' + (mon.level || 1) + ' · ' + esc((mon.types || ["Normal"]).join("/")) + ' · ' + esc(mon.nature || "Hardy") + ' · ' + esc(mon.ability || "Adaptability") + (mon.held_item ? ' · 🎒 ' + esc(mon.held_item.replace(/_/g, " ")) : '') + (mon.status ? ' · ⚠️ ' + esc(mon.status) : '') + '</span>' +
              '</div>' +
              meterHtml("Battle HP", cs.hp, cs.max_hp, "#10b981") +
              meterHtml("XP", mon.xp || 0, needXp, "#3b82f6") +
              meterHtml("Happiness", cs.mood, 100, "#f59e0b") +
              meterHtml("Hunger", cs.hunger, 100, "#22c55e") +
              meterHtml("Energy", cs.energy, 100, "#0ea5e9") +
              meterHtml("Cleanliness", cs.cleanliness, 100, "#14b8a6") +
            '</div>';
        }
        m.body.appendChild(scene);

        var actCard = doc.createElement("div");
        actCard.className = "oni-m-card";
        actCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;"><b>Care &amp; Training</b><div style="display:flex;gap:8px;"><button type="button" class="oni-m-btn is-ghost" id="oni-mon-rename">Rename</button><button type="button" class="oni-m-btn is-ghost" id="oni-mon-gift">Claim Daily Gift</button></div></div>';
        var itemBar = doc.createElement("div");
        itemBar.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
        [
          { key: "play_action", label: "Play", free: true, icon: "oni/assets/pokesprite/items/fluffy-tail.png" },
          { key: "train_action", label: "Train (+XP)", free: true, icon: "oni/assets/pokesprite/items/hold-item-muscle-band.png" },
          { key: "groom_action", label: "Groom", free: true, icon: "oni/assets/pokesprite/items/poke-candy-pink.png" },
          { key: "rest_action", label: "Rest (+HP/Energy)", free: true, icon: "oni/assets/pokesprite/items/medicine-potion.png" },
          { key: "berry_cheri", label: "Cheri Berry", icon: "oni/assets/pokesprite/items/berry-cheri.png" },
          { key: "berry_oran", label: "Oran Berry", icon: "oni/assets/pokesprite/items/berry-oran.png" },
          { key: "berry_sitrus", label: "Sitrus Berry", icon: "oni/assets/pokesprite/items/berry-sitrus.png" },
          { key: "poke_candies", label: "Poké Puff", icon: "oni/assets/pokesprite/items/poke-candy-pink.png" },
          { key: "exp_candy", label: "EXP Candy", icon: "oni/assets/pokesprite/items/exp-candy-m.png" },
          { key: "mints", label: "Care Mint", icon: "oni/assets/pokesprite/items/mint-attack.png" }
        ].forEach(function (it) {
          var cnt = inv[it.key] || 0;
          var b = doc.createElement("button");
          b.type = "button"; b.className = "oni-m-btn is-ghost";
          b.disabled = !it.free && cnt <= 0;
          b.innerHTML = '<img src="' + O.assetUrl(it.icon) + '" alt="" style="width:18px;height:18px;"> ' + esc(it.label) + (it.free ? "" : " (" + cnt + ")");
          b.onclick = function () {
            var res = O.onigimon.useItem(it.key);
            if (!res.ok) O.notify({ title: "Notice", body: res.error, emoji: "✨" });
            render();
          };
          itemBar.appendChild(b);
        });
        actCard.appendChild(itemBar);
        // Scenario switcher
        var scRow = doc.createElement("div");
        scRow.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px;padding-top:10px;border-top:1px solid rgba(127,127,127,.14);font-size:12px;";
        scRow.innerHTML = '<span style="opacity:.7;">Habitat:</span>';
        SCENARIOS.forEach(function (sc) {
          var sb = doc.createElement("button");
          sb.type = "button"; sb.className = "oni-m-btn is-ghost"; sb.style.height = "28px";
          if (cfg.scenario === sc[0]) sb.style.borderColor = "var(--rf-accent,#2386d8)";
          sb.textContent = sc[1];
          sb.onclick = function () { cfg.scenario = sc[0]; O.save(); render(); };
          scRow.appendChild(sb);
        });
        actCard.appendChild(scRow);
        m.body.appendChild(actCard);

        doc.getElementById("oni-mon-gift").onclick = function () {
          var r = O.onigimon.claimDailyGift();
          O.notify({ title: r.ok ? "Daily Gift!" : "Already Claimed", body: r.ok ? ("Received " + r.item) : "Come back tomorrow.", emoji: "🎁" });
          render();
        };
        doc.getElementById("oni-mon-rename").onclick = function () {
          var cur = (mon && (mon.nickname || mon.name)) || "";
          var next = G.prompt ? G.prompt("Companion nickname:", cur) : cur;
          if (next != null) { O.onigimon.renameActiveCompanion(next); render(); }
        };
      } else if (tab === "battle") {
        var bCard = doc.createElement("div");
        bCard.className = "oni-m-card";
        if (!wild) {
          bCard.innerHTML =
            '<div style="text-align:center;padding:18px 10px;">' +
              '<img src="' + O.assetUrl("oni/assets/pokesprite/items/ball-poke.png") + '" alt="" style="width:46px;height:46px;">' +
              '<h3 style="margin:8px 0 4px;">No Active Wild Encounter</h3>' +
              '<p style="font-size:13px;opacity:.75;margin:0 0 14px;">Encounters appear automatically every 12 good card reviews (' + (st.encounterProgress || 0) + '/12) — or scout one now!</p>' +
              '<button type="button" class="oni-m-btn" id="oni-mon-scout">Scout Tall Grass (Spawn Wild)</button>' +
            '</div>';
          m.body.appendChild(bCard);
          doc.getElementById("oni-mon-scout").onclick = function () { A.ankimon.spawnWild(); render(); };
        } else {
          var wMult = A.ankimon.typeMultiplier(mon ? mon.types : ["Normal"], wild.types);
          var multTag = wMult >= 2 ? "Super Effective (2x)" : wMult < 1 ? "Resisted (0.5x)" : "Neutral (1x)";
          bCard.innerHTML =
            '<div style="display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;">' +
              '<div style="text-align:center;">' +
                '<img data-mon-img="1" src="' + esc(mon.sprite_url || spriteUrl(mon.pokedex_id, mon.shiny)) + '" style="width:96px;height:96px;object-fit:contain;">' +
                '<div><b>' + esc(mon.nickname || mon.name) + '</b> <small>Lv ' + mon.level + '</small></div>' +
                meterHtml("HP", mon.hp, mon.max_hp, "#22c55e") +
              '</div>' +
              '<div style="text-align:center;"><b style="font-size:18px;color:#ef4444;">VS</b><div style="font-size:11px;opacity:.75;margin-top:4px;">' + multTag + '</div></div>' +
              '<div style="text-align:center;">' +
                '<img data-mon-img="1" src="' + esc(wild.sprite_url || spriteUrl(wild.pokedex_id, wild.shiny)) + '" style="width:96px;height:96px;object-fit:contain;">' +
                '<div><b>Wild ' + esc(wild.name) + (wild.shiny ? ' ✨' : '') + '</b> <small>Lv ' + wild.level + '</small></div>' +
                meterHtml("HP", wild.hp, wild.max_hp, "#ef4444") +
              '</div>' +
            '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px;padding-top:12px;border-top:1px solid rgba(127,127,127,.14);">' +
              '<div id="oni-bt-moves" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;margin-bottom:10px;">' +
                ((mon && mon.moves) || []).map(function (mv, idx) {
                  return '<button type="button" class="oni-m-btn is-ghost" data-move-idx="' + idx + '" style="height:auto;padding:6px 8px;text-align:left;line-height:1.25;"><b>' + esc(mv.name) + '</b><div style="font-size:10.5px;opacity:.72;">' + esc(mv.type) + (mv.power ? ' · Pwr ' + mv.power : ' · Status') + ' · PP ' + mv.pp + '/' + mv.maxPp + '</div></button>';
                }).join("") +
              '</div>' +
              '<button type="button" class="oni-m-btn" id="oni-bt-atk">⚔️ Quick Attack</button>' +
              (!wild.isTrainer ? '<button type="button" class="oni-m-btn is-ghost" id="oni-bt-pb" ' + ((bag.pokeballs || 0) <= 0 ? 'disabled' : '') + '>🎾 Poké Ball (' + (bag.pokeballs || 0) + ')</button>' : '') +
              (!wild.isTrainer ? '<button type="button" class="oni-m-btn is-ghost" id="oni-bt-gb" ' + ((bag.greatballs || 0) <= 0 ? 'disabled' : '') + '>🔵 Great Ball (' + (bag.greatballs || 0) + ')</button>' : '') +
              (!wild.isTrainer ? '<button type="button" class="oni-m-btn is-ghost" id="oni-bt-ub" ' + ((bag.ultraballs || 0) <= 0 ? 'disabled' : '') + '>🟡 Ultra Ball (' + (bag.ultraballs || 0) + ')</button>' : '') +
              '<button type="button" class="oni-m-btn is-ghost" id="oni-bt-heal" ' + ((bag.potion || 0) <= 0 ? 'disabled' : '') + '>🧪 Potion (' + (bag.potion || 0) + ')</button>' +
              '<button type="button" class="oni-m-btn is-ghost" id="oni-bt-flee">Run</button>' +
            '</div>';
          m.body.appendChild(bCard);
          doc.querySelectorAll("[data-move-idx]").forEach(function (mb) {
            mb.onclick = function () { A.ankimon.attackWild(3, Number(mb.getAttribute("data-move-idx"))); render(); };
          });
          doc.getElementById("oni-bt-atk").onclick = function () { A.ankimon.attackWild(3, 0); render(); };
          doc.getElementById("oni-bt-flee").onclick = function () { A.ankimon.fleeWild(); render(); };
          doc.getElementById("oni-bt-heal").onclick = function () { A.ankimon.useBattleItem("potion", mon.ankimon_id); render(); };
          [["oni-bt-pb", "pokeballs"], ["oni-bt-gb", "greatballs"], ["oni-bt-ub", "ultraballs"]].forEach(function (pair) {
            var bEl = doc.getElementById(pair[0]);
            if (bEl) bEl.onclick = function () {
              var res = A.ankimon.attemptCatch(pair[1]);
              if (res.ok) O.notify({ title: "Caught " + res.pokemon.name + "!", body: "+40 Pokécoins & added to PC.", iconImage: res.pokemon.sprite_url });
              else O.notify({ title: res.escaped ? "Broke Free!" : "Oops", body: res.escaped ? ("Catch odds were " + res.odds + "%. Weaken HP first!") : res.error, emoji: "⚪" });
              render();
            };
          });
        }
        var logCard = doc.createElement("div");
        logCard.className = "oni-m-card";
        logCard.innerHTML = '<b>Battle Log</b><div style="margin-top:8px;display:flex;flex-direction:column;gap:4px;font-size:12px;opacity:.85;">' +
          ((st.battleLog && st.battleLog.length) ? st.battleLog.map(function (l) { return '<div>• ' + esc(l.msg) + '</div>'; }).join("") : '<div>No battle events yet. Answer flashcards or scout tall grass!</div>') +
          '</div>';
        m.body.appendChild(logCard);
      } else if (tab === "gym") {
        var badges = st.badges || [];
        var gymCard = doc.createElement("div");
        gymCard.className = "oni-m-card";
        gymCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Kanto &amp; League Gyms</b><span>🏅 Badges: <b>' + badges.length + '/8</b></span></div>';
        var gGrid = doc.createElement("div");
        gGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;";
        (A.ankimon.GYM_LEADERS || []).forEach(function (g) {
          var won = badges.indexOf(g.badge) >= 0;
          var item = doc.createElement("div");
          item.className = "oni-m-card";
          item.style.cssText = "margin:0;padding:10px;border-color:" + (won ? "#10b981" : "rgba(127,127,127,.2)");
          item.innerHTML =
            '<div style="font-weight:700;font-size:13.5px;">' + g.emoji + ' ' + esc(g.name) + (won ? ' ✓' : '') + '</div>' +
            '<div style="font-size:11.5px;opacity:.75;margin:3px 0 8px;">' + esc(g.badge) + ' · +' + g.reward + ' 🪙</div>';
          var ch = doc.createElement("button");
          ch.type = "button"; ch.className = "oni-m-btn" + (won ? " is-ghost" : "");
          ch.style.cssText = "width:100%;height:28px;font-size:12px;";
          ch.textContent = won ? "Rematch" : "Challenge Gym";
          ch.onclick = function () { A.ankimon.startGymBattle(g.id); tab = "battle"; render(); };
          item.appendChild(ch);
          gGrid.appendChild(item);
        });
        gymCard.appendChild(gGrid);
        m.body.appendChild(gymCard);

        var achCard = doc.createElement("div");
        achCard.className = "oni-m-card";
        var unlocked = st.achievements || [];
        achCard.innerHTML = '<div style="display:flex;justify-content:space-between;margin-bottom:8px;"><b>Trainer Achievements</b><span>' + unlocked.length + ' / ' + (A.ankimon.ACHIEVEMENTS || []).length + ' unlocked</span></div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;">' +
          (A.ankimon.ACHIEVEMENTS || []).map(function (ac) {
            var ok = unlocked.indexOf(ac.id) >= 0;
            return '<div style="padding:8px;border-radius:10px;border:1px solid rgba(127,127,127,.2);opacity:' + (ok ? "1" : ".48") + ';"><div style="font-weight:600;font-size:12.5px;">' + ac.icon + ' ' + esc(ac.name) + (ok ? " ✓" : "") + '</div><div style="font-size:11px;opacity:.75;">' + esc(ac.desc) + '</div></div>';
          }).join("") + '</div>';
        m.body.appendChild(achCard);
      } else if (tab === "pc") {
        // 6-slot active party + full PC
        var partyCard = doc.createElement("div");
        partyCard.className = "oni-m-card";
        partyCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><b>Active Party (' + st.party.length + '/6)</b><span style="font-size:12px;opacity:.75;">Lead fights wild encounters on your reviews</span></div>';
        var pRow = doc.createElement("div");
        pRow.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:8px;";
        st.party.forEach(function (p) {
          var isMain = mon && p.ankimon_id === mon.ankimon_id;
          var slot = doc.createElement("div");
          slot.className = "oni-m-card";
          slot.style.cssText = "margin:0;padding:8px;text-align:center;border-color:" + (isMain ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.14)");
          slot.innerHTML =
            '<img data-mon-img="1" src="' + esc(p.sprite_url || spriteUrl(p.pokedex_id, p.shiny)) + '" style="width:48px;height:48px;object-fit:contain;">' +
            '<div style="font-size:12px;font-weight:600;">' + esc(p.nickname || p.name) + '</div>' +
            '<div style="font-size:10.5px;opacity:.7;">Lv ' + p.level + ' · ' + p.hp + '/' + p.max_hp + ' HP</div>';
          var rRow = doc.createElement("div");
          rRow.style.cssText = "display:flex;gap:4px;justify-content:center;margin-top:6px;";
          if (!isMain) {
            var lead = doc.createElement("button"); lead.type = "button"; lead.className = "oni-m-btn"; lead.style.cssText = "height:24px;padding:0 8px;font-size:11px;";
            lead.textContent = "Lead"; lead.onclick = function () { A.ankimon.setMainPokemon(p.ankimon_id); render(); };
            rRow.appendChild(lead);
          }
          if (st.party.length > 1) {
            var boxBtn = doc.createElement("button"); boxBtn.type = "button"; boxBtn.className = "oni-m-btn is-ghost"; boxBtn.style.cssText = "height:24px;padding:0 8px;font-size:11px;";
            boxBtn.textContent = "Box"; boxBtn.onclick = function () { A.ankimon.removeFromParty(p.ankimon_id); render(); };
            rRow.appendChild(boxBtn);
          }
          slot.appendChild(rRow);
          pRow.appendChild(slot);
        });
        partyCard.appendChild(pRow);
        m.body.appendChild(partyCard);

        var pcCard = doc.createElement("div");
        pcCard.className = "oni-m-card";
        pcCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Ankimon PC Storage</b><span style="font-size:12px;opacity:.75;">🪙 Pokécoins: ' + (st.pokecoins || 0) + '</span></div>';
        var pcGrid = doc.createElement("div");
        pcGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:10px;";
        var teamSet = {}; st.party.forEach(function (x) { teamSet[x.ankimon_id] = true; });
        (A.ankimon.getCollection() || []).forEach(function (p) {
          var pId = p.ankimon_id || p.id;
          var isMain = !!(mon && pId === mon.ankimon_id);
          var ev = A.ankimon.EVOLUTIONS[Number(p.pokedex_id)];
          var canLvEvolve = ev && ev.level && p.level >= ev.level;
          var canStoneEvolve = ev && ev.stone && (bag[ev.stone] || 0) > 0;
          var elP = doc.createElement("div");
          elP.className = "oni-m-card";
          elP.style.cssText = "margin:0;text-align:center;border-color:" + (isMain ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.14)") + ";";
          elP.innerHTML =
            '<img data-mon-img="1" src="' + esc(p.sprite_url || spriteUrl(p.pokedex_id, p.shiny)) + '" alt="" style="width:68px;height:68px;object-fit:contain;">' +
            '<div style="font-weight:600;">' + esc(p.nickname || p.name) + (p.shiny ? ' ✨' : '') + '</div>' +
            '<div style="font-size:11.5px;opacity:.7;margin-bottom:8px;">Lv ' + p.level + ' · ' + esc((p.types || ["Normal"]).join("/")) + '</div>';
          var acts = doc.createElement("div");
          acts.style.cssText = "display:flex;gap:5px;justify-content:center;flex-wrap:wrap;";
          var setBtn = doc.createElement("button");
          setBtn.type = "button"; setBtn.className = "oni-m-btn" + (isMain ? " is-ghost" : "");
          setBtn.style.cssText = "height:28px;padding:0 9px;font-size:11.5px;";
          setBtn.textContent = isMain ? "Partner" : "Set Lead";
          setBtn.disabled = !!isMain;
          setBtn.onclick = function () { A.ankimon.setMainPokemon(pId); render(); };
          acts.appendChild(setBtn);
          if (!teamSet[pId] && st.party.length < 6) {
            var addBtn = doc.createElement("button"); addBtn.type = "button"; addBtn.className = "oni-m-btn is-ghost";
            addBtn.style.cssText = "height:28px;padding:0 9px;font-size:11.5px;";
            addBtn.textContent = "+Party";
            addBtn.onclick = function () { A.ankimon.addToParty(pId); render(); };
            acts.appendChild(addBtn);
          }
          if (ev && (canLvEvolve || canStoneEvolve)) {
            var evBtn = doc.createElement("button"); evBtn.type = "button"; evBtn.className = "oni-m-btn";
            evBtn.style.cssText = "height:28px;padding:0 9px;font-size:11.5px;background:#10b981;";
            evBtn.textContent = "Evolve → " + ev.name;
            evBtn.onclick = function () {
              var er = A.ankimon.evolvePokemon(pId, ev.stone);
              if (!er.ok) O.notify({ title: "Evolution", body: er.error, emoji: "✨" });
              else O.notify({ title: "Evolved into " + er.pokemon.name + "!", body: "Stats & Pokédex updated.", iconImage: er.pokemon.sprite_url });
              render();
            };
            acts.appendChild(evBtn);
          }
          elP.appendChild(acts);
          pcGrid.appendChild(elP);
        });
        pcCard.appendChild(pcGrid);
        m.body.appendChild(pcCard);
      } else if (tab === "dex") {
        var seenSet = {}; (st.pokedex.seen || []).forEach(function (id) { seenSet[id] = true; });
        var caughtSet = {}; (st.pokedex.caught || []).forEach(function (id) { caughtSet[id] = true; });
        var list = (A.ankimon.getFullPokedexSync && A.ankimon.getFullPokedexSync()) || A.ankimon.POKEDEX_SPECIES || [];
        var dexCard = doc.createElement("div");
        dexCard.className = "oni-m-card";
        dexCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;"><b>National Pokédex (Gen 1–9)</b><span>Seen: ' + (st.pokedex.seen || []).length + ' · Caught: ' + (st.pokedex.caught || []).length + ' / <b id="oni-dex-total">' + list.length + '</b></span></div>' +
          '<input type="search" id="oni-dex-search" placeholder="Search 1,024 species by name, type or #…" style="width:100%;padding:7px 10px;border-radius:9px;border:1px solid rgba(127,127,127,.26);background:transparent;color:inherit;margin-bottom:10px;">';
        var grid = doc.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:8px;max-height:420px;overflow:auto;";
        function drawDex(arr, q) {
          grid.innerHTML = "";
          var ql = String(q || "").trim().toLowerCase();
          var filtered = ql ? arr.filter(function (sp) {
            return String(sp[0]) === ql || String(sp[1]).toLowerCase().indexOf(ql) >= 0 || (sp[2] || []).join(" ").toLowerCase().indexOf(ql) >= 0;
          }) : arr;
          filtered.slice(0, 120).forEach(function (sp) {
            var pid = sp[0], name = sp[1], types = sp[2];
            var isCaught = !!caughtSet[pid], isSeen = isCaught || !!seenSet[pid];
            var cell = doc.createElement("div");
            cell.className = "oni-m-card";
            cell.style.cssText = "margin:0;padding:8px;text-align:center;opacity:" + (isCaught ? "1" : isSeen ? ".82" : ".52");
            cell.innerHTML =
              '<div style="font-size:10px;opacity:.6;">#' + String(pid).padStart(4, "0") + (isCaught ? " ★" : "") + '</div>' +
              '<img data-mon-img="1" src="' + esc(spriteUrl(pid, false)) + '" loading="lazy" style="width:48px;height:48px;object-fit:contain;' + (!isSeen ? 'filter:brightness(0) opacity(.4);' : '') + '">' +
              '<div style="font-size:11.5px;font-weight:600;">' + (isSeen || ql ? esc(name) : "???") + '</div>' +
              '<div style="font-size:10px;opacity:.65;">' + (isSeen || ql ? esc((types || []).join("/")) : "Unseen") + '</div>';
            grid.appendChild(cell);
          });
        }
        drawDex(list, "");
        dexCard.appendChild(grid);
        m.body.appendChild(dexCard);
        var sInp = dexCard.querySelector("#oni-dex-search");
        if (sInp) sInp.oninput = function () { drawDex((A.ankimon.getFullPokedexSync && A.ankimon.getFullPokedexSync()) || list, sInp.value); };
        if (list.length < 200 && A.ankimon.loadFullPokedex) {
          A.ankimon.loadFullPokedex().then(function (full) {
            if (!grid.isConnected) return;
            var totEl = dexCard.querySelector("#oni-dex-total");
            if (totEl) totEl.textContent = String(full.length);
            drawDex(full, sInp ? sInp.value : "");
          });
        }
      } else if (tab === "market") {
        // Ankimon Poké Mart (Pokécoins) + Onigimon Daily Market (Taiyaki/Star Pieces)
        var mart = doc.createElement("div");
        mart.className = "oni-m-card";
        mart.innerHTML = '<div style="margin-bottom:10px;"><b>Ankimon Poké Mart</b> · 🪙 Pokécoins: <b>' + (st.pokecoins || 0) + '</b></div>';
        (A.ankimon.SHOP_ITEMS || []).forEach(function (it) {
          var row = doc.createElement("div");
          row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid rgba(127,127,127,.14);gap:10px;";
          row.innerHTML = '<div><b>' + esc(it.label) + '</b> <span style="font-size:11.5px;opacity:.7;">(' + (bag[it.key] || 0) + ' in Bag)</span><div style="font-size:11px;opacity:.68;">' + esc(it.desc) + '</div></div>';
          var buy = doc.createElement("button");
          buy.type = "button"; buy.className = "oni-m-btn";
          buy.textContent = "Buy · " + it.price + " 🪙";
          buy.disabled = (st.pokecoins || 0) < it.price;
          buy.onclick = function () {
            var res = A.ankimon.buyItem(it.key, 1);
            if (!res.ok) O.notify({ title: "Poké Mart", body: res.error, emoji: "🪙" });
            else render();
          };
          row.appendChild(buy);
          mart.appendChild(row);
        });
        m.body.appendChild(mart);

        var mk = O.onigimon.getMarket();
        var mkItems = Array.isArray(mk) ? mk : ((mk && mk.items) || []);
        var mkCard = doc.createElement("div");
        mkCard.className = "oni-m-card";
        mkCard.innerHTML = '<div style="margin-bottom:10px;"><b>Onigimon Care Market</b> · ⭐ Star Pieces: ' + (cfg.star_pieces || 0) + ' · 🥐 Taiyaki: ' + (pay.taiyaki_coins || 0) + '</div>';
        mkItems.forEach(function (it) {
          var row = doc.createElement("div");
          row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid rgba(127,127,127,.14);";
          row.innerHTML = '<div><b>' + esc(it.label) + '</b> <span style="font-size:11.5px;opacity:.7;">(' + (inv[it.key] || 0) + ' owned)</span></div>';
          var buy = doc.createElement("button");
          buy.type = "button"; buy.className = "oni-m-btn";
          buy.textContent = "Buy · " + it.price + (it.currency === "star_pieces" ? " ⭐" : " 🥐");
          buy.disabled = !!it.purchased;
          buy.onclick = function () {
            var res = O.onigimon.buyMarketItem(it.key);
            if (!res.ok) O.notify({ title: "Market Notice", body: res.error || "Insufficient currency.", emoji: "⭐" });
            else render();
          };
          row.appendChild(buy);
          mkCard.appendChild(row);
        });
        m.body.appendChild(mkCard);
      } else {
        // Save Export & Import (.json, Local Bridge, .ankiaddon/.zip)
        var saveCard = doc.createElement("div");
        saveCard.className = "oni-m-card";
        saveCard.innerHTML =
          '<b>Ankimon Save Transfer &amp; Backups</b>' +
          '<p style="font-size:12.5px;opacity:.75;margin:6px 0 12px;">Export your entire Party, PC, Bag, and Pokédex as a portable JSON save, or import one from Desktop Anki / another device.</p>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">' +
            '<button type="button" class="oni-m-btn" id="oni-save-exp">Export Save (.json)</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-save-imp-btn">Import Save (.json / .ankiaddon)</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-save-bridge">Sync from Anki Bridge</button>' +
          '</div>' +
          '<textarea id="oni-save-ta" rows="6" style="width:100%;border-radius:10px;border:1px solid rgba(127,127,127,.22);padding:8px;font:11.5px/1.4 ui-monospace,monospace;background:transparent;color:inherit;" placeholder="Or paste Ankimon Save JSON here and click Apply JSON..."></textarea>' +
          '<div style="margin-top:8px;"><button type="button" class="oni-m-btn is-ghost" id="oni-save-apply">Apply Pasted JSON</button></div>' +
          '<input type="file" id="oni-save-file" accept=".json,.ankiaddon,.zip" style="display:none">';
        m.body.appendChild(saveCard);
        doc.getElementById("oni-save-exp").onclick = function () {
          var txt = A.ankimon.exportSaveJson();
          doc.getElementById("oni-save-ta").value = txt;
          try {
            var a = doc.createElement("a");
            a.href = "data:application/json;charset=utf-8," + encodeURIComponent(txt);
            a.download = "ankimon-socrates-save.json";
            a.click();
          } catch (e) {}
        };
        var fInp = doc.getElementById("oni-save-file");
        doc.getElementById("oni-save-imp-btn").onclick = function () { fInp.click(); };
        fInp.onchange = function () {
          var f = fInp.files && fInp.files[0]; if (!f) return;
          if (/\.json$/i.test(f.name)) {
            f.text().then(function (txt) {
              var r = A.ankimon.importSaveJson(txt);
              O.notify({ title: r.ok ? "Save Imported" : "Error", body: r.ok ? (r.count + " Pokémon loaded.") : r.error, emoji: r.ok ? "🎉" : "⚠️" });
              render();
            });
          } else {
            f.arrayBuffer().then(function (buf) { return A.installFromArchiveBytes(new Uint8Array(buf), f.name); }).then(function () { render(); });
          }
        };
        doc.getElementById("oni-save-apply").onclick = function () {
          try {
            var r = A.ankimon.importSaveJson(doc.getElementById("oni-save-ta").value);
            if (!r.ok) throw new Error(r.error);
            O.notify({ title: "Save Applied", body: r.count + " Pokémon loaded.", emoji: "🎉" });
            render();
          } catch (e) { O.notify({ title: "Invalid JSON", body: e.message, emoji: "⚠️" }); }
        };
        doc.getElementById("oni-save-bridge").onclick = function () {
          A.importFromBridge("1908235722").then(function () { render(); }, function (e) {
            O.notify({ title: "Bridge Notice", body: (e && e.message) || "Start Neurogenesis Bridge on Anki desktop.", emoji: "⚠️" });
          });
        };
      }
      wireFallbacks();
    }
    render();
  };
})(window);
