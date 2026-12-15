/* Onigiri Kitchen Bento Game Modal (1:1 port of add-on 427107295)
   Gated behind OSRAddons.isInstalled("427107295") until installed in-app. */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  var DECOR_CATALOG = [
    { id: "bonsai", name: "Bonsai", jp: "盆栽", price: 15, desc: "A patient pine that grows fuller over the year." },
    { id: "furin", name: "Wind Chime", jp: "風鈴", price: 25, desc: "Glass fūrin by the window that rings in the breeze." },
    { id: "kakejiku", name: "Hanging Scroll", jp: "掛け軸", price: 35, desc: "Calligraphy of 継続 (keizoku) — keep going." },
    { id: "maneki", name: "Maneki-neko", jp: "招き猫", price: 50, desc: "Every guest tips +1 文 bonus mon." },
    { id: "daruma", name: "Daruma", jp: "達磨", price: 45, desc: "Wish granted after focus sprints: +30 文." },
    { id: "sakura", name: "Sakura Branch", jp: "桜の枝", price: 70, desc: "Petals drift across the kitchen counter." },
    { id: "usagi", name: "Moon Rabbit", jp: "兎", price: 150, desc: "+5 文 celebration tip on focus milestones." }
  ];

  var DISHES = [
    { name: "Salmon Onigiri", jp: "鮭おにぎり", emoji: "🍙", tip: 4 },
    { name: "Ume Plum Onigiri", jp: "梅おにぎり", emoji: "🍙", tip: 5 },
    { name: "Tamago Bento", jp: "卵弁当", emoji: "🍱", tip: 7 },
    { name: "Matcha & Dango", jp: "抹茶と団子", emoji: "🍡", tip: 6 }
  ];

  function kitchenState() {
    var O = G.OSROnigiri;
    var addonsCfg = O.getConfig().addons;
    addonsCfg.kitchen = addonsCfg.kitchen || {
      mon: 35,
      owned: [],
      guests: [{ id: 1, name: "Hana", dishIdx: 0 }, { id: 2, name: "Kenji", dishIdx: 1 }],
      servedTotal: 0,
      pet: { name: "Tama", species: "Calico cat", hunger: 82, mood: 86, fish: 3 }
    };
    return addonsCfg.kitchen;
  }

  G.OSROnigiriUI.openKitchen = function () {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O) return;
    var m = O.showModal({
      title: "Onigiri Kitchen (おにぎり食堂)",
      subtitle: "Serve waiting guests, earn 文 (mon), unlock shop decor & care for your kitchen pet",
      wide: true
    });
    if (!m) return;

    var tab = "counter";

    function renderGate() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:24px;text-align:center;";
      card.innerHTML =
        '<img src="' + O.assetUrl("oni/assets/games/nook_folder/sushi/onigiri_stand.jpg") + '" alt="" style="width:62px;height:62px;object-fit:cover;border-radius:14px;">' +
        '<h3 style="margin:10px 0 6px;">Onigiri Kitchen Add-on (427107295) Required</h3>' +
        '<p style="font-size:13px;opacity:.75;max-width:52ch;margin:0 auto 16px;">Install the Onigiri Kitchen add-on from your local Anki installation, upload an .ankiaddon archive, or install the Starter Pack right inside Socrates.</p>';
      var btns = doc.createElement("div");
      btns.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;";
      var b1 = doc.createElement("button"); b1.type = "button"; b1.className = "oni-m-btn"; b1.textContent = "Install Onigiri Kitchen Starter Pack";
      b1.onclick = function () { A.installStarterPack("427107295").then(render); };
      var b2 = doc.createElement("button"); b2.type = "button"; b2.className = "oni-m-btn is-ghost"; b2.textContent = "Import from Local Anki";
      b2.onclick = function () {
        A.importFromBridge("427107295").then(render, function (e) {
          O.notify({ title: "Bridge Notice", body: (e && e.message) || "Start Socratic Bridge with Anki 427107295 installed.", emoji: "🍱" });
        });
      };
      btns.appendChild(b1); btns.appendChild(b2);
      card.appendChild(btns);
      m.body.appendChild(card);
    }

    function render() {
      if (!A || !A.isInstalled("427107295")) { renderGate(); return; }
      var doc = m.doc;
      var k = kitchenState();
      m.body.innerHTML = "";

      // Sign bar
      var sign = doc.createElement("div");
      sign.className = "oni-m-card";
      sign.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;";
      sign.innerHTML =
        '<div><b style="font-size:16px;">🍙 Onigiri Kitchen · 継続は力なり</b><div style="font-size:12px;opacity:.72;">Served: ' + (k.servedTotal || 0) + ' guests · Owned decor: ' + k.owned.length + '</div></div>' +
        '<div style="display:flex;gap:10px;align-items:center;">' +
          '<span style="padding:4px 12px;border-radius:999px;background:rgba(245,158,11,.18);color:#d97706;font-weight:700;">' + (k.mon || 0) + ' 文</span>' +
        '</div>';
      m.body.appendChild(sign);

      var tabs = doc.createElement("div");
      tabs.className = "oni-m-tabs";
      [["counter", "Counter (" + k.guests.length + " waiting)"], ["shop", "店 Shop"], ["pet", "猫 " + k.pet.name]].forEach(function (t) {
        var b = doc.createElement("button"); b.type = "button";
        b.className = "oni-m-tab" + (tab === t[0] ? " on" : "");
        b.textContent = t[1];
        b.onclick = function () { tab = t[0]; render(); };
        tabs.appendChild(b);
      });
      m.body.appendChild(tabs);

      if (tab === "counter") {
        var counterCard = doc.createElement("div");
        counterCard.className = "oni-m-card";
        counterCard.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b>Waiting Guests</b><button type="button" class="oni-m-btn is-ghost" id="oni-k-invite">Invite Next Guest</button></div>';
        if (!k.guests.length) counterCard.innerHTML += "<div style='opacity:.7;font-size:12.5px;'>All guests served! Study more cards or click Invite Next Guest.</div>";
        k.guests.forEach(function (g, idx) {
          var dish = DISHES[g.dishIdx % DISHES.length];
          var bonus = k.owned.indexOf("maneki") >= 0 ? 1 : 0;
          var r = doc.createElement("div");
          r.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid rgba(127,127,127,.14);";
          r.innerHTML = '<div><b>' + dish.emoji + ' ' + g.name + '</b> · wants ' + dish.name + ' <span style="opacity:.65;">(' + dish.jp + ')</span></div>';
          var srv = doc.createElement("button"); srv.type = "button"; srv.className = "oni-m-btn";
          srv.textContent = "Serve (+" + (dish.tip + bonus) + " 文)";
          srv.onclick = function () {
            k.mon = (k.mon || 0) + dish.tip + bonus;
            k.servedTotal = (k.servedTotal || 0) + 1;
            k.pet.fish = (k.pet.fish || 0) + 1;
            k.guests.splice(idx, 1);
            O.save();
            O.notify({ title: "Served " + g.name + "!", body: "+" + (dish.tip + bonus) + " 文 & +1 treat for " + k.pet.name + ".", emoji: dish.emoji });
            render();
          };
          r.appendChild(srv);
          counterCard.appendChild(r);
        });
        m.body.appendChild(counterCard);
        doc.getElementById("oni-k-invite").onclick = function () {
          var names = ["Sora", "Mina", "Haru", "Yuki", "Ren", "Kaito"];
          k.guests.push({ id: Date.now(), name: names[Math.floor(Math.random() * names.length)], dishIdx: Math.floor(Math.random() * DISHES.length) });
          O.save(); render();
        };
      } else if (tab === "shop") {
        var grid = doc.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;";
        DECOR_CATALOG.forEach(function (it) {
          var owned = k.owned.indexOf(it.id) >= 0;
          var c = doc.createElement("div"); c.className = "oni-m-card"; c.style.margin = "0";
          c.innerHTML = '<b>' + it.jp + ' · ' + it.name + '</b><div style="font-size:11.5px;opacity:.75;margin:4px 0 10px;">' + it.desc + '</div>';
          var btn = doc.createElement("button"); btn.type = "button";
          btn.className = "oni-m-btn" + (owned ? " is-ghost" : "");
          btn.disabled = owned;
          btn.textContent = owned ? "Placed in Kitchen" : "Buy · " + it.price + " 文";
          btn.onclick = function () {
            if ((k.mon || 0) < it.price) { O.notify({ title: "Need more 文", body: "Serve guests to earn " + it.price + " 文.", emoji: "文" }); return; }
            k.mon -= it.price;
            k.owned.push(it.id);
            O.save(); render();
          };
          c.appendChild(btn);
          grid.appendChild(c);
        });
        m.body.appendChild(grid);
      } else {
        var petCard = doc.createElement("div");
        petCard.className = "oni-m-card";
        petCard.innerHTML =
          '<b>🐱 ' + k.pet.name + ' (' + k.pet.species + ')</b>' +
          '<div style="margin:8px 0;font-size:12.5px;">Tummy: <b>' + k.pet.hunger + '%</b> · Happiness: <b>' + k.pet.mood + '%</b> · Treats: <b>🐟 ' + (k.pet.fish || 0) + '</b></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="oni-m-btn" id="oni-kp-feed">Feed (🐟 1)</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-kp-pet">なでる Pet</button>' +
            '<button type="button" class="oni-m-btn is-ghost" id="oni-kp-play">遊ぶ Play</button>' +
          '</div>';
        m.body.appendChild(petCard);
        doc.getElementById("oni-kp-feed").onclick = function () {
          if ((k.pet.fish || 0) <= 0) return;
          k.pet.fish--; k.pet.hunger = Math.min(100, k.pet.hunger + 18); k.pet.mood = Math.min(100, k.pet.mood + 6);
          O.save(); render();
        };
        doc.getElementById("oni-kp-pet").onclick = function () { k.pet.mood = Math.min(100, k.pet.mood + 10); O.save(); render(); };
        doc.getElementById("oni-kp-play").onclick = function () { k.pet.mood = Math.min(100, k.pet.mood + 14); k.pet.hunger = Math.max(0, k.pet.hunger - 5); O.save(); render(); };
      }
    }
    render();
  };
})(window);
