/* Mr. Taiyaki's Store Modal (1:1 Onigiri port using games_catalog.json) */
(function (G) {
  "use strict";
  // what buyItem charges: the listed price times the Nook difficulty multiplier
  function priceOf(item) {
    var O = (window.OSRHostWin || window.parent || window).OSROnigiri || window.OSROnigiri;
    var m = O && O.nook && O.nook.multiplier ? O.nook.multiplier() : 1;
    return Math.max(0, Math.round(Number(item.price || 0) * m));
  }
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  G.OSROnigiriUI.openStore = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: "Mr. Taiyaki's Store",
      subtitle: "Unlock Onigiri themes, partner restaurants, shops & developer keepsakes",
      wide: true
    });
    if (!m) return;

    Promise.all([
      O.loadJson("oni/assets/games_catalog.json"),
      O.ensureTranslations()
    ]).then(function (arr) {
      var cat = (arr[0] && arr[0].nook) || {};
      var categories = [
        { id: "RESTAURANTS", label: "Themes & Restaurants" },
        { id: "EVOLUTIONS", label: "Evolutions" },
        { id: "SHOPS", label: "Shops" },
        { id: "DEVS", label: "Creator Shops" }
      ];
      var activeCat = "RESTAURANTS";

      function render() {
        if (!m.back || !m.back.isConnected) return;
        var rl = O.getConfig().restaurant_level;
        var owned = rl.owned_items || ["default"];
        var curId = rl.current_theme_id || "default";
        var doc = m.doc;
        m.body.innerHTML = "";

        var header = doc.createElement("div");
        header.className = "oni-m-card";
        header.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;";
        header.innerHTML =
          '<div><b>Taiyaki Coin Purse: 🥐 ' + (rl.taiyaki_coins || 0).toLocaleString() + '</b>' +
          '<div style="font-size:12px;opacity:.7;">Owned: ' + owned.length + ' · Equipped: ' + curId + '</div></div>' +
          '<div style="display:flex;gap:8px;"><button type="button" class="oni-m-btn is-ghost" id="oni-st-nook">Back to Nook</button></div>';
        m.body.appendChild(header);
        var backBtn = m.body.querySelector("#oni-st-nook");
        if (backBtn) backBtn.onclick = function () { m.close(); O.openNook(); };

        var tabs = doc.createElement("div");
        tabs.className = "oni-m-tabs";
        categories.forEach(function (c) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = "oni-m-tab" + (c.id === activeCat ? " on" : "");
          b.textContent = c.label;
          b.onclick = function () { activeCat = c.id; render(); };
          tabs.appendChild(b);
        });
        m.body.appendChild(tabs);

        var grid = doc.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;";
        var bucket = cat[activeCat] || {};
        Object.keys(bucket).forEach(function (id) {
          var item = bucket[id];
          var isOwned = owned.indexOf(id) >= 0 || Number(item.price || 0) === 0;
          var isEq = curId === id;
          var name = O.tr(item.name, id.replace(/_/g, " "));
          var desc = O.tr(item.description, "");
          var card = doc.createElement("div");
          card.className = "oni-m-card";
          card.style.cssText = "display:flex;flex-direction:column;gap:8px;margin:0;border-color:" + (isEq ? (item.theme || "var(--rf-accent)") : "rgba(127,127,127,.14)") + ";";
          card.innerHTML =
            '<div style="display:flex;gap:10px;align-items:center;">' +
              '<img src="' + O.assetUrl(item.image) + '" alt="" style="width:52px;height:52px;border-radius:12px;object-fit:cover;background:rgba(127,127,127,.1);">' +
              '<div style="min-width:0;flex:1;">' +
                '<div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + name + '</div>' +
                '<div style="font-size:11.5px;opacity:.7;">' + (Number(item.price || 0) === 0 ? "Free Starter" : "🥐 " + priceOf(item) + " Coins") + '</div>' +
              '</div>' +
            '</div>' +
            (desc ? '<div style="font-size:11.5px;opacity:.75;line-height:1.4;flex:1;">' + desc + '</div>' : '<div style="flex:1"></div>');

          var actBtn = doc.createElement("button");
          actBtn.type = "button";
          actBtn.className = "oni-m-btn" + (isEq ? " is-ghost" : "");
          if (isEq) {
            actBtn.textContent = "Equipped";
            actBtn.disabled = true;
          } else if (isOwned) {
            actBtn.textContent = "Equip";
            actBtn.onclick = function () {
              if (owned.indexOf(id) < 0) owned.push(id);
              O.nook.equipItem(id);
              render();
            };
          } else {
            actBtn.textContent = "Buy · 🥐 " + priceOf(item);
            actBtn.onclick = function () {
              var res = O.nook.buyItem(id, item.price);
              if (!res.ok) {
                O.notify({ title: "Not enough Taiyaki Coins", body: "Need " + priceOf(item) + " coins to unlock " + name + ".", emoji: "🥐" });
              } else {
                O.nook.equipItem(id);
                render();
              }
            };
          }
          card.appendChild(actBtn);
          grid.appendChild(card);
        });
        m.body.appendChild(grid);
      }
      render();
    });
  };
})(window);
