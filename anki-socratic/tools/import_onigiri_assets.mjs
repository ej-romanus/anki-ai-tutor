#!/usr/bin/env node
// One-time / repeatable asset importer from local Onigiri (1011095603) + Onigiri Kitchen (427107295)
// into anki-socratic/claude-app/oni/assets/ so builds work on any machine without Anki installed.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_APP = path.resolve(HERE, "..", "claude-app");
const ASSETS_OUT = path.join(REPO_APP, "oni", "assets");

const ADDONS = process.env.ANKI_ADDONS_DIR || path.join(os.homedir(), "Library/Application Support/Anki2/addons21");
const ONIGIRI = path.join(ADDONS, "1011095603");
const KITCHEN = path.join(ADDONS, "427107295");
const SYS = path.join(ONIGIRI, "system_files");

if (!fs.existsSync(ONIGIRI)) {
  console.error("Onigiri add-on not found at:", ONIGIRI);
  process.exit(1);
}

fs.rmSync(ASSETS_OUT, { recursive: true, force: true });
fs.mkdirSync(ASSETS_OUT, { recursive: true });

function copySvgDir(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return 0;
  fs.mkdirSync(dstDir, { recursive: true });
  let n = 0;
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(".svg")) continue;
    fs.copyFileSync(path.join(srcDir, e.name), path.join(dstDir, e.name));
    n++;
  }
  return n;
}

// 1. System icons (merge order matches Onigiri settings_web/render.py: available_for_users overrides unavailable_for_users)
const iconsDir = path.join(ASSETS_OUT, "icons");
let iconCount = 0;
iconCount += copySvgDir(path.join(SYS, "system_icons"), iconsDir);
iconCount += copySvgDir(path.join(SYS, "system_icons", "unavailable_for_users"), iconsDir);
iconCount += copySvgDir(path.join(SYS, "system_icons", "available_for_users"), iconsDir);
// Track which icons are pickable for user deck/icon pickers (available_for_users list)
const pickableIcons = fs
  .readdirSync(path.join(SYS, "system_icons", "available_for_users"))
  .filter((n) => n.endsWith(".svg"))
  .sort();
if (fs.existsSync(path.join(SYS, "onigiri_mini_logo.svg"))) {
  fs.copyFileSync(path.join(SYS, "onigiri_mini_logo.svg"), path.join(iconsDir, "onigiri_mini_logo.svg"));
}
console.log("Imported system icons:", fs.readdirSync(iconsDir).length, "(pickable:", pickableIcons.length + ")");

// 2. Emojis
const emojisDir = path.join(ASSETS_OUT, "emojis");
copySvgDir(path.join(SYS, "emojis"), emojisDir);
console.log("Imported emojis:", fs.readdirSync(emojisDir).length);

// 3. Peace logos (Bento third-party game badges)
const logosDir = path.join(ASSETS_OUT, "peace_logos");
fs.mkdirSync(logosDir, { recursive: true });
for (const name of ["Focumon.png", "lofi_town.png", "Senchado.png"]) {
  const src = path.join(SYS, "peace_logos", name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(logosDir, name));
}

// 4. Pokesprite item icons (compact 32-48px PNGs used by Onigimon shop/inventory)
const pokeDir = path.join(ASSETS_OUT, "pokesprite", "items");
fs.mkdirSync(pokeDir, { recursive: true });
const srcPokeDir = path.join(SYS, "pokesprite", "items");
if (fs.existsSync(srcPokeDir)) {
  for (const e of fs.readdirSync(srcPokeDir, { withFileTypes: true })) {
    if (e.isFile() && /\.(png|webp)$/i.test(e.name)) {
      fs.copyFileSync(path.join(srcPokeDir, e.name), path.join(pokeDir, e.name));
    }
  }
}
console.log("Imported pokesprite items:", fs.readdirSync(pokeDir).length);

