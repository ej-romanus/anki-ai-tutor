/* Onigimon Companion Care, PC & Ankimon Gate Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function spriteUrl(pokedexId, shiny) {
    var id = Number(pokedexId || 25);
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + id + ".png";
  }

  function meterHtml(label, val, color) {
    var v = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
    return '<div style="display:flex;align-items:center;gap:10px;margin:6px 0;">' +
      '<span style="width:92px;font-size:12px;opacity:.8;">' + label + '</span>' +
      '<div style="flex:1;height:8px;border-radius:999px;background:rgba(127,127,127,.16);overflow:hidden;">' +
        '<div style="height:100%;width:' + v + '%;background:' + color + ';transition:width .25s;"></div>' +
      '</div>' +
      '<span style="width:36px;text-align:right;font-size:12px;font-weight:600;">' + v + '%</span>' +
    '</div>';
  }

  G.OSROnigiriUI.openOnigimon = function () {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O) return;
    var m = O.showModal({
      title: "Onigimon",
      subtitle: "Care for your Ankimon companion across your daily Anki reviews",
      wide: true
    });
    if (!m) return;

    var tab = "care";

    function renderGate() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:22px;text-align:center;";
      card.innerHTML =
        '<img src="' + O.assetUrl("oni/assets/pokesprite/items/ball-poke.png") + '" alt="" style="width:58px;height:58px;image-rendering:pixelated;">' +
        '<h3 style="margin:10px 0 6px;">Ankimon Add-on (1908235722) Required</h3>' +
        '<p style="font-size:13px;opacity:.75;max-width:52ch;margin:0 auto 16px;">Onigimon syncs directly with your Ankimon companion collection. Import your existing Ankimon folder from Anki via Socratic Bridge, upload an .ankiaddon / .zip, or choose a Starter Partner below to unlock Onigimon right now.</p>';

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
      fileInp.type = "file"; fileInp.accept = ".ankiaddon,.zip"; fileInp.style.display = "none";
      fileInp.onchange = function () {
        var f = fileInp.files && fileInp.files[0]; if (!f) return;
        f.arrayBuffer().then(function (buf) { return A.installFromArchiveBytes(new Uint8Array(buf), f.name); })
          .then(function () { O.getConfig().onigimon.enabled = true; O.save(); render(); })
          .catch(function (e) { O.notify({ title: "Import Error", body: (e && e.message) || "Invalid zip.", emoji: "⚠️" }); });
      };
      var upBtn = doc.createElement("button");
      upBtn.type = "button"; upBtn.className = "oni-m-btn is-ghost"; upBtn.textContent = "Upload .ankiaddon / .zip";
      upBtn.onclick = function () { fileInp.click(); };
      bridgeRow.appendChild(brBtn); bridgeRow.appendChild(upBtn); bridgeRow.appendChild(fileInp);
      card.appendChild(bridgeRow);

      var startersWrap = doc.createElement("div");
      startersWrap.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:8px;";
      ((A && A.ankimon && A.ankimon.STARTERS) || []).forEach(function (st) {
        var pid = st.pokedex_id || st.id;
        var stType = (st.types && st.types[0]) || st.type || "Normal";
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-card";
        b.style.cssText = "margin:0;cursor:pointer;text-align:center;";
        b.innerHTML =
          '<img src="' + spriteUrl(pid) + '" alt="' + st.name + '" style="width:64px;height:64px;object-fit:contain;">' +
          '<div style="font-weight:600;margin-top:4px;">' + st.name + '</div>' +
          '<div style="font-size:11px;opacity:.65;">' + stType + ' Starter</div>';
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
    }

    function render() {
      if (!A || !A.isInstalled("1908235722")) { renderGate(); return; }
      var doc = m.doc;
      var cfg = O.getConfig().onigimon;
      var pay = O.onigimon.widgetPayload();
      var mon = (pay && pay.companion) || O.onigimon.activeCompanion();
      var st = (A && A.ankimon && A.ankimon.status()) || { collectionCount: 0 };
      var inv = cfg.inventory || {};
      m.body.innerHTML = "";

      var tabs = doc.createElement("div");
      tabs.className = "oni-m-tabs";
      [["care", "Care & Feed"], ["pc", "Pokémon PC (" + st.collectionCount + ")"], ["market", "Market"]].forEach(function (t) {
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
          "position:relative;min-height:190px;display:flex;gap:18px;align-items:center;flex-wrap:wrap;overflow:hidden;" +
          "background-image:linear-gradient(to right,rgba(14,18,24,.78),rgba(14,18,24,.45)),url('" + O.assetUrl(cfg.scenario || "oni/assets/games/onigimon/scenarios/nature/default.jpg") + "');" +
          "background-size:cover;background-position:center;color:#fff;";
        if (mon) {
          var cs = mon.care || {
            mood: mon.happiness != null ? mon.happiness : 80,
            hunger: mon.hunger != null ? mon.hunger : 80,
            energy: mon.energy != null ? mon.energy : 80,
            cleanliness: mon.cleanliness != null ? mon.cleanliness : 80
          };
          var monPid = mon.pokedex_id || mon.pokedexId || 25;
          scene.innerHTML =
            '<img src="' + (mon.sprite_url || spriteUrl(monPid, mon.shiny)) + '" alt="" style="width:118px;height:118px;object-fit:contain;filter:drop-shadow(0 8px 16px rgba(0,0,0,.45));">' +
            '<div style="flex:1;min-width:220px;">' +
              '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
                '<b style="font-size:20px;">' + (mon.nickname || mon.name) + '</b>' +
                '<span style="padding:3px 9px;border-radius:999px;background:rgba(255,255,255,.18);font-size:12px;">Lv ' + (mon.level || 1) + ' · ' + (mon.mood || "Happy") + '</span>' +
              '</div>' +
              meterHtml("Happiness", cs.mood, "#f59e0b") +
              meterHtml("Hunger", cs.hunger, "#22c55e") +
              meterHtml("Energy", cs.energy, "#3b82f6") +
              meterHtml("Cleanliness", cs.cleanliness, "#14b8a6") +
            '</div>';
        } else {
          scene.innerHTML = "<p>No companion selected yet — pick one in Pokémon PC.</p>";
        }
        m.body.appendChild(scene);

        // Quick items + Gift
        var invCard = doc.createElement("div");
        invCard.className = "oni-m-card";
        invCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Inventory &amp; Care Actions</b><button type="button" class="oni-m-btn is-ghost" id="oni-mon-gift">Claim Daily Gift</button></div>';
        var itemBar = doc.createElement("div");
        itemBar.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
        [
          { key: "berry_cheri", label: "Cheri Berry", icon: "oni/assets/pokesprite/items/berry-cheri.png" },
          { key: "berry_oran", label: "Oran Berry", icon: "oni/assets/pokesprite/items/berry-oran.png" },
          { key: "berry_sitrus", label: "Sitrus Berry", icon: "oni/assets/pokesprite/items/berry-sitrus.png" },
          { key: "poke_candies", label: "Poké Puff", icon: "oni/assets/pokesprite/items/poke-candy-pink.png" },
          { key: "medicine", label: "Potion", icon: "oni/assets/pokesprite/items/medicine-potion.png" },
          { key: "mints", label: "Care Mint", icon: "oni/assets/pokesprite/items/mint-attack.png" }
        ].forEach(function (it) {
          var cnt = inv[it.key] || 0;
          var b = doc.createElement("button");
          b.type = "button";
          b.className = "oni-m-btn is-ghost";
          b.disabled = cnt <= 0;
          b.innerHTML = '<img src="' + O.assetUrl(it.icon) + '" alt="" style="width:18px;height:18px;"> ' + it.label + ' (' + cnt + ')';
          b.onclick = function () {
            O.onigimon.useItem(it.key);
            render();
          };
          itemBar.appendChild(b);
        });
        invCard.appendChild(itemBar);
        m.body.appendChild(invCard);
        doc.getElementById("oni-mon-gift").onclick = function () {
          var r = O.onigimon.claimDailyGift();
          O.notify({ title: r.ok ? "Daily Gift!" : "Already Claimed", body: r.ok ? ("Received " + r.item) : "Come back tomorrow.", emoji: "🎁" });
          render();
        };
      } else if (tab === "pc") {
        var pcCard = doc.createElement("div");
        pcCard.className = "oni-m-card";
        pcCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Ankimon Collection</b><button type="button" class="oni-m-btn" id="oni-mon-catch">Catch Wild Pokémon (🎾 ' + (inv.pokeballs || 0) + ')</button></div>';
        var pcGrid = doc.createElement("div");
        pcGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:10px;";
        (A.ankimon.getCollection() || []).forEach(function (p) {
          var pId = p.ankimon_id || p.id;
          var mId = mon && (mon.ankimon_id || mon.id);
          var isMain = !!(mId && pId === mId);
          var pPid = p.pokedex_id || p.pokedexId || 25;
          var pType = (Array.isArray(p.types) ? p.types.join("/") : (p.type || "Normal"));
          var elP = doc.createElement("div");
          elP.className = "oni-m-card";
          elP.style.cssText = "margin:0;text-align:center;border-color:" + (isMain ? "var(--rf-accent,#2386d8)" : "rgba(127,127,127,.14)") + ";";
          elP.innerHTML =
            '<img src="' + (p.sprite_url || spriteUrl(pPid, p.shiny)) + '" alt="" style="width:68px;height:68px;object-fit:contain;">' +
            '<div style="font-weight:600;">' + (p.nickname || p.name) + '</div>' +
            '<div style="font-size:11.5px;opacity:.7;margin-bottom:8px;">Lv ' + (p.level || 1) + ' · ' + pType + '</div>';
          var setBtn = doc.createElement("button");
          setBtn.type = "button";
          setBtn.className = "oni-m-btn" + (isMain ? " is-ghost" : "");
          setBtn.textContent = isMain ? "Active Partner" : "Set Partner";
          setBtn.disabled = !!isMain;
          setBtn.onclick = function () { A.ankimon.setMainPokemon(pId); tab = "care"; render(); };
          elP.appendChild(setBtn);
          pcGrid.appendChild(elP);
        });
        pcCard.appendChild(pcGrid);
        m.body.appendChild(pcCard);
        doc.getElementById("oni-mon-catch").onclick = function () {
          if ((inv.pokeballs || 0) <= 0) { O.notify({ title: "No Pokéballs", body: "Buy more in the Market or keep reviewing!", emoji: "⚪" }); return; }
          inv.pokeballs--;
          O.save();
          A.ankimon.catchWild().then(function (caught) {
            O.notify({ title: "Caught " + caught.name + "!", body: "Added to your Pokémon PC.", emoji: "🎉" });
            render();
          });
        };
      } else {
        var mk = O.onigimon.getMarket();
        var mkItems = Array.isArray(mk) ? mk : ((mk && mk.items) || []);
        var mkCard = doc.createElement("div");
        mkCard.className = "oni-m-card";
        mkCard.innerHTML = '<div style="margin-bottom:10px;"><b>Onigimon Daily Market</b> · ⭐ Star Pieces: ' + (cfg.star_pieces || 0) + ' · ☄️ Comet Shards: ' + (cfg.comet_shards || 0) + '</div>';
        mkItems.forEach(function (it) {
          var row = doc.createElement("div");
          row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid rgba(127,127,127,.14);";
          row.innerHTML = '<div><b>' + it.label + '</b> <span style="font-size:11.5px;opacity:.7;">(' + (inv[it.key] || 0) + ' owned)</span></div>';
          var buy = doc.createElement("button");
          buy.type = "button";
          buy.className = "oni-m-btn";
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
      }
    }
    render();
  };
})(window);
