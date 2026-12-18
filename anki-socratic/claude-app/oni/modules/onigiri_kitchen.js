/* Onigiri Kitchen Pixel Restaurant Engine (1:1 port of add-on 427107295)
   Renders the real 320x180 pixel-art canvas (kitchen.html/css/js + sound.js + celebrate.js)
   and stats window (stats.html/css/js) inside sandbox-safe srcdoc iframes communicating via postMessage. */
(function (G) {
  "use strict";
  G.OSROnigiriUI = G.OSROnigiriUI || {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function safeJson(v) {
    return JSON.stringify(v).replace(/<\/script/gi, "<\\/script").replace(/\u2028|\u2029/g, "");
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number(v) || 0));
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function createEngine(cat) {
    var O = G.OSROnigiri;
    var kCat = (cat && cat.kitchen) || {};
    var kStateCat = kCat.state || {};
    var kPetCat = kCat.pet || {};

    var CATALOG = kStateCat.CATALOG || [];
    var CATALOG_BY_ID = {};
    CATALOG.forEach(function (it) { CATALOG_BY_ID[it.id] = it; });

    var PUFFLE_COLORS = kStateCat.PUFFLE_COLORS || [];
    var BIRD_COLORS = kStateCat.BIRD_COLORS || [];
    var PUFFLE_COLOR_PRICE = Number(kStateCat.PUFFLE_COLOR_PRICE || 250);
    var PET_SPECIES = kPetCat.petSpecies || {
      cat: { jp: "猫", name: "Cat", defaultName: "Tama", they: "she", them: "her", their: "her", food: "fish", foods: "fish", foodJp: "魚", toy: "Feather toy", idle: "Purring", tricks: ["Paw wave", "Beckon", "Roll over"], stages: [{ days: 0, jp: "子猫", name: "Kitten" }, { days: 3, jp: "若猫", name: "Young cat" }, { days: 10, jp: "看板猫", name: "Shop cat" }, { days: 25, jp: "招き猫", name: "Maneki master" }], traits: { classic: { jp: "三毛", name: "Classic calico", desc: "A steady routine." } } }
    };
    var GIFTS = kPetCat.GIFTS || [];
    var RARE_GIFTS = kPetCat.RARE_GIFTS || [];
    var STAGE_DAYS = kPetCat.STAGE_DAYS || [0, 3, 10, 25];
    var MILESTONES = kPetCat.MILESTONES || { collar: ["pets", 50], bandana: ["pets", 200], bell: ["pets", 500], fancy_bed: ["fish", 25], kotatsu: ["fish", 100] };
    var FORTUNES = kPetCat.FORTUNES || [["大吉", "Great blessing. Your cards will stick today."]];
    var PETS_PER_DAY = Number(kPetCat.PETS_PER_DAY || 20);
    var SET_BONUS_MON = Number(kPetCat.SET_BONUS_MON || 500);

    var COLOR_KINDS = {
      puffle: { list: PUFFLE_COLORS, ownedKey: "puffle_colors", curKey: "puffle_color", petId: "puffle", def: "blue", noun: "puffle" },
      bird:   { list: BIRD_COLORS, ownedKey: "bird_colors", curKey: "bird_color", petId: "buncho", def: "grey", noun: "Java sparrow" }
    };

    var pomoState = { phase: "idle", running: false, endless: false, endsAt: 0, remaining: 0, done: 0, cards: 0, _startedAt: 0 };

    function kd() { return O.kitchen.getData(); }

    function shown(id) {
      var d = kd();
      return d.owned.indexOf(id) >= 0 && d.hidden.indexOf(id) < 0;
    }

    function hasKind(kind) {
      var d = kd();
      var ck = COLOR_KINDS[kind];
      return (d.pet && (d.pet.species || "cat") === kind) || (ck && d.owned.indexOf(ck.petId) >= 0);
    }

    function petFloors() {
      return {
        love: shown("kuro") ? 40 : 25,
        energy: shown("puffle") ? 40 : 20,
        tummy: shown("buncho") ? 40 : 15
      };
    }

    function ensureExtraPet(species) {
      var d = kd();
      var sp = species || (d.pet && d.pet.species) || "cat";
      if (!d.pet.species && sp === "cat") return d.pet;
      if (d.pet.species === sp || !species) return d.pet;
      d.pets_extra = d.pets_extra || {};
      if (!d.pets_extra[sp]) {
        d.pets_extra[sp] = {
          species: sp,
          name: (d.pet_names && d.pet_names[sp]) || (PET_SPECIES[sp] && PET_SPECIES[sp].defaultName) || "Pet",
          tummy: 65, love: 65, energy: 65,
          updated: Math.floor(Date.now() / 1000),
          study_days: d.pet.study_days || 0,
          total_reviews: d.pet.total_reviews || 0,
          night_reviews: d.pet.night_reviews || 0,
          leeches: d.pet.leeches || 0,
          fish: 3,
          gifts: {},
          last_gift: 0,
          last_brush: 0,
          times_petted: 0,
          pet_points: 0,
          fish_fed: 0,
          set_bonus: false,
          style: { collar: "red", bandana: false, bell: false, bed: "zabuton" }
        };
      }
      return d.pets_extra[sp];
    }

    function petSnapshot(pRaw, speciesOverride) {
      var p = pRaw || kd().pet;
      var spId = speciesOverride || p.species || "cat";
      var sp = PET_SPECIES[spId] || PET_SPECIES.cat;
      var floors = petFloors();
      var nowSec = Math.floor(Date.now() / 1000);
      var hrs = Math.max(0, (nowSec - Number(p.updated || nowSec)) / 3600);
      if (hrs > 0) {
        p.tummy = Math.max(floors.tummy, (p.tummy != null ? p.tummy : 60) - 3.0 * hrs);
        p.love = Math.max(floors.love, (p.love != null ? p.love : 60) - 2.5 * hrs);
        p.energy = Math.max(floors.energy, (p.energy != null ? p.energy : 60) - 4.0 * hrs);
        p.updated = nowSec;
      }
      p.tummy = clamp(Math.max(floors.tummy, p.tummy != null ? p.tummy : 60), 0, 100);
      p.love = clamp(Math.max(floors.love, p.love != null ? p.love : 60), 0, 100);
      p.energy = clamp(Math.max(floors.energy, p.energy != null ? p.energy : 60), 0, 100);

      var days = Number(p.study_days || 0);
      var st = 0;
      STAGE_DAYS.forEach(function (need, idx) { if (days >= need) st = idx; });
      var stages = (sp && sp.stages) || PET_SPECIES.cat.stages;
      var curStage = stages[st] || stages[0];
      var nxt = stages[st + 1] ? stages[st + 1].days : null;
      var trait = "classic";
      var total = Number(p.total_reviews || 0);
      if (st > 0) {
        if (total >= 150 && (p.night_reviews || 0) / Math.max(1, total) >= 0.35) trait = "night";
        else if ((p.leeches || 0) >= 8) trait = "scrappy";
        else if (total / Math.max(1, days) >= 150) trait = "chubby";
      }
      var trObj = (sp.traits && (sp.traits[trait] || sp.traits.classic)) || { jp: "三毛", name: "Classic", desc: "A steady routine." };
      var petsToday = (p.pets_today && p.pets_today.date === todayIso()) ? (p.pets_today.count || 0) : 0;
      var unlocks = {};
      Object.keys(MILESTONES).forEach(function (k) {
        var rule = MILESTONES[k];
        var have = rule[0] === "fish" ? (p.fish_fed || 0) : (p.pet_points || 0);
        unlocks[k] = have >= rule[1];
      });
      return {
        species: p.species || null,
        name: p.name || sp.defaultName || "Tama",
        tummy: Math.round(p.tummy * 10) / 10,
        love: Math.round(p.love * 10) / 10,
        energy: Math.round(p.energy * 10) / 10,
        stage: st,
        stageJp: curStage.jp,
        stageName: curStage.name,
        studyDays: days,
        nextStageDays: nxt,
        trait: trait,
        traitInfo: trObj,
        fish: p.fish != null ? p.fish : 3,
        gifts: Object.assign({}, p.gifts || {}),
        timesPetted: p.times_petted || 0,
        happy: p.tummy >= 70 && p.love >= 70 && p.energy >= 70,
        petPoints: p.pet_points || 0,
        petsToday: petsToday,
        fishFed: p.fish_fed || 0,
        unlocks: unlocks,
        style: Object.assign({ collar: "red", bandana: false, bell: false, bed: "zabuton" }, p.style || {}),
        setBonus: !!p.set_bonus
      };
    }

    function allPetsSnapshots() {
      var d = kd();
      var mainSp = (d.pet && d.pet.species) || "cat";
      var out = {};
      out[mainSp] = petSnapshot(d.pet, mainSp);
      ["cat", "puffle", "bird"].forEach(function (sp) {
        var pid = sp === "cat" ? "mike" : sp === "puffle" ? "puffle" : "buncho";
        if (sp !== mainSp && d.owned.indexOf(pid) >= 0) {
          out[sp] = petSnapshot(ensureExtraPet(sp), sp);
        }
      });
      return out;
    }

    function stateSnapshot() {
      var d = kd();
      return {
        mon: d.mon || 0,
        owned: d.owned.slice(),
        hidden: d.hidden.slice(),
        guestsWaiting: (d.guests || []).length,
        servedTotal: d.served_total || 0,
        onigiriMade: d.onigiri_made || 0,
        today: Object.assign({}, d.today || {}),
        firstSeen: d.first_seen || todayIso(),
        ownedOn: Object.assign({}, d.owned_on || {}),
        tutorialDone: !!d.tutorial_done,
        puffleColor: d.puffle_color || "",
        puffleColors: (d.puffle_colors || []).slice(),
        birdColor: d.bird_color || "",
        birdColors: (d.bird_colors || []).slice(),
        petNames: Object.assign({}, d.pet_names || {})
      };
    }

    function earn(amount, source) {
      var a = Math.max(0, Math.round(Number(amount) || 0));
      if (!a) return;
      var d = kd();
      d.mon = (d.mon || 0) + a;
      d.log = d.log || { mon_by: {}, days: {}, guests_by_kind: {}, focus: [], breaks: [] };
      d.log.mon_earned = (d.log.mon_earned || 0) + a;
      d.log.mon_by = d.log.mon_by || {};
      d.log.mon_by[source] = (d.log.mon_by[source] || 0) + a;
      var t = todayIso();
      d.log.days = d.log.days || {};
      d.log.days[t] = d.log.days[t] || {};
      d.log.days[t].mon = (d.log.days[t].mon || 0) + a;
    }

    function tipFor(guest, base, dishBonus) {
      var kind = (guest && guest.kind) || "regular";
      var amt = base != null ? Math.round(Number(base)) : (kind === "golden" ? 12 : kind === "leech" ? 6 : 3);
      if (kind === "golden" && shown("tanuki")) amt *= 2;
      if (kind === "leech" && shown("kitsune")) amt *= 2;
      if (shown("maneki")) amt += 1;
      if (shown("shiba")) amt += 1;
      var snaps = allPetsSnapshots();
      if (Object.keys(snaps).some(function (k) { return snaps[k].happy; })) amt += 1;
      if (dishBonus != null) amt += clamp(dishBonus, 0, 12);
      return amt;
    }

    function timerPayload() {
      var d = kd();
      var c = d.conf || {};
      var now = Date.now() / 1000;
      if (pomoState.running && !pomoState.endless && pomoState.endsAt > 0 && now >= pomoState.endsAt) {
        // Complete phase
        if (pomoState.phase === "focus") {
          d.today.focus_done = (d.today.focus_done || 0) + 1;
          pomoState.done = (pomoState.done || 0) + 1;
          d.log.focus = d.log.focus || [];
          d.log.focus.push([Math.round(now), (c.focus_minutes || 25) * 60, pomoState.cards || 0, "f"]);
          d.guests.push({ deck: null, kind: "golden", reviews: 0, ts: Math.round(now) });
          pomoState.phase = "break";
          var isLong = pomoState.done % Math.max(2, c.sessions_before_long || 4) === 0;
          var brMin = isLong ? (c.long_break_minutes || 15) : (c.short_break_minutes || 5);
          pomoState.remaining = brMin * 60;
          pomoState.endsAt = now + pomoState.remaining;
        } else {
          pomoState.phase = "idle";
          pomoState.running = false;
          pomoState.remaining = 0;
          pomoState.endsAt = 0;
        }
      }
      return {
        phase: pomoState.phase,
        running: pomoState.running,
        endless: !!(c.endless_focus),
        endsAt: pomoState.endsAt || 0,
        remaining: pomoState.running && !c.endless_focus ? Math.max(0, pomoState.endsAt - now) : (pomoState.remaining || 0),
        done: pomoState.done || 0,
        cards: pomoState.cards || 0,
        sessionsBeforeLong: Math.max(2, Number(c.sessions_before_long || 4)),
        longBreakMinutes: Number(c.long_break_minutes || 15),
        shortBreakMinutes: Number(c.short_break_minutes || 5),
        focusMinutes: Number(c.focus_minutes || 25),
        totalToday: d.today.focus_done || 0,
        darumaTarget: 4
      };
    }

    function restaurantProgress() {
      var st = (O.getConfig && O.getConfig().restaurant_level) || {};
      var lvl = Number(st.level || 0);
      var xp = Number(st.total_xp || 0);
      var need = Math.max(50, (lvl + 1) * 80);
      return {
        found: true,
        level: lvl,
        xpInto: xp,
        xpNext: need,
        levelFrom: "onigiri"
      };
    }

    function buildSpecials() {
      var st = (O.getConfig && O.getConfig().restaurant_level) || {};
      var book = (Array.isArray(st.specials_book) ? st.specials_book : []).filter(function (x) {
        return x && typeof x.name === "string" && x.name;
      });
      var ds = st.daily_special;
      var todayDish = (ds && ds.dish && typeof ds.dish.name === "string" && ds.dish.name) ? ds.dish : null;
      return { found: true, book: book, today: todayDish };
    }

    function buildStatsPayload() {
      var d = kd();
      var col = G.OSR && G.OSR.col;
      var colD = col && col.d;
      var revlog = (colD && Array.isArray(colD.revlog)) ? colD.revlog : [];
      var cards = (colD && Array.isArray(colD.cards)) ? colD.cards : [];
      var notes = (colD && Array.isArray(colD.notes)) ? colD.notes : [];
      var decks = (colD && Array.isArray(colD.decks)) ? colD.decks : [];
      var t = todayIso();
      var byDay = {};
      var totalRev = 0;

      revlog.forEach(function (r) {
        totalRev++;
        var dt = new Date(Number(r.id || 0));
        var k = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
        var entry = byDay[k] || (byDay[k] = { n: 0, ms: 0, fails: 0, revAns: 0, newCards: {}, btn: [0, 0, 0, 0], grid: new Array(168).fill(0), byType: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] });
        entry.n++;
        var ease = Math.max(1, Math.min(4, Number(r.ease || 3)));
        entry.btn[ease - 1]++;
        var ms = Math.min(180000, Math.max(0, Number(r.time) || 4000));
        entry.ms += ms;
        var rType = Math.max(0, Math.min(3, Number(r.type != null ? r.type : 1)));
        var btIdx = rType === 0 ? 0 : rType === 1 ? 1 : rType === 2 ? 2 : 3;
        entry.byType[btIdx][0]++;
        entry.byType[btIdx][1] += ms;
        if (ease === 1) entry.byType[btIdx][2]++;
        if (rType === 1) { entry.revAns++; if (ease === 1) entry.fails++; }
        if (rType === 0 && r.cid != null) entry.newCards[r.cid] = true;
        var wd = (dt.getDay() + 6) % 7;
        entry.grid[wd * 24 + dt.getHours()]++;
      });

      if ((d.today.reviews || 0) > 0 && !byDay[t]) {
        byDay[t] = {
          n: d.today.reviews,
          ms: d.today.reviews * 5000,
          fails: 0,
          revAns: d.today.reviews,
          newCards: {},
          btn: [0, 0, d.today.reviews, 0],
          grid: new Array(168).fill(0),
          byType: [[0, 0, 0], [d.today.reviews, d.today.reviews * 5000, 0], [0, 0, 0], [0, 0, 0]]
        };
      }

      var dayKeys = Object.keys(byDay).sort();
      var daily = dayKeys.map(function (k) { return [k, byDay[k].n, byDay[k].ms]; });

      function buildRange(daysBack) {
        var cutoff = "";
        if (daysBack > 0) {
          var cd = new Date(Date.now() - (daysBack - 1) * 86400000);
          cutoff = cd.getFullYear() + "-" + String(cd.getMonth() + 1).padStart(2, "0") + "-" + String(cd.getDate()).padStart(2, "0");
        }
        var out = { ms: 0, buttons: [0, 0, 0, 0], reviewAnswers: 0, fails: 0, newCards: 0, grid: new Array(168).fill(0), byType: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] };
        var newSet = {};
        dayKeys.forEach(function (dk) {
          if (cutoff && dk < cutoff) return;
          var e = byDay[dk];
          out.ms += e.ms;
          out.reviewAnswers += e.revAns;
          out.fails += e.fails;
          for (var i = 0; i < 4; i++) {
            out.buttons[i] += e.btn[i];
            out.byType[i][0] += e.byType[i][0];
            out.byType[i][1] += e.byType[i][1];
            out.byType[i][2] += e.byType[i][2];
          }
          for (var g = 0; g < 168; g++) out.grid[g] += e.grid[g];
          Object.keys(e.newCards).forEach(function (cid) { newSet[cid] = true; });
        });
        out.newCards = Object.keys(newSet).length;
        return out;
      }

      var cNew = 0, cLearn = 0, cYoung = 0, cMature = 0, cSusp = 0, ivlSum = 0, ivlCnt = 0;
      var dueNew = 0, dueLearn = 0, dueRev = 0;
      cards.forEach(function (c) {
        if (c.queue === -1) { cSusp++; return; }
        if (c.type === 0) { cNew++; dueNew++; }
        else if (c.type === 1 || c.type === 3) { cLearn++; dueLearn++; }
        else {
          if ((c.ivl || 0) >= 21) cMature++; else cYoung++;
          ivlSum += Number(c.ivl || 0);
          ivlCnt++;
          dueRev++;
        }
      });

      var tEntry = byDay[t] || { n: 0, ms: 0, fails: 0, revAns: 0, newCards: {}, byType: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] };
      var tCards = tEntry.n || 0;
      var tPace = tCards ? Math.round((tEntry.ms / 1000 / tCards) * 10) / 10 : 0;
      var rg30 = buildRange(30);
      var total30 = rg30.buttons.reduce(function (a, b) { return a + b; }, 0);
      var avgPace30 = total30 ? Math.max(2, Math.round((rg30.ms / 1000 / total30) * 10) / 10) : 6;
      var dueTot = dueNew + dueLearn + dueRev;

      var kDaysMap = (d.log && d.log.days && !Array.isArray(d.log.days)) ? d.log.days : {};
      var kDaysArr = Object.keys(kDaysMap).sort().map(function (k) {
        var v = kDaysMap[k] || {};
        return [k, Number(v.guests || 0), Number(v.mon || 0), Number(v.spent || 0)];
      });
      var restProg = restaurantProgress();
      var ownedIds = d.owned || [];
      var itemOwned = ownedIds.filter(function (id) { var it = CATALOG_BY_ID[id]; return it && it.kind !== "pet" && it.kind !== "reward" && it.kind !== "animal"; });
      var animalOwned = ownedIds.filter(function (id) { var it = CATALOG_BY_ID[id]; return it && it.kind === "animal"; });
      var rewardOwned = ownedIds.filter(function (id) { var it = CATALOG_BY_ID[id]; return it && it.kind === "reward"; });
      var topDecks = Object.keys(d.served_by_deck || {}).map(function (nm) { return [nm, d.served_by_deck[nm]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 8);
      var firstSeen = d.first_seen || t;
      var daysOpen = Math.max(1, Math.round((Date.now() - new Date(firstSeen + "T00:00:00").getTime()) / 86400000) + 1);
      var allPetsMap = allPetsSnapshots() || {};
      var allPets = Object.keys(allPetsMap).map(function (k) { return allPetsMap[k]; }).filter(Boolean);
      var mainPet = petSnapshot(d.pet, (d.pet && d.pet.species) || "cat");
      var specInfo = buildSpecials();

      var sessions = ((d.log && d.log.focus) || []).filter(function (f) { return Array.isArray(f) && f.length >= 4; }).map(function (f) {
        var ts = Number(f[0] || 0);
        var secs = Number(f[1] || 0);
        var mid = new Date(Math.max(0, ts - secs / 2) * 1000);
        var dk = mid.getFullYear() + "-" + String(mid.getMonth() + 1).padStart(2, "0") + "-" + String(mid.getDate()).padStart(2, "0");
        return [dk, mid.getHours(), (mid.getDay() + 6) % 7, secs, Number(f[2] || 0), String(f[3] || "f"), 0, 0, 0];
      });
      var breaks = ((d.log && d.log.breaks) || []).filter(function (b) { return Array.isArray(b) && b.length >= 4; }).map(function (b) {
        var dt = new Date(Number(b[0] || 0) * 1000);
        var dk = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
        return [dk, Number(b[1] || 0), Number(b[2] || 0), Number(b[3] || 0)];
      });

      return {
        today: t,
        pomo: {
          since: (d.log && d.log.since) || firstSeen,
          sessions: sessions,
          breaks: breaks,
          idlePauses: Number((d.log && d.log.idle) || 0),
          resets: Number((d.log && d.log.resets) || 0)
        },
        reviews: {
          total: totalRev,
          daily: daily,
          ranges: { "7": buildRange(7), "30": rg30, "365": buildRange(365), "all": buildRange(0) },
          records: { days: [] },
          collection: {
            cards: cards.length,
            notes: notes.length,
            decks: decks.length,
            new: cNew,
            learning: cLearn,
            young: cYoung,
            mature: cMature,
            suspended: cSusp,
            avgInterval: ivlCnt ? Math.round(ivlSum / ivlCnt) : null,
            avgEase: null
          }
        },
        kitchen: {
          since: (d.log && d.log.since) || firstSeen,
          days: kDaysArr,
          served: d.served_total || 0,
          servedTotal: d.served_total || 0,
          byKind: (d.log && d.log.guests_by_kind) || {},
          mon: d.mon || 0,
          monEarned: (d.log && d.log.mon_earned) || 0,
          earned: (d.log && d.log.mon_earned) || 0,
          monSpent: (d.log && d.log.mon_spent) || 0,
          spent: (d.log && d.log.mon_spent) || 0,
          monBy: (d.log && d.log.mon_by) || {},
          bySource: (d.log && d.log.mon_by) || {},
          topDecks: topDecks,
          servedByDeck: d.served_by_deck || {},
          onigiriMade: d.onigiri_made || 0,
          fishFed: (d.pet && d.pet.fish_fed) || d.fish_fed || 0,
          daysOpen: daysOpen,
          firstSeen: firstSeen,
          items: itemOwned.length,
          animals: animalOwned.length,
          animalTotal: CATALOG.filter(function (c) { return c.kind === "animal"; }).length,
          rewards: rewardOwned.length,
          catalog: CATALOG.filter(function (c) { return c.kind !== "pet" && c.kind !== "reward" && c.kind !== "animal"; }).length,
          level: restProg.level,
          levelFrom: restProg.levelFrom,
          specials: (specInfo.book || []).length,
          pet: {
            name: allPets.map(function (p) { return p.name; }).filter(Boolean).join(" & ") || mainPet.name || "Tama",
            count: Math.max(1, allPets.length),
            species: mainPet.species,
            stage: ((mainPet.stageJp || "") + " " + (mainPet.stageName || "")).trim(),
            studyDays: mainPet.studyDays || 0,
            petted: allPets.reduce(function (s, p) { return s + Number(p.timesPetted || 0); }, 0) || mainPet.timesPetted || 0,
            gifts: allPets.reduce(function (s, p) { return s + Object.keys(p.gifts || {}).filter(function (k) { return p.gifts[k]; }).length; }, 0),
            giftsTotal: (GIFTS.length + RARE_GIFTS.length) * Math.max(1, allPets.length)
          }
        },
        studyToday: {
          cards: tCards,
          newCards: Object.keys(tEntry.newCards || {}).length,
          seconds: Math.round((tEntry.ms || 0) / 1000),
          pace: tPace,
          estimateSeconds: Math.round(dueTot * avgPace30),
          retention: tEntry.revAns ? Math.round(((1 - tEntry.fails / tEntry.revAns) * 100) * 10) / 10 : null,
          due: { total: dueTot, new: dueNew, learn: dueLearn, review: dueRev },
          paces: { learning: avgPace30, review: avgPace30, relearning: avgPace30, answersPerNew: 2 },
          byType: tEntry.byType,
          reviews: d.today.reviews || 0,
          focusDone: d.today.focus_done || 0,
          guestsWaiting: (d.guests || []).length
        },
        themeMode: (G.document && G.document.documentElement.getAttribute("data-rf-theme") === "dark") ? "dark" : "anki",
        fsrs: true,
        version: "1.4.2-Socrates"
      };
    }

    function buildInitPayload(reason) {
      var d = kd();
      var col = G.OSR && G.OSR.col;
      var revTotal = (col && col.d && Array.isArray(col.d.revlog)) ? col.d.revlog.length : (d.today.reviews || 0);
      var takeout = Object.assign({}, d.takeout || { count: 0, mon: 0 });
      d.takeout = { count: 0, mon: 0 };
      O.save();
      return {
        reason: reason || "",
        pet: petSnapshot(d.pet, (d.pet && d.pet.species) || "cat"),
        pets: allPetsSnapshots(),
        petAway: 0,
        petStages: PET_SPECIES[(d.pet && d.pet.species) || "cat"].stages,
        petSpecies: PET_SPECIES,
        puffleColors: PUFFLE_COLORS,
        birdColors: BIRD_COLORS,
        puffleColorPrice: PUFFLE_COLOR_PRICE,
        petGifts: GIFTS,
        petRareGifts: RARE_GIFTS,
        petMilestones: { collar: { kind: "pets", need: 50 }, bandana: { kind: "pets", need: 200 }, bell: { kind: "pets", need: 500 }, fancy_bed: { kind: "fish", need: 25 }, kotatsu: { kind: "fish", need: 100 } },
        petsPerDay: PETS_PER_DAY,
        setBonusNow: false,
        onigiri: restaurantProgress(),
        specials: buildSpecials(),
        levelUp: null,
        whatsNew: null,
        newDishes: [],
        specialCheer: false,
        newRewards: [],
        goalParty: 0,
        state: stateSnapshot(),
        reviewsTotal: revTotal,
        takeout: takeout,
        catalog: CATALOG,
        conf: Object.assign({}, d.conf || {}),
        timer: timerPayload(),
        version: "1.4.2-Socrates"
      };
    }

    function handleCmd(cmd, arg, uiHooks) {
      var d = kd();
      var out = null;
      if (cmd === "claim") {
        if (d.guests && d.guests.length) {
          var guest = d.guests.shift();
          guest.claimed = Math.floor(Date.now() / 1000);
          d.serving.push(guest);
          out = guest;
        }
      } else if (cmd === "pay") {
        var info = {};
        try { info = JSON.parse(arg || "{}"); } catch (e) {}
        var kind = (info.kind === "golden" || info.kind === "leech") ? info.kind : "regular";
        var amt = info.base != null ? tipFor({ deck: info.deck, kind: kind }, info.base, info.dishBonus) : Math.max(0, Number(info.amount || 0));
        earn(amt, "tips");
        d.serving = (d.serving || []).filter(function (g, i, arr) {
          if (i === 0 && (g.kind || "regular") === kind) return false;
          return true;
        });
        d.log.guests_by_kind = d.log.guests_by_kind || {};
        d.log.guests_by_kind[kind] = (d.log.guests_by_kind[kind] || 0) + 1;
        d.served_total = (d.served_total || 0) + 1;
        d.pet.fish = Math.min(20, (d.pet.fish || 0) + 1);
        if (shown("mike")) d.pet.fish = Math.min(20, d.pet.fish + 1);
        if (info.deck) { d.served_by_deck[info.deck] = (d.served_by_deck[info.deck] || 0) + 1; }
        var snap = stateSnapshot();
        snap.tip = clamp(amt, 0, 100);
        out = snap;
      } else if (cmd === "buy") {
        var item = CATALOG_BY_ID[arg];
        var level = restaurantProgress().level;
        if (!item) out = { ok: false, msg: "That item doesn't exist." };
        else if (d.owned.indexOf(arg) >= 0) out = { ok: false, msg: "Already in your restaurant." };
        else if (item.puffle && !hasKind("puffle")) out = { ok: false, msg: "Adopt a puffle first!" };
        else if (level < (item.level || 0)) out = { ok: false, msg: "Reach restaurant level " + item.level + " to unlock." };
        else if ((d.mon || 0) < (item.price || 0)) out = { ok: false, msg: "Not enough mon yet. Keep serving guests!" };
        else {
          d.mon -= item.price;
          d.log.mon_spent = (d.log.mon_spent || 0) + item.price;
          d.owned.push(arg);
          d.owned_on[arg] = todayIso();
          out = { ok: true, msg: item.jp + " " + item.name + " added!", state: stateSnapshot(), pets: allPetsSnapshots() };
        }
      } else if (cmd === "toggle") {
        var hi = d.hidden.indexOf(arg);
        if (hi >= 0) d.hidden.splice(hi, 1);
        else if (d.owned.indexOf(arg) >= 0) d.hidden.push(arg);
        out = stateSnapshot();
      } else if (cmd === "pet") {
        var parts = String(arg || "").split("@");
        var pKind = parts[0], pSp = parts[1] || "";
        var p = pSp ? ensureExtraPet(pSp) : d.pet;
        var ok = true, msg = "";
        if (pKind === "pet") {
          p.love = clamp((p.love || 60) + 5, 0, 100);
          p.times_petted = (p.times_petted || 0) + 1;
          var td = todayIso();
          if (!p.pets_today || p.pets_today.date !== td) p.pets_today = { date: td, count: 0 };
          if (p.pets_today.count < PETS_PER_DAY) { p.pets_today.count++; p.pet_points = (p.pet_points || 0) + 1; }
        } else if (pKind === "brush") {
          p.love = clamp((p.love || 60) + 10, 0, 100);
          msg = "So fluffy!";
        } else if (pKind === "feed") {
          if ((p.fish || 0) <= 0) { ok = false; msg = "No treats left! Serve guests to earn more."; }
          else if ((p.tummy || 0) >= 95) { ok = false; msg = (p.name || "Pet") + " is full!"; }
          else { p.fish--; p.fish_fed = (p.fish_fed || 0) + 1; p.tummy = clamp((p.tummy || 60) + 18, 0, 100); p.love = clamp((p.love || 60) + 3, 0, 100); }
        } else if (pKind === "play") {
          if ((p.energy || 0) < 22) { ok = false; msg = "Too sleepy to play right now!"; }
          else { p.energy = clamp((p.energy || 60) - 8, 0, 100); p.love = clamp((p.love || 60) + 8, 0, 100); }
        } else if (pKind === "trick") {
          p.love = clamp((p.love || 60) + 4, 0, 100);
        }
        out = { ok: ok, msg: msg, pet: petSnapshot(d.pet), pets: allPetsSnapshots(), state: stateSnapshot() };
      } else if (cmd === "petgift") {
        var pObj = arg ? ensureExtraPet(arg) : d.pet;
        var gift = null;
        if ((pObj.love || 0) >= 55 && (pObj.tummy || 0) >= 45 && GIFTS.length) {
          var pool = (pObj.love >= 90 && Math.random() < 0.25 && RARE_GIFTS.length) ? RARE_GIFTS : GIFTS;
          gift = Object.assign({}, pool[Math.floor(Math.random() * pool.length)]);
          pObj.gifts = pObj.gifts || {};
          pObj.gifts[gift.id] = (pObj.gifts[gift.id] || 0) + 1;
          gift.species = pObj.species || arg || "cat";
          if (gift.id === "kosen") earn(5, "gifts");
          if (gift.id === "koban") earn(25, "gifts");
          if (gift.id === "omikuji") {
            var ft = FORTUNES[Math.floor(Math.random() * FORTUNES.length)];
            gift.fortune = { jp: ft[0], text: ft[1] };
          }
          var all12 = GIFTS.every(function (gf) { return !!pObj.gifts[gf.id]; });
          if (all12 && !pObj.set_bonus) {
            pObj.set_bonus = true;
            gift.setBonus = SET_BONUS_MON;
            earn(SET_BONUS_MON, "keepsakes");
            if (d.owned.indexOf("takaramono") < 0) d.owned.push("takaramono");
          }
        }
        out = { gift: gift, pet: petSnapshot(d.pet), pets: allPetsSnapshots(), state: stateSnapshot() };
      } else if (cmd === "petname") {
        var ni = {}; try { ni = JSON.parse(arg || "{}"); } catch (e) { ni = { name: arg }; }
        var nm = String(ni.name || "").trim().slice(0, 16);
        var tgt = ni.species ? ensureExtraPet(ni.species) : d.pet;
        if (nm) { tgt.name = nm; if (ni.species) { d.pet_names = d.pet_names || {}; d.pet_names[ni.species] = nm; } }
        out = { pet: petSnapshot(d.pet), pets: allPetsSnapshots() };
      } else if (cmd === "petstyle") {
        var si = {}; try { si = JSON.parse(arg || "{}"); } catch (e) {}
        var tgtS = si.species ? ensureExtraPet(si.species) : d.pet;
        tgtS.style = Object.assign({ collar: "red", bandana: false, bell: false, bed: "zabuton" }, tgtS.style || {});
        if (si.key) tgtS.style[si.key] = si.value;
        out = { pet: petSnapshot(d.pet), pets: allPetsSnapshots() };
      } else if (cmd === "choose") {
        var ch = {}; try { ch = JSON.parse(arg || "{}"); } catch (e) {}
        var spCh = PET_SPECIES[ch.species] ? ch.species : "cat";
        d.pet.species = spCh;
        d.pet.name = PET_SPECIES[spCh].defaultName || "Tama";
        var ckd = COLOR_KINDS[spCh];
        if (ckd) {
          var pickedCol = (ch.color && ckd.list.some(function (x) { return x.id === ch.color; })) ? ch.color : ckd.def;
          d[ckd.ownedKey] = [pickedCol];
          d[ckd.curKey] = pickedCol;
        }
        out = { ok: true, pet: petSnapshot(d.pet, spCh), pets: allPetsSnapshots(), stages: PET_SPECIES[spCh].stages, state: stateSnapshot() };
      } else if (cmd === "pufflecolor" || cmd === "petcolor") {
        var pi = cmd === "pufflecolor" ? { kind: "puffle", color: arg } : (function () { try { return JSON.parse(arg || "{}"); } catch (e) { return {}; } })();
        var ck = COLOR_KINDS[pi.kind];
        if (!ck) out = { ok: false, msg: "Unsupported pet kind." };
        else if (!hasKind(pi.kind)) out = { ok: false, msg: "Adopt a " + ck.noun + " first!" };
        else {
          var ownedList = d[ck.ownedKey] = d[ck.ownedKey] || [];
          var colObj = ck.list.find(function (x) { return x.id === pi.color; });
          if (!colObj) out = { ok: false, msg: "Color not found." };
          else if (ownedList.indexOf(pi.color) >= 0) {
            d[ck.curKey] = pi.color;
            out = { ok: true, msg: colObj.jp + " " + colObj.name + "!", state: stateSnapshot() };
          } else if (!ownedList.length && colObj.starter) {
            ownedList.push(pi.color); d[ck.curKey] = pi.color;
            out = { ok: true, msg: colObj.jp + " " + colObj.name + "!", state: stateSnapshot() };
          } else if ((d.mon || 0) < PUFFLE_COLOR_PRICE) {
            out = { ok: false, msg: "Need " + PUFFLE_COLOR_PRICE + " mon." };
          } else {
            d.mon -= PUFFLE_COLOR_PRICE;
            ownedList.push(pi.color); d[ck.curKey] = pi.color;
            out = { ok: true, msg: colObj.jp + " " + colObj.name + " unlocked!", state: stateSnapshot() };
          }
        }
      } else if (cmd === "bump") {
        if (arg === "onigiri_made" || arg === "fish_fed") d[arg] = (d[arg] || 0) + 1;
      } else if (cmd === "timer") {
        var nowS = Date.now() / 1000;
        var fSec = Math.max(60, Number(d.conf.focus_minutes || 25) * 60);
        var bSec = Math.max(60, Number(d.conf.short_break_minutes || 5) * 60);
        if (arg === "start") {
          pomoState.phase = "focus"; pomoState.running = true; pomoState.remaining = fSec; pomoState.endsAt = nowS + fSec;
        } else if (arg === "pause") {
          if (pomoState.running) pomoState.remaining = Math.max(0, pomoState.endsAt - nowS);
          pomoState.running = false;
        } else if (arg === "resume") {
          pomoState.running = true; pomoState.endsAt = nowS + (pomoState.remaining || fSec);
        } else if (arg === "skip") {
          if (pomoState.phase === "focus") { pomoState.phase = "break"; pomoState.remaining = bSec; pomoState.endsAt = nowS + bSec; pomoState.running = true; }
          else { pomoState.phase = "focus"; pomoState.remaining = fSec; pomoState.endsAt = nowS + fSec; pomoState.running = true; }
        } else if (arg === "reset") {
          if (pomoState.phase !== "idle") d.log.resets = (d.log.resets || 0) + 1;
          pomoState.phase = "idle"; pomoState.running = false; pomoState.remaining = fSec; pomoState.endsAt = 0; pomoState.done = 0;
        } else if (arg === "extend") {
          pomoState.remaining = (pomoState.remaining || bSec) + 300;
          pomoState.endsAt = nowS + pomoState.remaining;
        } else if (arg === "break") {
          pomoState.phase = "break"; pomoState.running = true; pomoState.remaining = bSec; pomoState.endsAt = nowS + bSec;
        } else if (arg === "endless") {
          d.conf.endless_focus = !d.conf.endless_focus;
        }
        out = timerPayload();
      } else if (cmd === "conf") {
        try { Object.assign(d.conf, JSON.parse(arg || "{}")); } catch (e) {}
        out = Object.assign({}, d.conf);
      } else if (cmd === "serveall") {
        var guests = d.guests || [];
        d.guests = [];
        var tot = 0, kinds = {}, decks = {};
        guests.forEach(function (g) {
          var tip = tipFor(g);
          tot += tip;
          var knd = g.kind || "regular";
          kinds[knd] = (kinds[knd] || 0) + 1;
          if (g.deck) { decks[g.deck] = (decks[g.deck] || 0) + 1; d.served_by_deck[g.deck] = (d.served_by_deck[g.deck] || 0) + 1; }
          earn(tip, "tips");
          d.log.guests_by_kind[knd] = (d.log.guests_by_kind[knd] || 0) + 1;
          d.served_total = (d.served_total || 0) + 1;
          d.pet.fish = Math.min(20, (d.pet.fish || 0) + 1);
        });
        out = { count: guests.length, mon: tot, kinds: kinds, decks: decks, state: stateSnapshot(), pet: petSnapshot(d.pet), pets: allPetsSnapshots() };
      } else if (cmd === "tutorial") {
        d.tutorial_done = arg !== "reset";
      } else if (cmd === "focustoast") {
        d.today.focus_toast = true;
      } else if (cmd === "stats") {
        if (uiHooks && uiHooks.openStats) uiHooks.openStats(buildStatsPayload());
      } else if (cmd === "study" || cmd === "close" || cmd === "closeforce") {
        if (uiHooks && uiHooks.close) uiHooks.close(cmd === "study");
      } else if (cmd === "postcard") {
        try {
          var a = G.document.createElement("a");
          a.href = "data:image/png;base64," + arg;
          a.download = "onigiri-kitchen-postcard.png";
          a.click();
        } catch (e) {}
      } else if (cmd === "export") {
        try {
          var ex = G.document.createElement("a");
          ex.href = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(d, null, 2));
          ex.download = "onigiri-kitchen-save.json";
          ex.click();
        } catch (e) {}
      }
      O.save();
      return out;
    }

    return {
      buildInitPayload: buildInitPayload,
      buildStatsPayload: buildStatsPayload,
      handleCmd: handleCmd,
      timerPayload: timerPayload,
      stateSnapshot: stateSnapshot
    };
  }

  G.OSROnigiriKitchen = {
    createEngine: createEngine
  };

  function buildSrcdocHtml(opts) {
    var endTag = "</" + "script>";
    var bridgeScript =
      "<script>(function(){" +
      "var seq=1,pending={};" +
      "window.pycmd=function(msg,cb){" +
        "var id='r_'+(seq++);if(cb)pending[id]=cb;" +
        "window.parent.postMessage({__ok_bridge:1,id:id,msg:String(msg||'')},'*');" +
      "};" +
      "window.addEventListener('message',function(ev){" +
        "var d=ev.data;if(!d||!d.__ok_reply)return;" +
        "if(d.id&&pending[d.id]){var fn=pending[d.id];delete pending[d.id];try{fn(d.result);}catch(e){}}" +
        "else if(d.event==='guests'&&window.OK&&window.OK.onGuests){try{window.OK.onGuests(d.count);}catch(e){}}" +
        "else if(d.event==='timer'&&window.OK&&window.OK.onTimer){try{window.OK.onTimer(d.timer);}catch(e){}}" +
      "});" +
      "})();" + endTag;
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
      "<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;}" + opts.css + "</style>" +
      "<script>" + opts.varName + "=" + safeJson(opts.initData) + ";" + endTag +
      bridgeScript +
      "</head><body class=\"" + (opts.night ? "nightMode" : "") + "\">" +
      opts.html +
      (opts.extraScripts || []).map(function (js) { return "<script>" + String(js).replace(/<\/script/gi, "<\\/script") + endTag; }).join("") +
      "</body></html>";
  }

  G.OSROnigiriUI.openKitchen = function () {
    var O = G.OSROnigiri;
    var A = G.OSRAddons;
    if (!O) return;
    var msgListener = null;
    var timerIv = null;
    var guestListener = null;

    var m = O.showModal({
      title: "Onigiri Kitchen (おにぎり食堂)",
      subtitle: "Serve waiting guests, care for your shop pet & decorate your pixel-art kitchen",
      wide: true,
      onClose: function () {
        if (msgListener) G.removeEventListener("message", msgListener);
        if (guestListener) G.removeEventListener("osr-kitchen-guests", guestListener);
        if (timerIv) clearInterval(timerIv);
      }
    });
    if (!m) return;

    function renderGate() {
      var doc = m.doc;
      m.body.innerHTML = "";
      var card = doc.createElement("div");
      card.className = "oni-m-card";
      card.style.cssText = "padding:24px;text-align:center;";
      card.innerHTML =
        '<img src="' + O.assetUrl("oni/assets/games/nook_folder/sushi/onigiri_stand.jpg") + '" alt="" style="width:62px;height:62px;object-fit:cover;border-radius:14px;">' +
        '<h3 style="margin:10px 0 6px;">Onigiri Kitchen Add-on (427107295) Required</h3>' +
        '<p style="font-size:13px;opacity:.75;max-width:54ch;margin:0 auto 16px;">Install the Onigiri Kitchen add-on from your local Anki installation, upload an .ankiaddon archive, or start the Starter Pack right inside Socrates.</p>';
      var btns = doc.createElement("div");
      btns.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;";
      var b1 = doc.createElement("button"); b1.type = "button"; b1.className = "oni-m-btn"; b1.textContent = "Install Onigiri Kitchen";
      b1.onclick = function () { A.installStarterPack("427107295").then(bootIframe); };
      var b2 = doc.createElement("button"); b2.type = "button"; b2.className = "oni-m-btn is-ghost"; b2.textContent = "Import from Local Anki";
      b2.onclick = function () {
        A.importFromBridge("427107295").then(bootIframe, function (e) {
          O.notify({ title: "Bridge Notice", body: (e && e.message) || "Start Neurogenesis Bridge with Anki 427107295 installed.", emoji: "🍱" });
        });
      };
      var fInp = doc.createElement("input"); fInp.type = "file"; fInp.accept = ".ankiaddon,.zip"; fInp.style.display = "none";
      fInp.onchange = function () {
        var f = fInp.files && fInp.files[0]; if (!f) return;
        f.arrayBuffer().then(function (buf) { return A.installFromArchiveBytes(new Uint8Array(buf), f.name); }).then(bootIframe);
      };
      var b3 = doc.createElement("button"); b3.type = "button"; b3.className = "oni-m-btn is-ghost"; b3.textContent = "Upload .ankiaddon / .zip";
      b3.onclick = function () { fInp.click(); };
      btns.appendChild(b1); btns.appendChild(b2); btns.appendChild(b3); btns.appendChild(fInp);
      card.appendChild(btns);
      m.body.appendChild(card);
    }

    function openStatsModal(statsPayload) {
      Promise.all([
        O.loadText("oni/assets/kitchen/stats.html"),
        O.loadText("oni/assets/kitchen/stats.css"),
        O.loadText("oni/assets/kitchen/stats.js")
      ]).then(function (res) {
        var doc = m.doc;
        var wrap = doc.createElement("div");
        wrap.className = "oni-m-back";
        wrap.style.zIndex = "100020";
        var box = doc.createElement("div");
        box.className = "oni-m-box is-wide";
        box.innerHTML =
          '<div class="oni-m-head"><div class="oni-m-head-t"><h2>統計 Kitchen Statistics</h2><p>Pomodoro sessions, reviews, tips &amp; daily breakdowns</p></div>' +
          '<button type="button" class="oni-m-x" aria-label="Close">×</button></div>' +
          '<div class="oni-m-body" style="padding:0;overflow:hidden;"><iframe style="width:100%;height:min(70vh,580px);border:0;display:block;"></iframe></div>';
        wrap.appendChild(box);
        doc.body.appendChild(wrap);
        box.querySelector(".oni-m-x").onclick = function () { wrap.remove(); };
        wrap.onmousedown = function (e) { if (e.target === wrap) wrap.remove(); };
        var stIframe = box.querySelector("iframe");
        stIframe.srcdoc = buildSrcdocHtml({
          varName: "window.OKS",
          initData: statsPayload,
          html: res[0],
          css: res[1],
          extraScripts: [res[2]],
          night: doc.documentElement.getAttribute("data-rf-theme") === "dark"
        });
      });
    }

    function bootIframe() {
      if (!A || !A.isInstalled("427107295")) { renderGate(); return; }
      m.body.innerHTML = '<div style="padding:36px;text-align:center;opacity:.7;">Loading pixel restaurant…</div>';
      Promise.all([
        O.loadJson("oni/assets/games_catalog.json"),
        O.loadText("oni/assets/kitchen/kitchen.html"),
        O.loadText("oni/assets/kitchen/kitchen.css"),
        O.loadText("oni/assets/kitchen/sound.js"),
        O.loadText("oni/assets/kitchen/celebrate.js"),
        O.loadText("oni/assets/kitchen/kitchen.js")
      ]).then(function (res) {
        var doc = m.doc;
        var cat = res[0], kHtml = res[1], kCss = res[2], soundJs = res[3], celebJs = res[4], kitchenJs = res[5];
        var eng = createEngine(cat);
        G.OSROnigiriKitchen._activeEngine = eng;
        var initData = eng.buildInitPayload("");

        m.body.style.padding = "0";
        m.body.innerHTML = "";
        var iframe = doc.createElement("iframe");
        iframe.id = "ok-kitchen-frame";
        iframe.style.cssText = "width:100%;height:min(74vh,620px);border:0;display:block;background:#1e1612;";
        iframe.srcdoc = buildSrcdocHtml({
          varName: "window.OK_INIT",
          initData: initData,
          html: kHtml,
          css: kCss,
          extraScripts: [soundJs, celebJs, kitchenJs],
          night: doc.documentElement.getAttribute("data-rf-theme") === "dark"
        });
        m.body.appendChild(iframe);

        msgListener = function (ev) {
          var d = ev.data;
          if (!d || !d.__ok_bridge || !iframe.contentWindow) return;
          if (ev.source !== iframe.contentWindow) return;
          var msg = String(d.msg || "");
          if (msg.indexOf("okitchen:") === 0) {
            var rest = msg.slice(9);
            var idx = rest.indexOf(":");
            var cmd = idx >= 0 ? rest.slice(0, idx) : rest;
            var arg = idx >= 0 ? rest.slice(idx + 1) : "";
            var result = eng.handleCmd(cmd, arg, {
              openStats: openStatsModal,
              close: function (goStudy) {
                m.close();
                // start studying the current deck (the reviewer can't open without one)
                if (goStudy && G.OSR && G.OSR.study && G.OSR.col) G.OSR.study(G.OSR.col.d.conf.curDeck || 1);
              }
            });
            try { iframe.contentWindow.postMessage({ __ok_reply: 1, id: d.id, result: result }, "*"); } catch (e) {}
          }
        };
        G.addEventListener("message", msgListener);

        guestListener = function (ev) {
          if (!iframe.contentWindow) return;
          var count = (ev.detail && ev.detail.count) || O.kitchen.getData().guests.length;
          try { iframe.contentWindow.postMessage({ __ok_reply: 1, event: "guests", count: count }, "*"); } catch (e) {}
        };
        G.addEventListener("osr-kitchen-guests", guestListener);

        timerIv = setInterval(function () {
          if (!iframe.contentWindow) return;
          try { iframe.contentWindow.postMessage({ __ok_reply: 1, event: "timer", timer: eng.timerPayload() }, "*"); } catch (e) {}
        }, 1000);
      }).catch(function (err) {
        m.body.innerHTML = '<div class="oni-m-card">Failed to load Onigiri Kitchen: ' + esc(err && err.message) + '</div>';
      });
    }

    bootIframe();
  };
})(window);