// 5. Profile defaults (resized with sips so they are crisp yet tiny)
const profDir = path.join(ASSETS_OUT, "profile_default");
fs.mkdirSync(profDir, { recursive: true });
function sipsConvert(src, dst, { fmt, quality, maxDim }) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const args = ["-s", "format", fmt];
  if (quality != null && fmt === "jpeg") args.push("-s", "formatOptions", String(quality));
  if (maxDim) args.push("-Z", String(maxDim));
  args.push(src, "--out", dst);
  execFileSync("sips", args, { stdio: "ignore" });
}
if (fs.existsSync(path.join(SYS, "profile_default", "onigiri-bg.png"))) {
  sipsConvert(path.join(SYS, "profile_default", "onigiri-bg.png"), path.join(profDir, "onigiri-bg.jpg"), {
    fmt: "jpeg",
    quality: 74,
    maxDim: 480,
  });
}
if (fs.existsSync(path.join(SYS, "profile_default", "onigiri-san.png"))) {
  sipsConvert(path.join(SYS, "profile_default", "onigiri-san.png"), path.join(profDir, "onigiri-san.png"), {
    fmt: "png",
    maxDim: 220,
  });
}

// 6. Gamification images (keep crisp SVGs & small transparent webps; compress large nook_folder & scenarios via sips)
const gamesSrc = path.join(SYS, "gamification_images");
const gamesOut = path.join(ASSETS_OUT, "games");
fs.mkdirSync(gamesOut, { recursive: true });

function walkFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".DS_Store") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

