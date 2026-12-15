/* Onigimon Reviewer HUD (1:1 Onigiri port) */
(function (W) {
  "use strict";
  var host = W.OSRHostWin || W.parent;
  var Oni = host && host.OSROnigiri;
  var Addons = host && host.OSRAddons;
  if (!Oni) return;

  var minimized = false;

  function spriteUrl(id, shiny) {
    return "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" + (shiny ? "shiny/" : "") + (Number(id) || 25) + ".png";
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
    var care = mon.care || { mood: mon.happiness != null ? mon.happiness : 80, hunger: mon.hunger != null ? mon.hunger : 80, energy: mon.energy != null ? mon.energy : 80 };
    if (!existing) {
      existing = doc.createElement("div");
      existing.id = "onigimon-hud-host";
      existing.className = "onigimon-hud-host";
      doc.body.appendChild(existing);
    }
    existing.classList.toggle("is-min", minimized);
    var pid = mon.pokedex_id || mon.pokedexId || 25;
    existing.innerHTML =
      '<img class="onigimon-hud-sprite" src="' + (mon.sprite_url || spriteUrl(pid, mon.shiny)) + '" alt="' + (mon.name || "Onigimon") + '">' +
      '<div class="onigimon-hud-info">' +
        '<div class="onigimon-hud-top"><span>' + (mon.nickname || mon.name) + '</span><span class="onigimon-hud-lv">Lv ' + (mon.level || 1) + '</span></div>' +
        '<div class="onigimon-hud-bars">' +
          '<div class="onigimon-hud-bar" title="Mood ' + Math.round(care.mood || 0) + '%"><i style="width:' + Math.round(care.mood || 0) + '%;background:#f59e0b"></i></div>' +
          '<div class="onigimon-hud-bar" title="Hunger ' + Math.round(care.hunger || 0) + '%"><i style="width:' + Math.round(care.hunger || 0) + '%;background:#22c55e"></i></div>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="onigimon-hud-min" title="' + (minimized ? "Expand" : "Minimize") + '">' + (minimized ? "+" : "−") + '</button>';

    existing.querySelector(".onigimon-hud-min").onclick = function (e) {
      e.stopPropagation();
      minimized = !minimized;
      render();
    };
    existing.onclick = function () {
      Oni.openOnigimon();
    };
  }

  host.addEventListener("osr-onigiri-review", render);
  host.addEventListener("osr-onigiri-save", render);
  if (W.document.readyState !== "loading") setTimeout(render, 40);
  else W.document.addEventListener("DOMContentLoaded", function () { setTimeout(render, 40); });
})(window);
