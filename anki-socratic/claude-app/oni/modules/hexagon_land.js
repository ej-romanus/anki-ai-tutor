/* Hexagon Land Interactive 7-Spot SVG Island Builder (1:1 Onigiri port) */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  var TERRAIN_COLORS = {
    grass:  { fill: "#7ecf70", stroke: "#58a84a" },
    sand:   { fill: "#f2d68a", stroke: "#d4b35f" },
    dirt:   { fill: "#c2936b", stroke: "#9c7049" },
    stone:  { fill: "#9ea6b2", stroke: "#77808d" },
    snow:   { fill: "#eef5fb", stroke: "#c4d4e3" },
    magic:  { fill: "#c084fc", stroke: "#9333ea" },
    water:  { fill: "#5ab4e6", stroke: "#3a8fc2" },
    flower: { fill: "#9fe38b", stroke: "#69b85b" },
    forest: { fill: "#4e9d59", stroke: "#377440" }
  };

  var SPOT_KEYS = ["top_left", "top_right", "middle_left", "center", "middle_right", "bottom_left", "bottom_right"];
  var SPOT_OFFSETS = {
    center:       { dx: 0,    dy: 0 },
    top_left:     { dx: -15,  dy: -16 },
    top_right:    { dx: 15,   dy: -16 },
    middle_left:  { dx: -22,  dy: 1 },
    middle_right: { dx: 22,   dy: 1 },
    bottom_left:  { dx: -15,  dy: 17 },
    bottom_right: { dx: 15,   dy: 17 },
    top:          { dx: 0,    dy: -18 },
    bottom:       { dx: 0,    dy: 18 }
  };

  var ICON_EMOJIS = {
    tree_green: "🌳", pine_green: "🌲", flower_yellow: "🌼", flower_blue: "🪻", rock_moss: "🪨",
    rock: "🪨", bush: "🌺", campfire: "🔥", fountain: "⛲", lantern: "🏮",
    cottage: "🏡", tower: "🗼", sand_house: "🏜️", castle: "🏰",
    alien_green: "👾", alien_blue: "🛸", alien_pink: "🐙", alien_yellow: "🐥", alien_beige: "🦔"
  };

  var MASCOTS = [
    { id: "onigiri_san", label: "Onigiri-san", sprite: "oni/assets/games/hexagon_land/onigiri_san.svg", cost: 25 },
    { id: "taiyaki",     label: "Taiyaki",     sprite: "oni/assets/games/hexagon_land/taiyaki_inhabitant.svg", cost: 25 },
    { id: "dango",       label: "Dango",       sprite: "oni/assets/games/hexagon_land/dango_inhabitant.svg", cost: 25 },
    { id: "mochi",       label: "Mochi",       sprite: "oni/assets/games/hexagon_land/mochi_inhabitant.svg", cost: 25 },
    { id: "nigiri",      label: "Nigiri",      sprite: "oni/assets/games/hexagon_land/nigiri_inhabitant.svg", cost: 25 },
    { id: "pikachu",     label: "Pikachu",     sprite: "oni/assets/games/hexagon_land/pikachu_inhabitant.svg", cost: 35 }
  ];
  var MASCOT_MAP = {};
  MASCOTS.forEach(function (m) { MASCOT_MAP[m.id] = m; });

  var WALL_COLORS = { wood_wall: "#b47b48", stone_wall: "#8e97a4", sand_wall: "#e0c286", red_wall: "#c85d53" };
  var ROOF_COLORS = { red_roof: "#d9534f", stone_roof: "#586170", blue_roof: "#4f81bd", thatch_roof: "#c8a951" };

  var DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

  function hexToPixel(q, r, size) {
    return { x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r };
  }
  function hexPoints(cx, cy, size) {
    var pts = [];
    for (var i = 0; i < 6; i++) {
      var a = (Math.PI / 180) * (60 * i - 30);
      pts.push((cx + size * Math.cos(a)).toFixed(1) + "," + (cy + size * Math.sin(a)).toFixed(1));
    }
    return pts.join(" ");
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  G.OSROnigiriUI.openHexagon = function () {
    var O = G.OSROnigiri;
    if (!O) return;
    var m = O.showModal({
      title: O.hexagon.getState().island_name || "Hexagon Land",
      subtitle: "Click dashed hexes to expand · Pick a tab & click any of the 7 spots on owned tiles",
      wide: true
    });
    if (!m) return;

    var cat = null;
    var activeTab = "terrain"; // terrain | building | decor | inhabitant | erase
    var tool = { kind: "terrain", id: "grass", cost: 15, label: "Grass" };
    var buildingParts = { wall: "wood_wall", roof: "red_roof" };
    var zoom = 1;
    var panX = 0, panY = 0;

    function buildLists() {
      var hxCat = (cat && cat.hexagon) || {};
      var terrains = Object.keys(hxCat.TERRAIN_ITEMS || TERRAIN_COLORS).map(function (id) {
        var it = (hxCat.TERRAIN_ITEMS && hxCat.TERRAIN_ITEMS[id]) || {};
        var col = TERRAIN_COLORS[id] || TERRAIN_COLORS.grass;
        return { id: id, label: it.label || id, cost: Number((it.cost && it.cost.coins) || 15), fill: col.fill, stroke: col.stroke };
      });
      var buildings = Object.keys(hxCat.BUILDING_ITEMS || { cottage: 1, tower: 1, sand_house: 1, castle: 1 }).map(function (id) {
        var it = (hxCat.BUILDING_ITEMS && hxCat.BUILDING_ITEMS[id]) || {};
        return { id: id, category: "building", label: it.label || id, cost: Number((it.cost && it.cost.coins) || 25), emoji: ICON_EMOJIS[id] || "🏡" };
      });
      var decor = Object.keys(hxCat.DECOR_ITEMS || { tree_green: 1, pine_green: 1, flower_yellow: 1, flower_blue: 1, rock_moss: 1 }).map(function (id) {
        var it = (hxCat.DECOR_ITEMS && hxCat.DECOR_ITEMS[id]) || {};
        return { id: id, category: "decor", label: it.label || id, cost: Number((it.cost && it.cost.coins) || 15), emoji: ICON_EMOJIS[id] || "🌳" };
      });
      var aliens = Object.keys(hxCat.INHABITANT_ITEMS || {}).map(function (id) {
        var it = hxCat.INHABITANT_ITEMS[id] || {};
        return { id: id, category: "inhabitant", label: it.label || id, cost: Number((it.cost && it.cost.coins) || 25), emoji: ICON_EMOJIS[id] || "👾" };
      });
      var inhabs = MASCOTS.map(function (x) {
        return { id: x.id, category: "inhabitant", label: x.label, cost: x.cost, sprite: x.sprite };
      }).concat(aliens);
      var parts = hxCat.BUILDING_PART_ITEMS || { wood_wall: { label: "Wood wall" }, stone_wall: { label: "Stone wall" }, sand_wall: { label: "Sand wall" }, red_roof: { label: "Red roof" }, stone_roof: { label: "Stone roof" } };
      return { terrains: terrains, buildings: buildings, decor: decor, inhabs: inhabs, parts: parts };
    }

    function render() {
      var lists = buildLists();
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
      bar.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;";
      bar.innerHTML =
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<b style="font-size:15px;">' + esc(hx.island_name || "Hexagon Land") + '</b>' +
          '<span style="padding:3px 9px;border-radius:999px;background:var(--rf-accent,#2386d8);color:#fff;font-size:11.5px;font-weight:600;">Lv ' + level + ' · ' + esc(rank) + '</span>' +
          '<span style="padding:3px 9px;border-radius:999px;background:rgba(245,158,11,.15);color:#d97706;font-size:12px;font-weight:600;">⬡ ' + (hx.hex_coins || 0) + ' Coins</span>' +
          '<span style="font-size:12px;opacity:.7;">' + lands + ' tiles · +' + O.hexagon.coinRate() + '/rev</span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-undo" ' + (hx.can_undo ? '' : 'disabled') + ' style="height:30px;padding:0 10px;">Undo</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-zm" style="height:30px;padding:0 9px;">−</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-zp" style="height:30px;padding:0 9px;">+</button>' +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-zr" style="height:30px;padding:0 9px;">Reset</button>' +
          (hx.keys_of_the_island
            ? '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-rename" style="height:30px;">Rename</button>'
            : '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-keys" style="height:30px;">🔑 Keys (5k)</button>') +
          '<button type="button" class="oni-m-btn is-ghost" id="oni-hex-toggle" style="height:30px;">' + (hx.enabled ? "Disable" : "Enable") + '</button>' +
        '</div>';
      m.body.appendChild(bar);

      doc.getElementById("oni-hex-undo").onclick = function () {
        var r = O.hexagon.undo();
        if (r.ok) render();
      };
      doc.getElementById("oni-hex-zm").onclick = function () { zoom = Math.max(0.55, +(zoom - 0.15).toFixed(2)); render(); };
      doc.getElementById("oni-hex-zp").onclick = function () { zoom = Math.min(2.2, +(zoom + 0.15).toFixed(2)); render(); };
      doc.getElementById("oni-hex-zr").onclick = function () { zoom = 1; panX = 0; panY = 0; render(); };
      var rn = doc.getElementById("oni-hex-rename");
      if (rn) rn.onclick = function () {
        var name = G.prompt("Rename your island:", hx.island_name || "Hexagon Land");
        if (name) { O.hexagon.setIslandName(name); render(); }
      };
      var ky = doc.getElementById("oni-hex-keys");
      if (ky) ky.onclick = function () {
        var r = O.hexagon.buyKeys();
        if (r.ok) { O.notify({ title: "Keys of the Island Unlocked!", body: "Rate boosted + island rename unlocked!", emoji: "🔑" }); render(); }
        else O.notify({ title: "Need 5,000 Hexagon Coins", body: "Currently have " + (hx.hex_coins || 0) + ".", emoji: "⬡" });
      };
      // getState() is a copy: switch the stored setting itself
      doc.getElementById("oni-hex-toggle").onclick = function () { var real = O.getConfig().hexagon_land; real.enabled = !real.enabled; O.save(); render(); };

      // Category Tabs
      var catTabs = doc.createElement("div");
      catTabs.className = "oni-m-tabs";
      [
        ["terrain", "Terrains"],
        ["building", "Buildings"],
        ["decor", "Decor"],
        ["inhabitant", "Inhabitants"],
        ["erase", "Erase Spot"]
      ].forEach(function (t) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "oni-m-tab" + (activeTab === t[0] ? " on" : "");
        b.textContent = t[1];
        b.onclick = function () {
          activeTab = t[0];
          if (t[0] === "terrain") tool = { kind: "terrain", id: lists.terrains[0].id, cost: lists.terrains[0].cost };
          else if (t[0] === "building") tool = { kind: "prop", category: "building", id: lists.buildings[0].id, cost: lists.buildings[0].cost };
          else if (t[0] === "decor") tool = { kind: "prop", category: "decor", id: lists.decor[0].id, cost: lists.decor[0].cost };
          else if (t[0] === "inhabitant") tool = { kind: "prop", category: "inhabitant", id: lists.inhabs[0].id, cost: lists.inhabs[0].cost };
          else tool = { kind: "erase", category: "erase", id: "", cost: 0 };
          render();
        };
        catTabs.appendChild(b);
      });
      m.body.appendChild(catTabs);

      // Item Palette for active tab
      var pal = doc.createElement("div");
      pal.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;";
      if (activeTab === "terrain") {
        lists.terrains.forEach(function (t) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = "oni-m-tab" + (tool.kind === "terrain" && tool.id === t.id ? " on" : "");
          b.innerHTML = '<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + t.fill + ';margin-right:5px;"></span>' + esc(t.label) + ' (' + t.cost + ')';
          b.onclick = function () { tool = { kind: "terrain", id: t.id, cost: t.cost, label: t.label }; render(); };
          pal.appendChild(b);
        });
      } else if (activeTab === "erase") {
        pal.innerHTML = '<span style="font-size:12px;opacity:.75;">Click any occupied spot ring on a hex tile to clear it.</span>';
      } else {
        var src = activeTab === "building" ? lists.buildings : activeTab === "decor" ? lists.decor : lists.inhabs;
        src.forEach(function (p) {
          var b = doc.createElement("button");
          b.type = "button";
          b.className = "oni-m-tab" + (tool.kind === "prop" && tool.id === p.id ? " on" : "");
          b.innerHTML = (p.sprite ? '<img src="' + O.assetUrl(p.sprite) + '" style="width:14px;height:14px;vertical-align:-2px;margin-right:4px;">' : ((p.emoji || "🌳") + " ")) + esc(p.label) + " (" + p.cost + ")";
          b.onclick = function () { tool = { kind: "prop", category: p.category, id: p.id, cost: p.cost, label: p.label }; render(); };
          pal.appendChild(b);
        });
      }
      m.body.appendChild(pal);

      // Modular Building Customizer when building tab selected
      if (activeTab === "building") {
        var bBar = doc.createElement("div");
        bBar.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;font-size:12px;";
        bBar.innerHTML = '<span>Wall:</span>';
        Object.keys(WALL_COLORS).forEach(function (wk) {
          var wb = doc.createElement("button");
          wb.type = "button"; wb.className = "oni-m-tab" + (buildingParts.wall === wk ? " on" : "");
          wb.innerHTML = '<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + WALL_COLORS[wk] + ';margin-right:4px;"></span>' + wk.replace("_wall", "");
          wb.onclick = function () { buildingParts.wall = wk; render(); };
          bBar.appendChild(wb);
        });
        var rLbl = doc.createElement("span"); rLbl.style.marginLeft = "8px"; rLbl.textContent = "Roof:";
        bBar.appendChild(rLbl);
        Object.keys(ROOF_COLORS).forEach(function (rk) {
          var rb = doc.createElement("button");
          rb.type = "button"; rb.className = "oni-m-tab" + (buildingParts.roof === rk ? " on" : "");
          rb.innerHTML = '<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + ROOF_COLORS[rk] + ';margin-right:4px;"></span>' + rk.replace("_roof", "");
          rb.onclick = function () { buildingParts.roof = rk; render(); };
          bBar.appendChild(rb);
        });
        m.body.appendChild(bBar);
      }

      // Compute frontier + SVG bounds
      var frontier = {};
      Object.keys(tiles).forEach(function (k) {
        var sp = k.split(",");
        var q = Number(sp[0]), r = Number(sp[1]);
        DIRS.forEach(function (d) {
          var fk = (q + d[0]) + "," + (r + d[1]);
          if (!tiles[fk]) frontier[fk] = { q: q + d[0], r: r + d[1] };
        });
      });

      var size = 46;
      var allCoords = Object.keys(tiles).map(function (k) {
        var p = k.split(","); return hexToPixel(Number(p[0]), Number(p[1]), size);
      }).concat(Object.keys(frontier).map(function (k) {
        var f = frontier[k]; return hexToPixel(f.q, f.r, size);
      }));
      var baseMinX = Math.min.apply(null, allCoords.map(function (c) { return c.x; })) - 64;
      var baseMaxX = Math.max.apply(null, allCoords.map(function (c) { return c.x; })) + 64;
      var baseMinY = Math.min.apply(null, allCoords.map(function (c) { return c.y; })) - 64;
      var baseMaxY = Math.max.apply(null, allCoords.map(function (c) { return c.y; })) + 64;
      var baseW = baseMaxX - baseMinX, baseH = baseMaxY - baseMinY;
      var vbW = baseW / zoom, vbH = baseH / zoom;
      var vbX = baseMinX + (baseW - vbW) / 2 + panX;
      var vbY = baseMinY + (baseH - vbH) / 2 + panY;

      var stage = doc.createElement("div");
      stage.className = "oni-m-card";
      stage.style.cssText = "padding:8px;overflow:hidden;min-height:360px;display:flex;justify-content:center;align-items:center;background:radial-gradient(circle at center,rgba(90,180,230,.18),rgba(90,180,230,.05));cursor:grab;";

      var dragPan = null;
      stage.onpointerdown = function (e) {
        if (e.target.closest("[data-hex-act]")) return;
        dragPan = { x: e.clientX, y: e.clientY, px: panX, py: panY };
      };
      stage.onpointermove = function (e) {
        if (!dragPan) return;
        panX = dragPan.px - (e.clientX - dragPan.x) * (vbW / Math.max(300, stage.clientWidth || 600));
        panY = dragPan.py - (e.clientY - dragPan.y) * (vbH / Math.max(240, stage.clientHeight || 360));
        svg.setAttribute("viewBox", [vbX + (panX - dragPan.px), vbY + (panY - dragPan.py), vbW, vbH].join(" "));
      };
      stage.onpointerup = function () { dragPan = null; };

      var NS = "http://www.w3.org/2000/svg";
      var svg = doc.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", [vbX, vbY, vbW, vbH].join(" "));
      svg.style.cssText = "width:100%;max-height:430px;min-height:340px;";

      // Frontier expansion tiles
      Object.keys(frontier).forEach(function (fk) {
        var f = frontier[fk];
        var pt = hexToPixel(f.q, f.r, size);
        var g = doc.createElementNS(NS, "g");
        g.setAttribute("data-hex-act", "expand");
        g.style.cursor = "pointer";
        var poly = doc.createElementNS(NS, "polygon");
        poly.setAttribute("points", hexPoints(pt.x, pt.y, size - 2));
        poly.setAttribute("fill", "rgba(127,127,127,0.08)");
        poly.setAttribute("stroke", "rgba(127,127,127,0.4)");
        poly.setAttribute("stroke-dasharray", "4 3");
        poly.setAttribute("stroke-width", "1.4");
        var lbl = doc.createElementNS(NS, "text");
        lbl.setAttribute("x", pt.x); lbl.setAttribute("y", pt.y + 4);
        lbl.setAttribute("text-anchor", "middle"); lbl.setAttribute("font-size", "10");
        lbl.setAttribute("fill", "currentColor"); lbl.setAttribute("opacity", "0.6");
        lbl.textContent = "+" + expandCost;
        g.appendChild(poly); g.appendChild(lbl);
        g.onclick = function () {
          var terrain = tool.kind === "terrain" ? tool.id : "grass";
          var res = O.hexagon.expandTile(f.q, f.r, terrain, expandCost);
          if (!res.ok) O.notify({ title: "Not enough coins", body: "Expanding costs " + expandCost + " Coins.", emoji: "⬡" });
          else render();
        };
        svg.appendChild(g);
      });

      // Owned tiles + all 7 spots per tile
      var spotMode = tool.kind === "prop" || tool.kind === "erase";
      Object.keys(tiles).forEach(function (tk) {
        var p = tk.split(",");
        var tData = tiles[tk];
        var pt = hexToPixel(Number(p[0]), Number(p[1]), size);
        var tm = TERRAIN_COLORS[tData.terrain] || TERRAIN_COLORS.grass;
        var g = doc.createElementNS(NS, "g");
        g.setAttribute("data-hex-act", "tile");
        g.style.cursor = "pointer";

        var poly = doc.createElementNS(NS, "polygon");
        poly.setAttribute("points", hexPoints(pt.x, pt.y, size - 1.5));
        poly.setAttribute("fill", tm.fill);
        poly.setAttribute("stroke", tm.stroke);
        poly.setAttribute("stroke-width", "2");
        if (tool.kind === "terrain") {
          poly.onclick = function () {
            var res = O.hexagon.paintTerrain(tk, tool.id, tool.cost || 15);
            if (!res.ok) O.notify({ title: "Need Coins", body: res.error, emoji: "⬡" });
            else render();
          };
        }
        g.appendChild(poly);

        var spots = tData.spots || {};
        SPOT_KEYS.forEach(function (sk) {
          var off = SPOT_OFFSETS[sk];
          var sx = pt.x + off.dx, sy = pt.y + off.dy;
          var sp = spots[sk] || (sk === "center" ? spots.top || spots.bottom : null);

          if (spotMode) {
            var ring = doc.createElementNS(NS, "circle");
            ring.setAttribute("data-hex-act", "spot");
            ring.setAttribute("cx", sx); ring.setAttribute("cy", sy);
            ring.setAttribute("r", sk === "center" ? "9" : "7");
            ring.setAttribute("fill", sp ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.4)");
            ring.setAttribute("stroke", tool.kind === "erase" && sp ? "#ef4444" : "rgba(0,0,0,0.28)");
            ring.setAttribute("stroke-width", "1");
            ring.onclick = function (ev) {
              ev.stopPropagation();
              if (tool.kind === "erase") {
                O.hexagon.placeSpot(tk, sk, "erase", "");
                render();
                return;
              }
              var extra = tool.category === "building" ? { wall: buildingParts.wall, roof: buildingParts.roof } : null;
              var resP = O.hexagon.placeSpot(tk, sk, tool.category, tool.id, tool.cost, extra);
              if (!resP.ok) O.notify({ title: "Not enough coins", body: resP.error, emoji: "⬡" });
              else render();
            };
            g.appendChild(ring);
          }

          if (sp) {
            var mas = MASCOT_MAP[sp.item];
            if (mas && mas.sprite) {
              var img = doc.createElementNS(NS, "image");
              img.setAttribute("href", O.assetUrl(mas.sprite));
              img.setAttribute("x", sx - 10); img.setAttribute("y", sy - 11);
              img.setAttribute("width", "20"); img.setAttribute("height", "20");
              img.style.pointerEvents = "none";
              g.appendChild(img);
            } else if (sp.category === "building") {
              var wc = WALL_COLORS[sp.wall] || WALL_COLORS.wood_wall;
              var rc = ROOF_COLORS[sp.roof] || ROOF_COLORS.red_roof;
              var bgG = doc.createElementNS(NS, "g");
              bgG.style.pointerEvents = "none";
              var baseR = doc.createElementNS(NS, "rect");
              baseR.setAttribute("x", sx - 7); baseR.setAttribute("y", sy - 3);
              baseR.setAttribute("width", "14"); baseR.setAttribute("height", "9");
              baseR.setAttribute("rx", "1.5"); baseR.setAttribute("fill", wc); baseR.setAttribute("stroke", "#2b2018"); baseR.setAttribute("stroke-width", "0.8");
              var roofP = doc.createElementNS(NS, "polygon");
              roofP.setAttribute("points", (sx - 9) + "," + (sy - 2) + " " + sx + "," + (sy - 10) + " " + (sx + 9) + "," + (sy - 2));
              roofP.setAttribute("fill", rc); roofP.setAttribute("stroke", "#2b2018"); roofP.setAttribute("stroke-width", "0.8");
              bgG.appendChild(baseR); bgG.appendChild(roofP);
              g.appendChild(bgG);
            } else {
              var ic = doc.createElementNS(NS, "text");
              ic.setAttribute("x", sx); ic.setAttribute("y", sy + 4);
              ic.setAttribute("text-anchor", "middle"); ic.setAttribute("font-size", "13");
              ic.style.pointerEvents = "none";
              ic.textContent = ICON_EMOJIS[sp.item] || "🌳";
              g.appendChild(ic);
            }
          }
        });
        svg.appendChild(g);
      });

      stage.appendChild(svg);
      m.body.appendChild(stage);
    }

    O.loadJson("oni/assets/games_catalog.json").then(function (data) {
      cat = data; render();
    }, function () { render(); });
  };
})(window);
