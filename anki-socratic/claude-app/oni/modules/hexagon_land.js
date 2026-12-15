/* Hexagon Land Interactive SVG Island Builder Modal (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  var TERRAINS = [
    { id: "grass", label: "Grass", fill: "#7ecf70", stroke: "#58a84a", cost: 15 },
    { id: "sand", label: "Sand", fill: "#f2d68a", stroke: "#d4b35f", cost: 15 },
    { id: "flower", label: "Meadow", fill: "#9fe38b", stroke: "#69b85b", cost: 20 },
    { id: "forest", label: "Forest", fill: "#4e9d59", stroke: "#377440", cost: 20 },
    { id: "water", label: "Water", fill: "#5ab4e6", stroke: "#3a8fc2", cost: 15 },
    { id: "dirt", label: "Earth", fill: "#c2936b", stroke: "#9c7049", cost: 15 },
    { id: "stone", label: "Stone", fill: "#9ea6b2", stroke: "#77808d", cost: 20 },
    { id: "snow", label: "Snow", fill: "#eef5fb", stroke: "#c4d4e3", cost: 25 }
  ];
  var TERRAIN_MAP = {};
  TERRAINS.forEach(function (t) { TERRAIN_MAP[t.id] = t; });

  var PROPS = [
    { id: "house", category: "building", label: "Cottage", emoji: "🏡", cost: 30 },
    { id: "tree", category: "decor", label: "Oak Tree", emoji: "🌳", cost: 15 },
    { id: "bush", category: "decor", label: "Flower Bush", emoji: "🌺", cost: 15 },
    { id: "onigiri_san", category: "inhabitant", label: "Onigiri-san", sprite: "oni/assets/games/hexagon_land/onigiri_san.svg", cost: 25 },
    { id: "taiyaki", category: "inhabitant", label: "Taiyaki", sprite: "oni/assets/games/hexagon_land/taiyaki_inhabitant.svg", cost: 25 },
    { id: "dango", category: "inhabitant", label: "Dango", sprite: "oni/assets/games/hexagon_land/dango_inhabitant.svg", cost: 25 },
    { id: "mochi", category: "inhabitant", label: "Mochi", sprite: "oni/assets/games/hexagon_land/mochi_inhabitant.svg", cost: 25 },
    { id: "nigiri", category: "inhabitant", label: "Nigiri", sprite: "oni/assets/games/hexagon_land/nigiri_inhabitant.svg", cost: 25 },
    { id: "pikachu", category: "inhabitant", label: "Pikachu", sprite: "oni/assets/games/hexagon_land/pikachu_inhabitant.svg", cost: 35 }
  ];
  var PROP_MAP = {};
  PROPS.forEach(function (p) { PROP_MAP[p.id] = p; });

  var DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

  function hexToPixel(q, r, size) {
    return {
      x: size * Math.sqrt(3) * (q + r / 2),
      y: size * 1.5 * r
    };
  }
  function hexPoints(cx, cy, size) {
    var pts = [];
    for (var i = 0; i < 6; i++) {
      var angle = (Math.PI / 180) * (60 * i - 30);
      pts.push((cx + size * Math.cos(angle)).toFixed(1) + "," + (cy + size * Math.sin(angle)).toFixed(1));
    }
    return pts.join(" ");
  }

  G.OSROnigiriUI.openHexagon = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: O.hexagon.getState().island_name || "Hexagon Land",
      subtitle: "Click dashed tiles to expand · Click owned tiles to paint terrain or place inhabitants",
      wide: true
    });
    if (!m) return;

    var tool = { kind: "terrain", id: "grass" };

    function render() {
      var hx = O.hexagon.getState();
      var tiles = hx.tiles || {};
      var lands = Object.keys(tiles).length;
      var level = O.hexagon.levelFromLands(lands);
      var rank = O.hexagon.levelTitle(level);
      var expandCost = Math.min(140, 18 + Math.floor(lands / 3) * 5);
      var doc = m.doc;
      m.body.innerHTML = "";

      // HUD bar
      var bar = doc.createElement("div");
      bar.className = "oni-m-card";
      bar.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;";
      bar.innerHTML =
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">' +
          '<b style="font-size:15px;">' + (hx.island_name || "Hexagon Land") + '</b>' +
          '<span style="padding:3px 9px;border-radius:999px;background:var(--rf-accent,#2386d8);color:#fff;font-size:11.5px;font-weight:600;">Lv ' + level + ' · ' + rank + '</span>' +
          '<span style="padding:3px 9px;border-radius:999px;background:rgba(245,158,11,.15);color:#d97706;font-size:12px;font-weight:600;">⬡ ' + (hx.hex_coins || 0) + ' Hexagon Coins</span>' +
          '<span style="font-size:12px;opacity:.7;">' + lands + ' tiles · +' + O.hexagon.coinRate() + '/review</span>' +
        '</div>' +
        '<div style="display:flex;gap:8px;align-items:center;">' +
          (hx.keys_of_the_island
            ? '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-rename">Rename Island</button>'
            : '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-keys">🔑 Unlock Keys (5,000)</button>') +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-toggle">' + (hx.enabled ? "Disable" : "Enable") + '</button>' +
        '</div>';
      m.body.appendChild(bar);

      var rn = doc.getElementById("oni-hex-rename");
      if (rn) rn.onclick = function () {
        var name = G.prompt("Rename your island:", hx.island_name || "Hexagon Land");
        if (name) { O.hexagon.setIslandName(name); render(); }
      };
      var ky = doc.getElementById("oni-hex-keys");
      if (ky) ky.onclick = function () {
        var r = O.hexagon.buyKeys();
        if (r.ok) { O.notify({ title: "Keys of the Island Unlocked!", body: "Rate boosted to 1.5/review!", emoji: "🔑" }); render(); }
        else O.notify({ title: "Need 5,000 Hexagon Coins", body: "Currently have " + (hx.hex_coins || 0) + ".", emoji: "⬡" });
      };
      doc.getElementById("oni-hex-toggle").onclick = function () {
        hx.enabled = !hx.enabled;
        O.save();
        render();
      };

      // Palette bar
      var pal = doc.createElement("div");
      pal.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;";
      TERRAINS.forEach(function (t) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-tab" + (tool.kind === "terrain" && tool.id === t.id ? " on" : "");
        b.innerHTML = '<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + t.fill + ';margin-right:5px;"></span>' + t.label;
        b.onclick = function () { tool = { kind: "terrain", id: t.id }; render(); };
        pal.appendChild(b);
      });
      PROPS.forEach(function (p) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-tab" + (tool.kind === "prop" && tool.id === p.id ? " on" : "");
        b.textContent = (p.emoji || "🍙") + " " + p.label + " (" + p.cost + ")";
        b.onclick = function () { tool = { kind: "prop", id: p.id }; render(); };
        pal.appendChild(b);
      });
      m.body.appendChild(pal);

      // Build frontier tiles around owned tiles
      var frontier = {};
      Object.keys(tiles).forEach(function (k) {
        var sp = k.split(",");
        var q = Number(sp[0]), r = Number(sp[1]);
        DIRS.forEach(function (d) {
          var fk = (q + d[0]) + "," + (r + d[1]);
          if (!tiles[fk]) frontier[fk] = { q: q + d[0], r: r + d[1] };
        });
      });

      var size = 38;
      var allCoords = Object.keys(tiles).map(function (k) {
        var p = k.split(","); return hexToPixel(Number(p[0]), Number(p[1]), size);
      }).concat(Object.keys(frontier).map(function (k) {
        var f = frontier[k]; return hexToPixel(f.q, f.r, size);
      }));
      var minX = Math.min.apply(null, allCoords.map(function (c) { return c.x; })) - 60;
      var maxX = Math.max.apply(null, allCoords.map(function (c) { return c.x; })) + 60;
      var minY = Math.min.apply(null, allCoords.map(function (c) { return c.y; })) - 60;
      var maxY = Math.max.apply(null, allCoords.map(function (c) { return c.y; })) + 60;

      var stage = doc.createElement("div");
      stage.className = "oni-m-card";
      stage.style.cssText = "padding:8px;overflow:auto;min-height:360px;display:flex;justify-content:center;align-items:center;background:radial-gradient(circle at center,rgba(90,180,230,.18),rgba(90,180,230,.05));";

      var NS = "http://www.w3.org/2000/svg";
      var svg = doc.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", [minX, minY, maxX - minX, maxY - minY].join(" "));
      svg.style.cssText = "width:100%;max-height:430px;min-height:340px;";

      // Draw frontier expansion hexes
      Object.keys(frontier).forEach(function (fk) {
        var f = frontier[fk];
        var pt = hexToPixel(f.q, f.r, size);
        var g = doc.createElementNS(NS, "g");
        g.style.cursor = "pointer";
        var poly = doc.createElementNS(NS, "polygon");
        poly.setAttribute("points", hexPoints(pt.x, pt.y, size - 2));
        poly.setAttribute("fill", "rgba(127,127,127,0.08)");
        poly.setAttribute("stroke", "rgba(127,127,127,0.4)");
        poly.setAttribute("stroke-dasharray", "4 3");
        poly.setAttribute("stroke-width", "1.4");
        var lbl = doc.createElementNS(NS, "text");
        lbl.setAttribute("x", pt.x);
        lbl.setAttribute("y", pt.y + 4);
        lbl.setAttribute("text-anchor", "middle");
        lbl.setAttribute("font-size", "10");
        lbl.setAttribute("fill", "currentColor");
        lbl.setAttribute("opacity", "0.6");
        lbl.textContent = "+" + expandCost;
        g.appendChild(poly);
        g.appendChild(lbl);
        g.onclick = function () {
          var terrain = tool.kind === "terrain" ? tool.id : "grass";
          var res = O.hexagon.expandTile(f.q, f.r, terrain, expandCost);
          if (!res.ok) O.notify({ title: "Not enough coins", body: "Expanding costs " + expandCost + " Hexagon Coins.", emoji: "⬡" });
          else render();
        };
        svg.appendChild(g);
      });

      // Draw owned hexes
      Object.keys(tiles).forEach(function (tk) {
        var p = tk.split(",");
        var tData = tiles[tk];
        var pt = hexToPixel(Number(p[0]), Number(p[1]), size);
        var tm = TERRAIN_MAP[tData.terrain] || TERRAINS[0];
        var g = doc.createElementNS(NS, "g");
        g.style.cursor = "pointer";

        var poly = doc.createElementNS(NS, "polygon");
        poly.setAttribute("points", hexPoints(pt.x, pt.y, size - 1.5));
        poly.setAttribute("fill", tm.fill);
        poly.setAttribute("stroke", tm.stroke);
        poly.setAttribute("stroke-width", "2");
        g.appendChild(poly);

        var spots = tData.spots || {};
        var centerSpot = spots.center || spots.bottom;
        if (centerSpot) {
          var prop = PROP_MAP[centerSpot.item];
          if (prop && prop.sprite) {
            var img = doc.createElementNS(NS, "image");
            img.setAttribute("href", O.assetUrl(prop.sprite));
            img.setAttribute("x", pt.x - 16);
            img.setAttribute("y", pt.y - 18);
            img.setAttribute("width", "32");
            img.setAttribute("height", "32");
            g.appendChild(img);
          } else {
            var ic = doc.createElementNS(NS, "text");
            ic.setAttribute("x", pt.x);
            ic.setAttribute("y", pt.y + 7);
            ic.setAttribute("text-anchor", "middle");
            ic.setAttribute("font-size", "22");
            ic.textContent = (prop && prop.emoji) || "🌳";
            g.appendChild(ic);
          }
        }

        g.onclick = function () {
          if (tool.kind === "terrain") {
            var tCost = (TERRAIN_MAP[tool.id] && TERRAIN_MAP[tool.id].cost) || 15;
            var res = O.hexagon.paintTerrain(tk, tool.id, tCost);
            if (!res.ok) O.notify({ title: "Not enough coins", body: "Painting costs " + tCost + " Hexagon Coins.", emoji: "⬡" });
            else render();
          } else {
            var pr = PROP_MAP[tool.id];
            if (!pr) return;
            var resP = O.hexagon.placeSpot(tk, "center", pr.category, pr.id, pr.cost);
            if (!resP.ok) O.notify({ title: "Not enough coins", body: pr.label + " costs " + pr.cost + " Hexagon Coins.", emoji: "⬡" });
            else render();
          }
        };
        svg.appendChild(g);
      });

      stage.appendChild(svg);
      m.body.appendChild(stage);
    }
    render();
  };
})(window);