const imageMap = {}; // original relative system_files/gamification_images/... -> oni/assets/games/...
let gameCount = 0;
for (const full of walkFiles(gamesSrc)) {
  const rel = path.relative(gamesSrc, full).split(path.sep).join("/");
  if (/\.psd$/i.test(rel)) continue; // skip Photoshop source files
  if (rel.startsWith("nook_folder/") || rel.startsWith("onigimon/scenarios/")) {
    const dstRel = rel.replace(/\.(webp|png|jpg|jpeg)$/i, ".jpg");
    const dst = path.join(gamesOut, dstRel);
    sipsConvert(full, dst, { fmt: "jpeg", quality: rel.startsWith("nook_folder/") ? 62 : 65, maxDim: rel.startsWith("nook_folder/") ? 260 : 380 });
    imageMap[rel] = "oni/assets/games/" + dstRel;
  } else {
    const dst = path.join(gamesOut, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    // Shrink huge nook.webp / onigiri_trophy.webp / pokemon_pikachu.webp slightly only if >120 KB? Keep top-level .webp or shrink raster width to 360px PNG/JPEG?
    // Top-level .webp keep transparency; copy directly if <= 140 KB, or resize nook.webp cleanly if needed.
    fs.copyFileSync(full, dst);
    imageMap[rel] = "oni/assets/games/" + rel;
  }
  gameCount++;
}
fs.writeFileSync(path.join(ASSETS_OUT, "manifest.json"), JSON.stringify({ pickableIcons, imageMap }, null, 2));
console.log("Imported gamification images:", gameCount);

// 7. Export 8-language translations from core/translations.py
const trOut = path.join(ASSETS_OUT, "translations.json");
const pyScript = `
import ast, json, pathlib
src = pathlib.Path(${JSON.stringify(path.join(ONIGIRI, "core", "translations.py"))}).read_text(encoding="utf-8")
tree = ast.parse(src)
data = {}
for node in tree.body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        if node.targets[0].id in ("LANGUAGES", "TRANSLATIONS"):
            data[node.targets[0].id] = ast.literal_eval(node.value)
out = {
    "languages": [[name, code] for name, code in data["LANGUAGES"].items()],
    "translations": data["TRANSLATIONS"],
}
pathlib.Path(${JSON.stringify(trOut)}).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print("Exported translations:", len(out["languages"]), "languages,", len(out["translations"].get("en", {})), "base keys")
`;
const pyRes = execFileSync("python3", ["-c", pyScript], { encoding: "utf8" }).trim();
console.log(pyRes);

// 8. Export exact 1:1 game catalogs from Onigiri Python sources via AST (safe, no aqt needed)
const catalogOut = path.join(ASSETS_OUT, "games_catalog.json");
const catScript = `
import ast, json, pathlib

root = pathlib.Path(${JSON.stringify(ONIGIRI)})
image_map = ${JSON.stringify(imageMap)}

def extract_dicts(rel, names):
    src = (root / rel).read_text(encoding="utf-8")
    tree = ast.parse(src)
    env = {}
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name):
                    try:
                        val = ast.literal_eval(node.value)
                        env[t.id] = val
                    except Exception:
                        if t.id == "BERRY_KEYS" and "BERRY_ITEMS" in env:
                            env[t.id] = tuple(env["BERRY_ITEMS"].keys())
                        elif t.id == "FOOD_ITEM_KEYS" and "BERRY_KEYS" in env:
                            env[t.id] = tuple(env["BERRY_KEYS"]) + ("poke_candies", "exp_candy", "curry_ingredients", "mint_attack_food")
    return {k: env[k] for k in names if k in env}

def remap_images(obj):
    if isinstance(obj, dict):
        return {k: remap_images(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [remap_images(v) for v in obj]
    if isinstance(obj, str):
        prefix = "system_files/gamification_images/"
        if obj.startswith(prefix):
            sub = obj[len(prefix):]
            return image_map.get(sub, obj)
        if obj in image_map:
            return image_map[obj]
        for folder in ("restaurants/", "evolutions/", "shops/", "devs/", "sushi/", "Land/", "Buildings/", "Decorations/"):
            if ("nook_folder/" + obj) in image_map:
                return image_map["nook_folder/" + obj]
        if obj.startswith("system_files/pokesprite/items/"):
            return "oni/assets/pokesprite/items/" + obj.rsplit("/", 1)[-1]
        if obj.startswith("system_files/system_icons/"):
            return "oni/assets/icons/" + obj.rsplit("/", 1)[-1]
    return obj

nook = extract_dicts("gamification/nook_level.py", [
    "XP_PER_REVIEW", "XP_PER_ACHIEVEMENT", "XP_PER_CUSTOM_GOAL",
    "RESTAURANTS", "EVOLUTIONS", "SHOPS", "DEVS"
])
onigimon = extract_dicts("gamification/onigimon.py", [
    "ONIGIMON_DIFFICULTY_SETTINGS", "ONIGIMON_TONES", "DEFAULT_ONIGIMON_TONE",
    "ITEMS", "BERRY_ITEMS", "ONIGIMON_EXTRA_ITEMS", "BERRY_KEYS", "FOOD_ITEM_KEYS",
    "MEDICINE_ITEM_KEYS", "HYGIENE_ITEM_KEYS", "TRAINING_ITEM_KEYS", "HAPPINESS_ITEM_KEYS", "ITEM_COLORS"
])
hexland = extract_dicts("gamification/hexagon_land.py", [
    "KEYS_OF_THE_ISLAND_COST", "HEXLAND_EXPAND_COST_BASE", "HEXLAND_EXPAND_COST_STEP",
    "HEXLAND_EXPAND_COST_CAP", "HEXLAND_LEVEL_TITLES", "TERRAIN_ITEMS", "DECOR_ITEMS",
    "BUILDING_ITEMS", "BUILDING_PART_ITEMS", "BUILDING_PART_OVERRIDES", "INHABITANT_ITEMS",
    "SPOT_KEYS", "SPOT_DELTAS", "SPOT_POINTS"
])

catalog = remap_images({
    "nook": nook,
    "onigimon": onigimon,
    "hexagon": hexland,
})
pathlib.Path(${JSON.stringify(catalogOut)}).write_text(
    json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
)
print("Exported games_catalog.json:", round(pathlib.Path(${JSON.stringify(catalogOut)}).stat().st_size / 1024, 1), "KB")
`;
const catRes = execFileSync("python3", ["-c", catScript], { encoding: "utf8" }).trim();
console.log(catRes);

// 9. Export 1:1 Onigiri Kitchen (427107295) web engine + state/pet catalogs
let esbuildMod = null;
try {
  esbuildMod = await import(path.resolve(HERE, "..", "companion", "build", "node_modules", "esbuild", "lib", "main.js"));
} catch {}

if (fs.existsSync(KITCHEN)) {
  const kOut = path.join(ASSETS_OUT, "kitchen");
  fs.mkdirSync(kOut, { recursive: true });
  for (const fname of ["kitchen.html", "kitchen.css", "kitchen.js", "sound.js", "celebrate.js", "stats.html", "stats.css", "stats.js"]) {
    const srcPath = path.join(KITCHEN, "web", fname);
    if (!fs.existsSync(srcPath)) continue;
    let body = fs.readFileSync(srcPath, "utf8");
    if (esbuildMod && fname.endsWith(".js")) {
      body = esbuildMod.transformSync(body, { loader: "js", minify: true, target: "es2020" }).code;
    } else if (esbuildMod && fname.endsWith(".css")) {
      body = esbuildMod.transformSync(body, { loader: "css", minify: true }).code;
    }
    fs.writeFileSync(path.join(kOut, fname), body);
  }
  const kScript = `
import ast, json, pathlib
kroot = pathlib.Path(${JSON.stringify(KITCHEN)})
def eval_mod(rel, names):
    tree = ast.parse((kroot / rel).read_text(encoding="utf-8"))
    env = {}
    for node in tree.body:
        targets = []
        val_node = None
        if isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            val_node = node.value
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value is not None:
            targets = [node.target.id]
            val_node = node.value
        for name in targets:
            if name in ("CATALOG", "CATALOG_BY_ID") and isinstance(val_node, ast.BinOp):
                continue
            try:
                env[name] = ast.literal_eval(val_node)
            except Exception:
                pass
    return {k: env[k] for k in names if k in env}

st_d = eval_mod("state.py", ["CATALOG", "PETS", "ANIMALS", "REWARDS", "PUFFLE_COLORS", "BIRD_COLORS", "PUFFLE_COLOR_PRICE", "DARUMA_SESSIONS", "DARUMA_BONUS"])
pt_d = eval_mod("pet.py", ["STAGE_DAYS", "SPECIES", "GIFTS", "RARE_GIFTS", "MILESTONES", "PETS_PER_DAY", "FORTUNES", "COLLAR_COLORS", "SET_BONUS_MON"])
catalog = list(st_d.get("CATALOG", [])) + list(st_d.get("PETS", [])) + list(st_d.get("ANIMALS", [])) + list(st_d.get("REWARDS", []))
st_d["CATALOG"] = catalog
sp_pay = {}
stage_days = pt_d.get("STAGE_DAYS", [0, 3, 10, 25])
for sid, sp in (pt_d.get("SPECIES", {})).items():
    entry = {k: v for k, v in sp.items() if k not in ("stages", "traits")}
    entry["stages"] = [{"days": d, "jp": jp, "name": nm} for d, (jp, nm) in zip(stage_days, sp.get("stages", []))]
    entry["traits"] = {tk: {"jp": tjp, "name": tn, "desc": td} for tk, (tjp, tn, td) in sp.get("traits", {}).items()}
    sp_pay[sid] = entry
pt_d["petSpecies"] = sp_pay
cat_path = pathlib.Path(${JSON.stringify(catalogOut)})
existing = json.loads(cat_path.read_text(encoding="utf-8"))
existing["kitchen"] = {"state": st_d, "pet": pt_d}
cat_path.write_text(json.dumps(existing, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print("Merged 427107295 kitchen catalog:", len(catalog), "items,", len(sp_pay), "pet species")
`;
  console.log(execFileSync("python3", ["-c", kScript], { encoding: "utf8" }).trim());
} else {
  console.warn("Onigiri Kitchen add-on not found at:", KITCHEN);
}

// 10. Copy Particles.js into oni/particles.js
const particlesSrc = path.join(ONIGIRI, "web", "Particles.js");
if (fs.existsSync(particlesSrc)) {
  let pJs = fs.readFileSync(particlesSrc, "utf8");
  pJs = pJs.replace("'.heatmap-day-cell:not(.empty)'", "'.heatmap-day-cell:not(.empty), .rf-hm-cell:not(.rf-hm-empty)'");
  pJs = pJs.replace("cell.querySelector('.day-shape')", "(cell.querySelector('.day-shape') || cell)");
  pJs = pJs.replace("window.OnigiriParticles = { Particles };", "window.Particles = Particles;\n    window.OnigiriParticles = { Particles };");
  fs.writeFileSync(path.join(REPO_APP, "oni", "particles.js"), pJs);
  console.log("Imported oni/particles.js");
}

// 11. Export all 30 Official Onigiri Color Palettes from rendering/themes.py
const themesOut = path.join(ASSETS_OUT, "themes.json");
const themesPy = `
import importlib.util, json, pathlib
root = pathlib.Path(${JSON.stringify(ONIGIRI)})
spec = importlib.util.spec_from_file_location("oni_themes", root / "rendering" / "themes.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
out = [{"name": name, "light": data.get("light", {}), "dark": data.get("dark", {})} for name, data in sorted(mod.THEMES.items(), key=lambda kv: kv[0].lower())]
pathlib.Path(${JSON.stringify(themesOut)}).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print("Exported official themes:", len(out))
`;
console.log(execFileSync("python3", ["-c", themesPy], { encoding: "utf8" }).trim());

// 12. Copy EyeTracker.js & MagneticSelect.js into oni/
for (const [srcName, dstName] of [["EyeTracker.js", "eye_tracker.js"], ["MagneticSelect.js", "magnetic_select.js"]]) {
  const srcP = path.join(ONIGIRI, "web", srcName);
  if (fs.existsSync(srcP)) {
    fs.writeFileSync(path.join(REPO_APP, "oni", dstName), fs.readFileSync(srcP, "utf8"));
    console.log("Imported oni/" + dstName);
  }
}

// 13. Export compact Gen 1–9 Ankimon Pokédex (1,025 species) & Moves from 1908235722/data_files/
const ANKIMON = "/Users/ej/Library/Application Support/Anki2/addons21/1908235722";
const ankiOut = path.join(ASSETS_OUT, "ankimon");
fs.mkdirSync(ankiOut, { recursive: true });
if (fs.existsSync(path.join(ANKIMON, "data_files", "pokedex.json"))) {
  const rawPd = JSON.parse(fs.readFileSync(path.join(ANKIMON, "data_files", "pokedex.json"), "utf8"));
  const byName = {};
  const byId = new Map();
  for (const v of Object.values(rawPd)) {
    const pid = Number(v.actual_id || v.species_id || v.num || 0);
    if (!pid || pid > 1025) continue;
    byName[String(v.name || "").toLowerCase()] = pid;
    if (!byId.has(pid) && !v.forme && !v.baseSpecies) {
      byId.set(pid, v);
    } else if (!byId.has(pid)) {
      byId.set(pid, v);
    }
  }
  const compactDex = [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([pid, v]) => {
    const bs = v.baseStats || {};
    const ab = (v.abilities && (v.abilities["0"] || Object.values(v.abilities)[0])) || "Run Away";
    let evoTo = 0, evoLv = 0, evoItem = "";
    if (Array.isArray(v.evos) && v.evos.length) {
      const targetName = String(v.evos[0] || "").toLowerCase();
      evoTo = byName[targetName] || 0;
      const tObj = Object.values(rawPd).find((x) => String(x.name || "").toLowerCase() === targetName);
      if (tObj) {
        evoLv = Number(tObj.evoLevel || 0);
        evoItem = String(tObj.evoItem || "");
      }
    }
    return [
      pid,
      String(v.name || ("#" + pid)),
      Array.isArray(v.types) ? v.types.slice(0, 2) : ["Normal"],
      [bs.hp || 50, bs.atk || 50, bs.def || 50, bs.spa || 50, bs.spd || 50, bs.spe || 50],
      String(ab),
      evoTo,
      evoLv,
      evoItem
    ];
  });
  fs.writeFileSync(path.join(ankiOut, "pokedex_full.json"), JSON.stringify(compactDex));
  console.log("Exported Ankimon Gen 1-9 pokedex_full.json:", compactDex.length, "species,", (fs.statSync(path.join(ankiOut, "pokedex_full.json")).size / 1024).toFixed(0), "KB");
}

if (fs.existsSync(path.join(ANKIMON, "data_files", "moves.json"))) {
  const rawMv = JSON.parse(fs.readFileSync(path.join(ANKIMON, "data_files", "moves.json"), "utf8"));
  const compactMoves = [];
  for (const v of Object.values(rawMv)) {
    if (!v || !v.name || v.isZ || v.isMax) continue;
    const pwr = Number(v.basePower || 0);
    const st = String(v.status || (v.secondary && v.secondary.status) || "");
    if (pwr <= 0 && !/^(brn|par|psn|tox|slp)$/.test(st)) continue;
    compactMoves.push([
      String(v.name),
      String(v.type || "Normal"),
      v.category === "Special" ? "S" : v.category === "Status" ? "T" : "P",
      pwr,
      v.accuracy === true ? 100 : Number(v.accuracy || 90),
      Number(v.pp || 15),
      st
    ]);
  }
  fs.writeFileSync(path.join(ankiOut, "moves_full.json"), JSON.stringify(compactMoves));
  console.log("Exported Ankimon moves_full.json:", compactMoves.length, "moves,", (fs.statSync(path.join(ankiOut, "moves_full.json")).size / 1024).toFixed(0), "KB");
}

const totalSize = walkFiles(ASSETS_OUT).reduce((s, f) => s + fs.statSync(f).size, 0);
console.log("Total oni/assets size:", (totalSize / 1024).toFixed(0), "KB");
