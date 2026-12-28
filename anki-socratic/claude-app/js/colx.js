/* Socratic Review — the rest of Anki's collection tools, on top of core.js:
   the full search syntax, note type management and changing note type,
   filtered decks, Empty Cards and Check Database, tags, find and replace,
   duplicates, repositioning, the FSRS optimizer, and the FSRS Helper
   add-on's postpone, advance and disperse-siblings tools.
   Pure logic: no DOM, no storage. */
(function installTools(G) {
  "use strict";
  /** @type {OSRCol} */ var P = /** @type {any} */ (G).OSRCore.Col.prototype;
  var K = /** @type {any} */ (G).OSRCore, stripHtml = K.stripHtml, esc = K.esc;
  K.installTools = installTools;
  var DAY = 86400;
  function clone(/** @type {OSRNotetype} */ x) { return JSON.parse(JSON.stringify(x)); }

  // ================================================================ search
  // Anki's search syntax: implicit AND, "or", parentheses, "-" to negate,
  // quotes, * and _ wildcards, backslash escapes, and its keys.
  function lex(/** @type {string} */ q) {
    var toks = /** @type {OSRToken[]} */ ([]), i = 0, n = q.length;
    while (i < n) {
      var ch = q[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "(" || ch === ")") { toks.push({ t: ch }); i++; continue; }
      if (ch === "-" && i + 1 < n && !/[\s)]/.test(q[i + 1])) { toks.push({ t: "-" }); i++; continue; }
      var buf = "", quoted = false, anyQuote = false;
      while (i < n) {
        ch = q[i];
        if (ch === "\\" && i + 1 < n) { buf += ch + q[i + 1]; i += 2; continue; }
        if (ch === '"') { quoted = !quoted; anyQuote = true; i++; continue; }
        if (!quoted && (/\s/.test(ch) || ch === ")")) break;
        if (!quoted && ch === "(" && !buf) break;
        buf += ch; i++;
      }
      if (quoted) throw new Error("A quote isn't closed.");
      if (!anyQuote && /^or$/i.test(buf)) toks.push({ t: "or" });
      else if (!anyQuote && /^and$/i.test(buf)) continue;
      else toks.push({ t: "term", v: buf });
    }
    return toks;
  }
  // A leaf has no sides and a branch no text, so both are filled with "everything".
  var ALL = /** @type {OSRTerm} */ ({ op: "all", v: "" }); ALL.a = ALL.b = ALL;
  /** @param {OSRTerm["op"]} op @param {OSRTerm} a @param {OSRTerm} b @returns {OSRTerm} */
  function join(op, a, b) { return { op: op, v: "", a: a, b: b }; }
  function parse(/** @type {OSRToken[]} */ toks) {
    var i = 0;
    function peek() { return toks[i]; }
    /** @returns {OSRTerm} */
    function orE() { var l = andE(); while (peek() && peek().t === "or") { i++; l = join("or", l, andE()); } return l; }
    /** @returns {OSRTerm} */
    function andE() { var l = unary(); while (peek() && peek().t !== "or" && peek().t !== ")") l = join("and", l, unary()); return l; }
    /** @returns {OSRTerm} */
    function unary() {
      var tk = toks[i++];
      if (!tk) throw new Error("The search ends too early.");
      if (tk.t === "-") return join("not", unary(), ALL);
      if (tk.t === "(") {
        if (peek() && peek().t === ")") { i++; return ALL; }
        var e = orE();
        if (!peek() || peek().t !== ")") throw new Error("A bracket isn't closed.");
        i++; return e;
      }
      if (tk.t === ")") throw new Error("There's an extra closing bracket.");
      if (tk.t === "or") throw new Error("“or” needs something on both sides.");
      return { op: "term", v: tk.v || "", a: ALL, b: ALL };
    }
    if (!toks.length) return ALL;
    var e = orE();
    if (i < toks.length) throw new Error("There's an extra closing bracket.");
    return e;
  }
  // A search value as a regular expression: * any text, _ one character.
  /** @param {any=} flags */ function globRe(/** @type {string} */ v, /** @type {boolean} */ whole, flags) {
    var out = "";
    for (var i = 0; i < v.length; i++) {
      var ch = v[i];
      if (ch === "\\" && i + 1 < v.length) { out += v[i + 1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); i++; }
      else if (ch === "*") { if (out.slice(-7) !== "[\\s\\S]*") out += "[\\s\\S]*"; }  // ** = *: repeats would backtrack badly
      else if (ch === "_") out += ".";
      else out += ch.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp(whole ? "^" + out + "$" : out, flags == null ? "i" : flags);
  }
  function unesc(/** @type {string} */ v) { return v.replace(/\\(.)/g, "$1"); }
  function noComb(/** @type {string} */ s) { return s.normalize ? s.normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC") : s; }
  /** "deck:Biology" as its key and value; no key gives null.
   * @returns {[string | null, string]} */
  function splitKey(/** @type {string} */ v) {
    for (var i = 0; i < v.length; i++) {
      if (v[i] === "\\") { i++; continue; }
      if (v[i] === ":") return [v.slice(0, i), v.slice(i + 1)];
    }
    return [null, v];
  }
  function numList(/** @type {string} */ v) { return unesc(v).split(",").map(function (/** @type {string} */ x) { return +x.trim(); }).filter(function (/** @type {number} */ x) { return x > 0; }); }

  P.compileTerm = function (raw) {
    var self = this, t = K.today(), now = K.nowS(), sk = splitKey(raw), key = sk[0] == null ? "" : unesc(sk[0]).toLowerCase(), v = sk[1];
    function fieldsText(/** @type {OSRNote} */ note) { return self.indexNote(note).plain; }
    // "tag:re:…" and "re:…": a regular expression, keeping its backslashes
    function regex(/** @type {string} */ v) { return pattern(v.replace(/\\([":])/g, "$1").replace(/^\(\?i\)/, "")); }
    function pattern(/** @type {string} */ src) { try { return new RegExp(src, "i"); } catch (e) { throw new Error("That regular expression has a mistake: " + (e instanceof Error ? e.message : e)); } }
    function cmpOp(/** @type {string} */ op, /** @type {number} */ a, /** @type {number} */ b) { return { "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b, "=": a === b, ":": a === b, "!=": a !== b }[op]; }
    function nameGlob(/** @type {string} */ dkName, /** @type {RegExp} */ g) {
      if (g.test(dkName)) return true;
      var parts = dkName.split("::");
      for (var i = 1; i < parts.length; i++) if (g.test(parts.slice(0, i).join("::"))) return true;
      return false;
    }
    if (!key) {
      if (!v) return function () { return true; };
      var g0 = globRe(v, false);
      // like Anki, "heart.jpg" finds a picture's file name and "<b>" or "&amp;" the field's own HTML
      var html = /[<&]/.test(v);
      return function (/** @type {any} */ c, /** @type {any} */ note) { return g0.test(fieldsText(note)) || g0.test(self.indexNote(note).files) || html && g0.test(note.f.join("\u001f")); };
    }
    switch (key) {
      case "deck":
        if (unesc(v).toLowerCase() === "filtered") return function (/** @type {OSRCard} */ c) { return !!c.odid; };
        if (v === "*") return function () { return true; };
        var dname = unesc(v) === "current" ? ((self.deck[self.d.conf.curDeck] || {}).name || "") : null;
        var gd = dname != null ? globRe(dname.replace(/[*_\\]/g, "\\$&"), true) : globRe(v, true);
        return function (/** @type {OSRCard} */ c) {
          var a = self.deck[c.did], b = c.odid && self.deck[c.odid];
          return (a && nameGlob(a.name, gd)) || !!(b && nameGlob(b.name, gd));
        };
      case "preset":
        var gp = globRe(v, true);
        return function (/** @type {OSRCard} */ c) { return gp.test(self.cconf(c).name || ""); };
      case "tag":
        if (unesc(v).toLowerCase() === "none") return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return !note.tags.length; };
        if (/^re:/i.test(v)) { var tr = regex(v.slice(3)); return function (/** @type {any} */ c, /** @type {any} */ note) { return note.tags.some(function (/** @type {string} */ tg) { return tr.test(tg); }); }; }
        var gt = globRe(v, true);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return note.tags.some(function (tg) { return nameGlob(tg, gt); }); };
      case "is":
        var w = unesc(v).toLowerCase();
        var IS = /** @type {Record<string, OSRTest>} */ ({
          "new": function (/** @type {OSRCard} */ c) { return c.type === 0; },
          learn: function (/** @type {OSRCard} */ c) { return c.type === 1 || c.type === 3 || c.queue === 1 || c.queue === 3; },
          review: function (/** @type {OSRCard} */ c) { return c.type === 2 || c.type === 3; },
          due: function (/** @type {OSRCard} */ c) { return ((c.queue === 2 || c.queue === 3) && c.due <= t) || (c.queue === 1 && c.due <= now + 1200); },
          suspended: function (/** @type {OSRCard} */ c) { return c.queue === -1; },
          buried: function (/** @type {OSRCard} */ c) { return c.queue === -2 || c.queue === -3; },
          "buried-sibling": function (/** @type {OSRCard} */ c) { return c.queue === -3; },
          "buried-manually": function (/** @type {OSRCard} */ c) { return c.queue === -2; },
          flagged: function (/** @type {OSRCard} */ c) { return !!c.flags; },
          marked: function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return note.tags.some(function (x) { return x.toLowerCase() === "marked"; }); },
          leech: function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return note.tags.some(function (x) { return x.toLowerCase() === "leech"; }); },
          local: function (/** @type {OSRCard} */ c) { return !c.anki; },
          unsynced: function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return !!c.dirty || !!note.dirty || !!note.fdirty; }
        });
        if (!IS[w]) throw new Error("“is:" + w + "” isn't something Anki can search for.");
        return IS[w];
      case "flag":
        var fl = +unesc(v); if (!(fl >= 0 && fl <= 7)) throw new Error("Flags are numbered 0 to 7.");
        return function (/** @type {OSRCard} */ c) { return (c.flags || 0) === fl; };
      case "note":
        var gn = globRe(v, true);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { var m = self.d.models[note.mid]; return !!m && gn.test(m.name); };
      case "card":
        if (/^\d+$/.test(v)) { var cn = +v - 1; return function (/** @type {OSRCard} */ c) { return c.ord === cn; }; }
        var gc = globRe(v, true);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { var m = self.d.models[note.mid]; return !!m && gc.test((m.tmpls[c.ord] || {}).name || ""); };
      case "mid":
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { var m = self.d.models[note.mid]; return String(note.mid) === unesc(v) || (!!m && String(m.anki) === unesc(v)); };
      case "nid":
        var ns = /** @type {Record<string, any>} */ ({}); numList(v).forEach(function (/** @type {number} */ x) { ns[x] = 1; });
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return !!(ns[note.id] || (note.anki && ns[note.anki])); };
      case "cid":
        var cs = /** @type {Record<string, any>} */ ({}); numList(v).forEach(function (/** @type {number} */ x) { cs[x] = 1; });
        return function (/** @type {OSRCard} */ c) { return !!(cs[c.id] || (c.anki && cs[c.anki])); };
      case "rated":
      case "introduced":
      case "resched":
        var rp = unesc(v).split(":"), rd = Math.min(36500, Math.max(1, +rp[0] || 1)), re = rp[1] ? +rp[1] : 0, from = t - rd;
        if (key === "introduced") return function (/** @type {OSRCard} */ c) {
          var l = self.revByCard[c.id] || []; if (!l.length) return false;
          var first = l.filter(function (r) { return r.type === 0; })[0]; return !!first && first === l[0] && K.dayKey(first.id) > from;
        };
        if (key === "resched") return function (/** @type {OSRCard} */ c) { return (self.revByCard[c.id] || []).some(function (r) { return r.type === 4 && K.dayKey(r.id) > from; }); };
        return function (/** @type {OSRCard} */ c) { return (self.revByCard[c.id] || []).some(function (r) { return K.dayKey(r.id) > from && (!re || r.ease === re) && r.type !== 4; }); };
      case "added":
        var ad = Math.max(1, +unesc(v) || 1);
        return function (/** @type {OSRCard} */ c) { return K.dayKey(K.idMs(c.id)) > t - ad; };
      case "edited":
        var ed = Math.max(1, +unesc(v) || 1);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return K.dayKey((note.mod || 0) * 1000) > t - ed; };
      case "prop":
        var pm = /** @type {RegExpExecArray} */ (/^(ivl|due|reps|lapses|ease|pos|s|d|r)(<=|>=|!=|=|:|<|>)(-?[\d.]+)$/.exec(unesc(v).toLowerCase()));
        if (!pm) throw new Error("“prop:" + v + "” isn't a property search, e.g. prop:ivl>=10.");
        var x = +pm[3];
        return function (/** @type {OSRCard} */ c) {
          var val;
          switch (pm[1]) {
            case "due": if (c.queue < 1) return false;
              val = c.queue === 1 ? K.dayKey(c.due * 1000) - t : c.due - t; break;
            case "pos": if (c.type !== 0) return false; val = c.due; break;
            case "ease": val = c.type === 2 || c.type === 3 ? (c.factor || 2500) / 1000 : 0; break;
            case "s": if (!c.s) return false; val = c.s; break;
            case "d": if (!c.d) return false; val = (c.d - 1) / 9; break;
            case "r": var R = self.retrievability(c); if (R == null) return false; val = R; break;
            case "ivl": val = c.type === 2 || c.type === 3 ? c.ivl : 0; break;
            default: val = c[pm[1]] || 0;
          }
          return cmpOp(pm[2], Math.round(val * 1e6) / 1e6, x);
        };
      case "dupe":
        var dp = splitKeyComma(v), dmid = dp[0], dtext = normDupe(unesc(dp[1]));
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { var m = self.d.models[note.mid]; return (String(note.mid) === dmid || (m && String(m.anki) === dmid)) && normDupe(note.f[0]) === dtext; };
      case "re":
        // a regex keeps its backslashes (re:\d{3}); only the search's own quoting is undone
        var rx = regex(v);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return note.f.some(function (f) { return rx.test(stripHtml(f)) || rx.test(f); }); };
      case "nc":
        var gnc = globRe(noComb(v), false);
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return gnc.test(noComb(fieldsText(note))); };
      case "w":
        var core = globRe(v, false).source, gw = new RegExp("(^|[^\\p{L}\\p{N}_])" + core + "($|[^\\p{L}\\p{N}_])", "iu");
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) { return gw.test(fieldsText(note)); };
      default:
        // a field: "front:text" matches the whole field; front:re:…, front:nc:…
        var fg = globRe(sk[0] || "", true), sub = splitKey(v), mode = sub[0] && /^(re|nc)$/i.test(sub[0]) ? sub[0].toLowerCase() : null, fv = mode ? sub[1] : v;
        /** @type {any} */ var test;
        if (mode === "re") { var frx = pattern(unesc(fv)); test = function (/** @type {string} */ s, /** @type {string} */ rawv) { return frx.test(s) || frx.test(rawv); }; }
        else if (mode === "nc") { var fgn = globRe(noComb(fv), true); test = function (/** @type {string} */ s) { return fgn.test(noComb(s)); }; }
        else { var fgv = globRe(fv, true); test = function (/** @type {string} */ s, /** @type {string} */ rawv) { return fgv.test(s) || fgv.test(rawv); }; }
        return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ note) {
          var m = self.d.models[note.mid]; if (!m) return false;
          for (var i = 0; i < m.fields.length; i++) if (fg.test(m.fields[i]) && test(stripHtml(note.f[i] || "").trim(), note.f[i] || "")) return true;
          return false;
        };
    }
  };
  function splitKeyComma(/** @type {string} */ v) { var i = v.indexOf(","); return i < 0 ? [v, ""] : [v.slice(0, i), v.slice(i + 1)]; }
  function normDupe(/** @type {string} */ s) { return noComb(stripHtml(String(s || "")).replace(/\s+/g, " ").trim().toLowerCase()); }

  P.search = function (q) {
    var self = this, tree = parse(lex(String(q || "").trim()));
    /** @returns {OSRTest} */
    function build(/** @type {OSRTerm} */ e) {
      if (e.op === "all") return function () { return true; };
      if (e.op === "term") return self.compileTerm(e.v);
      if (e.op === "not") { var a = build(e.a); return function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ n) { return !a(c, n); }; }
      var l = build(e.a), r = build(e.b);
      return e.op === "and" ? function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ n) { return l(c, n) && r(c, n); } : function (/** @type {OSRCard} */ c, /** @type {OSRNote} */ n) { return l(c, n) || r(c, n); };
    }
    if (tree.op === "all") return this.d.cards.slice();
    // A single simple term can use the compact inverted lists. Use the
    // normal parser for wildcards, escaped values and compound searches.
    if (tree.op === "term" && /^(?:deck:(?!current$|filtered$)[^*\\_]+|tag:(?!none::|re:)[^*\\_]+|is:(?:new|learn|review|buried|suspended)|flag:[0-7])$/i.test(tree.v)) {
      var index = this._facets;
      if (!index || index.gen !== this.gen) {
        index = this._facets = { gen: this.gen, lists: new Map() };
        this.d.cards.forEach(function (/** @type {OSRCard} */ c) {
          var n = self.note[c.nid]; if (!n) return;
          var terms = new Set(["flag:" + (c.flags || 0)]);
          function path(/** @type {string} */ prefix, /** @type {string} */ name) {
            var p = name.toLowerCase().split("::");
            while (p.length) { terms.add(prefix + p.join("::")); p.pop(); }
          }
          [c.did, c.odid].forEach(function (did) { if (did && self.deck[did]) path("deck:", self.deck[did].name); });
          n.tags.forEach(function (/** @type {string} */ tag) { if (!/^none(::|$)/i.test(tag)) path("tag:", tag); });
          if (!n.tags.length) terms.add("tag:none");
          if (c.type === 0) terms.add("is:new");
          if (c.type === 1 || c.type === 3 || c.queue === 1 || c.queue === 3) terms.add("is:learn");
          if (c.type === 2 || c.type === 3) terms.add("is:review");
          if (c.queue === -1) terms.add("is:suspended");
          if (c.queue === -2 || c.queue === -3) terms.add("is:buried");
          terms.forEach(function (term) {
            if (!index.lists.has(term)) index.lists.set(term, []);
            index.lists.get(term).push(c);
          });
        });
      }
      return (index.lists.get(tree.v.toLowerCase()) || []).slice();
    }
    var fn = build(tree);
    return this.d.cards.filter(function (/** @type {OSRCard} */ c) { var n = self.note[c.nid]; return !!n && fn(c, n); });
  };
  // ================================================================ tags
  var tagsOrder = new Intl.Collator(undefined, { sensitivity: "base" });
  P.allTags = function () {
    if (this._tags && this._tags.gen === this.gen) return this._tags.list;
    var count = /** @type {Record<string, any>} */ ({});
    this.d.notes.forEach(function (n) { n.tags.forEach(function (t) { var k = t; count[k] = (count[k] || 0) + 1; }); });
    var list = Object.keys(count).sort(tagsOrder.compare).map(function (t) { return { tag: t, n: count[t] }; });
    this._tags = { gen: this.gen, list: list };
    return list;
  };
  P.setTags = function (note, tags) {
    this.beforeEdit(note);
    var seen = /** @type {Record<string, any>} */ ({}), /** @type {string[]} */ out = [];
    tags.forEach(function (t) { t = String(t).trim().replace(/\s+/g, "_"); if (t && !seen[t.toLowerCase()]) { seen[t.toLowerCase()] = 1; out.push(t); } });
    note.tags = out; note.mod = K.nowS(); note.fdirty = 1; this.touch(note);
  };
  // Renames a tag and its children (a → b renames a::x to b::x too).
  P.renameTag = function (from, to) {
    var self = this, n = 0, fl = from.toLowerCase();
    to = to.trim().replace(/\s+/g, "_");
    this.d.notes.forEach(function (note) {
      var changed = false, tags = note.tags.map(function (t) {
        var tl = t.toLowerCase();
        if (tl === fl) { changed = true; return to; }
        if (tl.indexOf(fl + "::") === 0) { changed = true; return to + t.slice(from.length); }
        return t;
      });
      if (changed) { self.setTags(note, tags); n++; }
    });
    return n;
  };
  P.removeTag = function (tag) {
    var self = this, n = 0, tl = tag.toLowerCase();
    this.d.notes.forEach(function (note) {
      var keep = note.tags.filter(function (t) { var x = t.toLowerCase(); return x !== tl && x.indexOf(tl + "::") !== 0; });
      if (keep.length !== note.tags.length) { self.setTags(note, keep); n++; }
    });
    return n;
  };

  // ================================================================ notes
  // Find and replace in the chosen notes. field: a field name, "*" for all
  // fields, or "tags".
  P.findReplace = function (nids, find, repl, opts) {
    opts = opts || {};
    var self = this, /** @type {RegExp} */ re, n = 0;
    try { re = new RegExp(opts.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g" + (opts.matchCase ? "" : "i")); }
    catch (e) { throw new Error("That regular expression has a mistake: " + /** @type {Error} */ (e).message); }
    var rep = opts.regex ? repl : repl.replace(/\$/g, "$$$$");
    nids.forEach(function (nid) {
      var note = self.note[nid]; if (!note) return;
      var m = self.d.models[note.mid], changed = false;
      if (opts.field === "tags") {
        var tags = note.tags.join(" ").replace(re, rep).split(/\s+/).filter(Boolean);
        if (tags.join(" ") !== note.tags.join(" ")) { self.setTags(note, tags); n++; }
        return;
      }
      var f = note.f.map(function (v, i) {
        if (opts.field && opts.field !== "*" && m.fields[i] !== opts.field) return v;
        var nv = v.replace(re, rep); if (nv !== v) changed = true; return nv;
      });
      if (changed) { self.updateNote(note, f); note.fdirty = 1; n++; }
    });
    return n;
  };
  // Notes of one type whose chosen field holds the same text.
  P.findDupes = function (mid, fieldIdx, nids) {
    var self = this, groups = /** @type {Record<string, any>} */ ({}), pool = nids ? nids.map(function (i) { return self.note[i]; }).filter(Boolean) : this.d.notes;
    pool.forEach(function (n) {
      if (n.mid !== mid) return;
      var k = normDupe(n.f[fieldIdx]); if (!k) return;
      (groups[k] = groups[k] || []).push(n.id);
    });
    return Object.keys(groups).filter(function (k) { return groups[k].length > 1; }).map(function (k) { return { text: k, nids: groups[k] }; });
  };
  // Field text is shared by sibling cards. Template text also depends on
  // card ordinal, flags and deck. Keep the index out of exported data.
  P.indexNote = function (n) {
    var index = this._index || (this._index = { notes: new Map(), duplicates: new Map(), cursor: 0 });
    var row = index.notes.get(n.id);
    if (row && row.fields === n.f && row.mid === n.mid && row.tags === n.tags) return row;
    if (row) {
      var ids = index.duplicates.get(row.key);
      ids.delete(n.id);
      if (!ids.size) index.duplicates.delete(row.key);
    }
    var key = n.mid + "\0" + normDupe(n.f[0]);
    if (!index.duplicates.has(key)) index.duplicates.set(key, new Set());
    index.duplicates.get(key).add(n.id);
    var texts = n.f.map(stripHtml);
    row = { fields: n.f, tags: n.tags, mid: n.mid, key: key, plain: texts.join("\u001f"),
      files: (n.f.join(" ").match(/\ssrc=("[^"]*"|'[^']*'|[^\s>]+)/gi) || []).map(function (/** @type {string} */ x) { return x.slice(5).replace(/^["']|["']$/g, ""); }).join("\u001f"),
      summary: texts.join(" · "), cards: {} };
    row.lower = row.summary.toLowerCase();
    index.notes.set(n.id, row);
    return row;
  };
  P.indexBatch = function (count) {
    var notes = this.d.notes;
    if (!notes.length) return true;
    if (!this._index) this.indexNote(notes[0]);
    var index = this._index;
    while (count-- > 0 && index.cursor < notes.length) this.indexNote(notes[index.cursor++]);
    return index.cursor >= notes.length;
  };
  P.isDupe = function (mid, first, exceptNid) {
    var k = normDupe(first);
    if (!k || !this.d.notes.length) return false;
    this.indexBatch(this.d.notes.length);
    var ids = this._index.duplicates.get(mid + "\0" + k);
    return !!ids && ids.size > (ids.has(exceptNid) ? 1 : 0);
  };
  P.listText = function (c) {
    var n = this.note[c.nid], row = this.indexNote(n), cached = row.cards[c.id];
    var deck = (this.deck[c.odid || c.did] || {}).name || "";
    if (cached && cached.deck === deck && cached.flags === c.flags && cached.ord === c.ord && cached.gen === this.gen) return cached;
    var r = this.renderCard(c), q = stripHtml(r.qText).replace(/\s+/g, " ").trim();
    // The list has its own deck column: drop a deck name the card's template prints
    // first, but never the first word of a question that happens to match it.
    var model = this.d.models[n.mid], side = model && (model.tmpls[model.cloze ? 0 : c.ord] || {}).q;
    if (/\{\{[^}]*(Deck|Subdeck)\}\}/.test(side || "")) [deck, deck.split("::").pop()].forEach(function (name) {
      if (name && q.indexOf(name + " ") === 0) q = q.slice(name.length).trim();
    });
    return row.cards[c.id] = { deck: deck, flags: c.flags, ord: c.ord, gen: this.gen, question: q,
      answer: stripHtml(r.aText).replace(stripHtml(r.qText), "").replace(/\s+/g, " ").trim() };
  };
  P.browseRows = function (query, notes, sort, dir) {
    var C = this, result = C.search(query), seen = new Set();
    if (notes) result = result.filter(function (/** @type {OSRCard} */ c) {
      if (seen.has(c.nid)) return false;
      seen.add(c.nid); return true;
    });
    function key(/** @type {OSRCard} */ c) {
      var n = C.note[c.nid], m = C.d.models[n.mid];
      switch (sort) {
        case "sfld": return stripHtml(n.f[m.sortf || 0] || "").replace(/\s+/g, " ").trim().toLowerCase();
        case "question": case "answer": return /** @type {any} */ (C.listText(c))[sort].toLowerCase();
        case "deck": return (C.deck[c.did] ? C.deck[c.did].name : "").replace(/^.*::/, "").toLowerCase();
        case "ntype": return m.name.toLowerCase();
        case "tmpl": return (m.cloze ? "Cloze " + (c.ord + 1) : (m.tmpls[c.ord] || {}).name || "").toLowerCase();
        case "tags": return n.tags.join(" ").toLowerCase();
        case "due": return c.queue < 0 ? 1e12 + c.queue : c.type === 0 ? 1e11 + c.due : c.queue === 1 ? K.dayKey(c.due * 1000) : c.due;
        case "ivl": return c.type === 2 ? c.ivl : -1;
        case "dif": return c.d || 0;
        case "stab": return c.s || 0;
        case "ret": var r = C.retrievability(c); return r == null ? 2 : r;
        case "created": return K.idMs(n.id);
        case "edited": return n.mod || 0;
        case "cards": return C.cardsOf[n.id].length;
        case "pos": return c.type === 0 ? c.due : 1e12;
        default: return c[sort] || 0;
      }
    }
    return result.map(function (/** @type {OSRCard} */ c) { return { id: c.id, value: key(c) }; }).sort(function (/** @type {{id: number, value: any}} */ a,/** @type {{id: number, value: any}} */ b) {
      return (a.value < b.value ? -dir : a.value > b.value ? dir : a.id - b.id);
    }).map(function (/** @type {{id: number, value: any}} */ x) { return x.id; });
  };
  // New cards' order: start, step, random, and shifting the cards after.
  P.reposition = function (cids, start, step, random, shift) {
    var self = this, cards = cids.map(function (id) { return self.card[id]; }).filter(function (c) { return c && c.type === 0; });
    if (!cards.length) return 0;
    cards.sort(random ? function () { return Math.random() - 0.5; } : function (a, b) { return a.due - b.due || a.ord - b.ord; });
    step = Math.max(1, step | 0); start = Math.max(0, start | 0);
    var mine = /** @type {Record<string, any>} */ ({}); cards.forEach(function (c) { mine[c.id] = 1; });
    if (shift) {
      var by = cards.length * step;
      this.d.cards.forEach(function (c) { if (c.type === 0 && !mine[c.id] && c.due >= start) { c.due += by; c.dirty = 1; c.manual = 1; } });
    }
    cards.forEach(function (c, i) { c.due = start + i * step; c.dirty = 1; c.manual = 1; c.mod = K.nowS(); self.touch(self.note[c.nid]); });
    var max = 0; this.d.cards.forEach(function (c) { if (c.type === 0) max = Math.max(max, c.due); });
    this.d.conf.nextPos = max + 1;
    return cards.length;
  };

  // ================================================================ note types
  function markModel(/** @type {OSRNotetype} */ m) { m.mdirty = 1; m.mod = K.nowS(); }
  P.models = function () {
    var d = this.d;
    return Object.keys(d.models).map(function (k) { return { key: k, m: d.models[k] }; }).sort(function (a, b) { return a.m.name.localeCompare(b.m.name); });
  };
  P.noteCount = function (mid) { var n = 0; this.d.notes.forEach(function (x) { if (x.mid === mid) n++; }); return n; };
  P.addModel = function (from, name) {
    var src = this.d.models[from] || K.NOTETYPES[from] || K.NOTETYPES.basic, m = clone(src);
    delete m.anki; delete m.fieldOrds; delete m.tmplOrds; delete m.mdirty; delete m.builtin;
    m.name = this.uniqueModelName(name || src.name + " copy");
    var key = "m" + K.uid(); this.d.models[key] = m; markModel(m); this.touch();
    return key;
  };
  P.uniqueModelName = function (name) {
    var names = /** @type {Record<string, any>} */ ({}), self = this; Object.keys(this.d.models).forEach(function (k) { names[self.d.models[k].name.toLowerCase()] = 1; });
    var out = name, i = 2; while (names[out.toLowerCase()]) out = name + " " + i++;
    return out;
  };
  P.renameModel = function (key, name) { var m = this.d.models[key]; name = name.trim(); if (!m || !name) return; m.name = name; markModel(m); this.touch(); };
  P.deleteModel = function (key) {
    var self = this, m = this.d.models[key]; if (!m) return;
    this.d.notes.filter(function (n) { return n.mid === key; }).forEach(function (n) { self.deleteNote(n.id, true); });
    if (m.anki) (this.d.sync.deletedModels = this.d.sync.deletedModels || []).push(m.anki);
    delete this.d.models[key];
    if (K.NOTETYPES[key]) this.d.hiddenStock = (this.d.hiddenStock || []).concat([key]);
    this.reindex(); this.touch();
  };
  function ensureOrds(/** @type {OSRNotetype} */ m) {
    if (!m.fieldOrds) m.fieldOrds = m.fields.map(function (_, i) { return m.anki ? i : null; });
    if (!m.tmplOrds) m.tmplOrds = m.tmpls.map(function (_, i) { return m.anki ? i : null; });
  }
  function renameRefs(/** @type {string} */ text, /** @type {string} */ from, /** @type {string} */ to) {
    var e = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return text.replace(new RegExp("(\\{\\{[#^/]?\\s*(?:[^}:]*:)*)" + e + "(\\s*\\}\\})", "g"), "$1" + to.replace(/\$/g, "$$$$") + "$2");
  }
  P.addField = function (key, name) {
    var m = this.d.models[key]; ensureOrds(m);
    name = name.trim().replace(/[:{}"]/g, "");
    if (!name || m.fields.indexOf(name) >= 0) throw new Error("Fields need different names.");
    m.fields.push(name); m.fieldOrds.push(null);
    this.d.notes.forEach(function (n) { if (n.mid === key) n.f.push(""); });
    markModel(m); this.touch();
  };
  P.renameField = function (key, idx, name) {
    var m = this.d.models[key]; ensureOrds(m);
    name = name.trim().replace(/[:{}"]/g, "");
    if (!name || m.fields.some(function (f, i) { return f === name && i !== idx; })) throw new Error("Fields need different names.");
    var old = m.fields[idx]; m.fields[idx] = name;
    m.tmpls.forEach(function (t) { t.q = renameRefs(t.q, old, name); t.a = renameRefs(t.a, old, name); });
    markModel(m); this.touch();
  };
  P.removeField = function (key, idx) {
    var m = this.d.models[key]; ensureOrds(m);
    if (m.fields.length < 2) throw new Error("A note type needs at least one field.");
    m.fields.splice(idx, 1); m.fieldOrds.splice(idx, 1);
    if ((m.sortf || 0) >= m.fields.length) m.sortf = 0;
    var self = this;
    this.d.notes.forEach(function (n) { if (n.mid === key) { n.f.splice(idx, 1); self.dirty.notes[n.k || 0] = 1; } });
    markModel(m); this.touch();
  };
  P.moveField = function (key, from, to) {
    var m = this.d.models[key]; ensureOrds(m);
    if (to < 0 || to >= m.fields.length || from === to) return;
    function mv(/** @type {any[]} */ a) { var x = a.splice(from, 1)[0]; a.splice(to, 0, x); }
    mv(m.fields); mv(m.fieldOrds);
    var self = this;
    this.d.notes.forEach(function (n) { if (n.mid === key) { mv(n.f); self.dirty.notes[n.k || 0] = 1; } });
    markModel(m); this.touch();
  };
  P.addTemplate = function (key, name) {
    var m = this.d.models[key]; ensureOrds(m);
    if (m.cloze) throw new Error("A cloze note type has one template; its cards come from the cloze numbers.");
    var t = { name: name || "Card " + (m.tmpls.length + 1), q: "{{" + m.fields[0] + "}}", a: "{{FrontSide}}\n\n<hr id=answer>\n\n{{" + (m.fields[1] || m.fields[0]) + "}}" };
    m.tmpls.push(t); m.tmplOrds.push(null);
    markModel(m); this.regenerate(key); this.touch();
  };
  P.removeTemplate = function (key, idx) {
    var self = this, m = this.d.models[key]; ensureOrds(m);
    if (m.tmpls.length < 2) throw new Error("A note type needs at least one template.");
    m.tmpls.splice(idx, 1); m.tmplOrds.splice(idx, 1);
    var gone = /** @type {Record<string, any>} */ ({});
    this.d.cards.forEach(function (c) {
      var n = self.note[c.nid]; if (!n || n.mid !== key) return;
      if (c.ord === idx) gone[c.id] = 1; else if (c.ord > idx) { c.ord--; c.dirty = 1; }
    });
    this.d.cards = this.d.cards.filter(function (c) { return !gone[c.id]; });
    markModel(m); this.reindex(); this.touch();
    return Object.keys(gone).length;
  };
  P.moveTemplate = function (key, from, to) {
    var self = this, m = this.d.models[key]; ensureOrds(m);
    if (to < 0 || to >= m.tmpls.length || from === to) return;
    var order = m.tmpls.map(function (_, i) { return i; });
    var x = order.splice(from, 1)[0]; order.splice(to, 0, x);
    var newOf = /** @type {Record<string, any>} */ ({}); order.forEach(function (old, nw) { newOf[old] = nw; });
    m.tmpls = order.map(function (i) { return m.tmpls[i]; }); m.tmplOrds = order.map(function (i) { return m.tmplOrds[i]; });
    this.d.cards.forEach(function (c) { var n = self.note[c.nid]; if (n && n.mid === key && newOf[c.ord] !== c.ord) { c.ord = newOf[c.ord]; c.dirty = 1; } });
    markModel(m); this.touch();
  };
  P.setTemplate = function (key, idx, side, text) {
    var m = this.d.models[key]; if (!m || !m.tmpls[idx]) return;
    if (side === "css") m.css = text; else if (side === "name") m.tmpls[idx].name = text; else m.tmpls[idx][side] = text;
    markModel(m); this.touch();
  };
  P.setSortField = function (key, idx) { var m = this.d.models[key]; m.sortf = idx; markModel(m); this.touch(); };
  // Adds the cards a template change now calls for (as Anki does on save).
  P.regenerate = function (key) {
    var self = this, n = 0;
    this.d.notes.forEach(function (note) {
      if (note.mid !== key) return;
      var have = /** @type {Record<string, any>} */ ({}), cs = self.cardsOf[note.id] || [];
      cs.forEach(function (c) { have[c.ord] = 1; });
      var did = cs[0] ? (cs[0].odid || cs[0].did) : self.d.conf.curDeck;
      self.ords(note).forEach(function (o) { if (!have[o]) { self._newCard(note, o, did); n++; } });
    });
    if (n) this.touch();
    return n;
  };

  // Change note type: fieldMap[newField] = old field index or -1;
  // tmplMap[newTemplate] = old template index or -1 (ignored for cloze).
  P.changeNotetype = function (nids, newKey, fieldMap, tmplMap) {
    var self = this, nm = this.d.models[newKey]; if (!nm) throw new Error("Unknown note type");
    var removed = 0, retype = /** @type {Record<string, any>} */ ({});
    nids.forEach(function (nid) {
      var note = self.note[nid]; if (!note) return;
      var oldKey = note.mid, om = self.d.models[oldKey];
      var f = nm.fields.map(function (_, i) { var o = fieldMap[i]; return o != null && o >= 0 ? (note.f[o] || "") : ""; });
      note.mid = newKey; note.f = f; note.mod = K.nowS(); note.fdirty = 1;
      var cs = self.cardsOf[note.id] || [], keep = /** @type {Record<string, any>} */ ({}), did = cs[0] ? (cs[0].odid || cs[0].did) : self.d.conf.curDeck;
      if (nm.cloze) {
        var valid = /** @type {Record<string, any>} */ ({}); self.ords(note).forEach(function (o) { valid[o] = 1; });
        cs.forEach(function (c) { if (valid[c.ord] && !keep[c.ord]) keep[c.ord] = c; else { c._gone = 1; removed++; } });
      } else {
        cs.forEach(function (c) {
          var to = om && om.cloze ? (c.ord < nm.tmpls.length ? c.ord : -1) : tmplMap.indexOf(c.ord);
          if (to >= 0 && !keep[to]) { c.ord = to; c.dirty = 1; keep[to] = c; } else { c._gone = 1; removed++; }
        });
      }
      self.ords(note).forEach(function (o) { if (!keep[o]) self._newCard(note, o, did); });
      if (note.anki && om && (om.anki || oldKey)) {
        var k = oldKey + ">" + newKey;
        (retype[k] = retype[k] || { from: oldKey, fromAnki: om.anki || null, to: newKey, fields: fieldMap.slice(), tmpls: nm.cloze ? [] : tmplMap.slice(), notes: [] }).notes.push(note.anki);
      }
      self.touch(note);
    });
    this.d.cards = this.d.cards.filter(function (c) { return !c._gone; });
    var list = this.d.sync.retype = this.d.sync.retype || [];
    Object.keys(retype).forEach(function (k) { list.push(retype[k]); });
    this.reindex(); this.touch();
    return { removed: removed };
  };

  // Cards whose template now renders an empty front, or whose cloze number
  // is gone.
  P.emptyCards = function () {
    var self = this, /** @type {number[]} */ out = [];
    this.d.notes.forEach(function (note) {
      if (!self.d.models[note.mid]) return;
      var valid = /** @type {Record<string, any>} */ ({}); self.ords(note).forEach(function (o) { valid[o] = 1; });
      var cs = self.cardsOf[note.id] || [], keepOne = !Object.keys(valid).length;
      cs.forEach(function (c, i) { if (!valid[c.ord] && !(keepOne && i === 0)) out.push(c.id); });
    });
    return out;
  };
  P.deleteCards = function (cids) {
    var self = this, gone = /** @type {Record<string, any>} */ ({}), byNote = /** @type {Record<string, any>} */ ({});
    cids.forEach(function (id) { var c = self.card[id]; if (c) { gone[id] = 1; byNote[c.nid] = 1; if (c.anki) (self.d.sync.deletedCards = self.d.sync.deletedCards || []).push(c.anki); } });
    this.d.cards = this.d.cards.filter(function (c) { return !gone[c.id]; });
    this.reindex();
    Object.keys(byNote).forEach(function (nid) { if (!(self.cardsOf[nid] || []).length) self.deleteNote(+nid, true); else self.touch(self.note[nid]); });
    this.reindex(); this.touch();
  };

  // Check Database: repairs what Anki's would, and says what it did.
  P.checkDatabase = function () {
    var self = this, d = this.d, rep = [];
    var before = d.cards.length;
    d.cards = d.cards.filter(function (c) { return self.note[c.nid]; });
    if (d.cards.length < before) rep.push((before - d.cards.length) + " cards without a note deleted");
    if (!this.deck[1]) { d.decks.push({ id: 1, name: "Default", conf: 1 }); }
    this.reindex();
    var moved = 0, home = 0, fixedF = 0, made = 0, noType = 0, dupIds = 0, seen = /** @type {Record<string, any>} */ ({});
    d.cards.forEach(function (c) {
      if (seen[c.id]) { c.id = K.uid(); dupIds++; } seen[c.id] = 1;
      if (!self.deck[c.did]) { c.did = 1; c.dirty = 1; moved++; }
      if (c.odid && !(self.deck[c.did] || {}).dyn) { self.returnHome(c); home++; }
      if (c.odid && !self.deck[c.odid]) { c.odid = 1; }
      if (c.queue === -3 && c.type == null) c.type = 0;
    });
    d.notes.forEach(function (n) {
      var m = d.models[n.mid];
      if (!m) { n.mid = "basic"; m = d.models.basic; noType++; }
      if (n.f.length !== m.fields.length) {
        var f = n.f.slice(0, m.fields.length);
        if (n.f.length > m.fields.length) f[f.length - 1] += n.f.slice(m.fields.length).join(" ");
        while (f.length < m.fields.length) f.push("");
        n.f = f; n.fdirty = 1; fixedF++;
      }
    });
    this.reindex();
    d.notes.slice().forEach(function (n) {
      if ((self.cardsOf[n.id] || []).length) return;
      var o = self.ords(n);
      if (o.length) { o.forEach(function (x) { self._newCard(n, x, self.d.conf.curDeck || 1); }); made++; }
      else self.deleteNote(n.id, true);
    });
    var maxPos = 0; d.cards.forEach(function (c) { if (c.type === 0) maxPos = Math.max(maxPos, c.due); });
    if ((d.conf.nextPos || 0) <= maxPos) d.conf.nextPos = maxPos + 1;
    if (moved) rep.push(moved + " cards in a missing deck moved to Default");
    if (home) rep.push(home + " cards sent back from a deck that isn't filtered");
    if (fixedF) rep.push(fixedF + " notes with the wrong number of fields fixed");
    if (noType) rep.push(noType + " notes with a missing note type changed to Basic");
    if (made) rep.push(made + " notes without cards given cards");
    if (dupIds) rep.push(dupIds + " duplicate card ids renumbered");
    this.unburyOld(); this.reindex(); this.touch();
    d.notes.forEach(function (n) { self.dirty.notes[n.k || 0] = 1; });
    return rep;
  };

  // ================================================================ filtered decks
  var DYN_ORDERS = /** @type {Record<string, (self: OSRCol) => (a: OSRCard, b: OSRCard) => number>} */ ({
    oldestSeen: function (/** @type {OSRCol} */ self) { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (a.lastReview || 0) - (b.lastReview || 0); }; },
    random: function () { var r = /** @type {Record<string, any>} */ ({}); return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { r[a.id] = r[a.id] || Math.random(); r[b.id] = r[b.id] || Math.random(); return r[a.id] - r[b.id]; }; },
    ivlAsc: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (a.ivl || 0) - (b.ivl || 0); }; },
    ivlDesc: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (b.ivl || 0) - (a.ivl || 0); }; },
    lapses: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (b.lapses || 0) - (a.lapses || 0); }; },
    added: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.nid - b.nid || a.ord - b.ord; }; },
    due: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return Number(a.type === 0) - Number(b.type === 0) || a.due - b.due; }; },
    addedDesc: function () { return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return b.nid - a.nid || a.ord - b.ord; }; },
    rAsc: function (/** @type {OSRCol} */ self) { var R = /** @type {Record<string, any>} */ ({}); function r(/** @type {OSRCard} */ c) { if (!(c.id in R)) { var x = self.retrievability(c); R[c.id] = x == null ? 2 : x; } return R[c.id]; } return function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return r(a) - r(b); }; }
  });
  K.DYN_ORDERS = Object.keys(DYN_ORDERS);
  P.createDyn = function (name, opts) {
    var base = String(name || "Filtered Deck 1").trim(), nm = base, i = 2;
    while (this.deckByName[nm.toLowerCase()]) nm = base.replace(/\s\d+$/, "") + " " + i++;
    var dk = { id: K.uid(), name: nm, conf: 1, dyn: 1, terms: opts.terms || [{ search: "", limit: 100, order: "random" }],
      resched: opts.resched !== false, previewAgain: 60, previewHard: 600, previewGood: 0 };
    this.d.decks.push(dk); this.reindex(); this.touch();
    var n = this.rebuildDyn(dk.id);
    return { did: dk.id, n: n };
  };
  P.rebuildDyn = function (did) {
    var self = this, dk = this.deck[did]; if (!dk || !dk.dyn) return 0;
    this.emptyDyn(did);
    var taken = /** @type {Record<string, any>} */ ({}), pos = 0, t = K.today();
    (dk.terms || []).forEach(function (/** @type {{search?: string, limit?: number, order?: string, [extra: string]: any}} */ term) {
      if (!term || !term.search && term.search !== "") return;
      var list = self.search(term.search || "").filter(function (/** @type {OSRCard} */ c) {
        return !taken[c.id] && !c.odid && c.queue >= 0 && !K.isBuried(c, t) && !(self.deck[c.did] || {}).dyn;
      });
      var ord = DYN_ORDERS[term.order || "due"] || DYN_ORDERS.due;
      list.sort(ord(self));
      list.slice(0, Math.max(1, Math.min(99999, term.limit || 100))).forEach(function (/** @type {OSRCard} */ c) {
        taken[c.id] = 1; c.odid = c.did; c.did = dk.id; c.dynPos = pos++; c.dirty = 1; self.touch(self.note[c.nid]);
      });
    });
    this.touch();
    return pos;
  };

  // ================================================================ FSRS optimizer
  // Review histories as the optimizer sees them: per card, days between
  // reviews and the rating given, from the first learning step on.
  P.trainingSet = function (dids) {
    var self = this, by = /** @type {Record<string, any>} */ ({});
    this.d.revlog.forEach(function (r) {
      if (!r.ease || r.type === 4 || (r.type === 3 && r.ivl === 0)) return;
      (by[r.cid] = by[r.cid] || []).push(r);
    });
    /** @type {any[]} */ var seqs = [], items = 0;
    Object.keys(by).forEach(function (cid) {
      var c = self.card[cid] || self.d.cards.find(function (x) { return String(x.anki) === cid; });
      if (dids && (!c || !dids[c.odid || c.did])) return;
      var list = by[cid].sort(function (/** @type {OSRReview} */ a, /** @type {OSRReview} */ b) { return a.id - b.id; });
      if (list[0].type !== 0) return; // history starts mid-way
      var i, days = list.map(function (/** @type {OSRReview} */ r) { return K.dayKey(r.id); }), dt = [0], rt = [list[0].ease];
      for (i = 1; i < list.length; i++) { dt.push(days[i] - days[i - 1]); rt.push(list[i].ease); if (dt[i] > 0) items++; }
      if (list.length > 1) seqs.push({ cid: +cid, dt: dt, r: rt });
    });
    return { seqs: seqs, items: items };
  };
  var LO = [0.001, 0.001, 0.001, 0.001, 1, 0.001, 0.001, 0.001, 0, 0, 0.001, 0.001, 0.001, 0.001, 0, 0, 1, 0, 0, 0, 0.1];
  var HI = [100, 100, 100, 100, 10, 4, 4, 0.75, 4.5, 0.8, 3.5, 5, 0.25, 0.9, 4, 1, 6, 2, 2, 0.8, 0.8];
  /** @param {any=} collect */ function evaluate(/** @type {number[]} */ w, /** @type {OSRSeq[]} */ seqs, collect) {
    var F = K.fsrs(w), L = 0, N = 0, bins = collect ? /** @type {Record<string, number[]>} */ ({}) : null;
    for (var s = 0; s < seqs.length; s++) {
      var q = seqs[s], mem = F.init(q.r[0]);
      for (var k = 1; k < q.dt.length; k++) {
        var dt = q.dt[k];
        if (dt > 0) {
          var R = F.R(dt, mem.s); R = Math.min(1 - 1e-4, Math.max(1e-4, R));
          var y = q.r[k] > 1 ? 1 : 0;
          L -= y ? Math.log(R) : Math.log(1 - R); N++;
          if (bins) { var b = Math.min(19, Math.floor(R * 20)); var e = bins[b] = bins[b] || [0, 0, 0]; e[0]++; e[1] += R; e[2] += y; }
        }
        mem = F.next(mem, q.r[k], dt);
      }
    }
    var out = /** @type {Record<string, any>} */ ({ loss: N ? L / N : 0, n: N });
    if (bins) {
      var se = 0, tot = 0;
      Object.values(bins).forEach(function (e) { se += e[0] * Math.pow(e[1] / e[0] - e[2] / e[0], 2); tot += e[0]; });
      out.rmse = tot ? Math.sqrt(se / tot) : 0;
    }
    return out;
  }
  K.fsrsEvaluate = function (/** @type {number[]} */ w, /** @type {OSRSeq[]} */ seqs) { return evaluate(K.params(w), seqs, true); };
  // Fits FSRS-6 parameters to the review history (Adam on the log loss,
  // with numerical gradients), a few steps at a time so the page stays
  // responsive. Resolves with { w, before, after }.
  K.fsrsOptimize = function (/** @type {OSRSeq[]} */ seqs, /** @type {number[]} */ w0, /** @type {((done: number) => void) | null | undefined} */ onProgress, /** @type {(() => boolean) | null | undefined} */ isCancelled) {
    var w = K.params(w0), n = 0;
    seqs.forEach(function (/** @type {OSRSeq} */ q) { q.dt.forEach(function (/** @type {number} */ x, /** @type {number} */ i) { if (i && x > 0) n++; }); });
    var u0 = w.map(function (/** @type {number} */ x, /** @type {number} */ i) { return (x - LO[i]) / (HI[i] - LO[i]); }), u = u0.slice();
    var lam = 2 / Math.max(1, n), steps = 120, lr = 0.02, b1 = 0.9, b2 = 0.999, m = u.map(function () { return 0; }), v = m.slice();
    function toW(/** @type {number[]} */ uu) { return uu.map(function (/** @type {number} */ x, /** @type {number} */ i) { return LO[i] + Math.min(1, Math.max(0, x)) * (HI[i] - LO[i]); }); }
    var batchMax = 6000;
    function batch() {
      if (n <= batchMax) return seqs;
      var out = [], got = 0, start = Math.floor(Math.random() * seqs.length);
      for (var i = 0; i < seqs.length && got < batchMax; i++) { var q = seqs[(start + i) % seqs.length]; out.push(q); got += q.dt.length; }
      return out;
    }
    function obj(/** @type {number[]} */ uu, /** @type {OSRSeq[]} */ data) {
      var reg = 0; for (var i = 0; i < uu.length; i++) reg += (uu[i] - u0[i]) * (uu[i] - u0[i]);
      return evaluate(toW(uu), data).loss + lam * reg;
    }
    var before = evaluate(w, seqs, true);
    return new Promise(function (resolve, reject) {
      var it = 0;
      function step() {
        if (isCancelled && isCancelled()) { reject(new Error("cancelled")); return; }
        var t0 = Date.now();
        while (it < steps && Date.now() - t0 < 120) {
          var data = batch(), f0 = obj(u, data), g = [];
          for (var i = 0; i < u.length; i++) {
            // step inwards at the upper bound, or the clamp gives a zero slope and it stalls there
            var h = u[i] + 1e-4 > 1 ? -1e-4 : 1e-4, uu = u.slice(); uu[i] += h;
            g.push((obj(uu, data) - f0) / h);
          }
          it++;
          var lrt = lr * (it > steps * 0.7 ? 0.3 : 1);
          for (i = 0; i < u.length; i++) {
            m[i] = b1 * m[i] + (1 - b1) * g[i]; v[i] = b2 * v[i] + (1 - b2) * g[i] * g[i];
            var mh = m[i] / (1 - Math.pow(b1, it)), vh = v[i] / (1 - Math.pow(b2, it));
            u[i] = Math.min(1, Math.max(0, u[i] - lrt * mh / (Math.sqrt(vh) + 1e-8)));
          }
        }
        if (onProgress) onProgress(it / steps);
        if (it < steps) { setTimeout(step, 0); return; }
        var wNew = toW(u).map(function (/** @type {number} */ x) { return Math.round(x * 10000) / 10000; }), after = evaluate(wNew, seqs, true);
        if (after.loss > before.loss) { wNew = w; after = before; }
        resolve({ w: wNew, before: before, after: after, items: n });
      }
      setTimeout(step, 0);
    });
  };
  // Memory states from the full review history with a preset's parameters;
  // with reschedule, review cards also get the interval those give.
  P.recomputeMemory = function (confId, reschedule) {
    var self = this, cf = this.d.dconf.find(function (x) { return x.id === confId; }); if (!cf) return 0;
    var target = cf.retention, longest = cf.maxIvl;
    var dids = /** @type {Record<string, any>} */ ({}); this.d.decks.forEach(function (/** @type {OSRDeck} */ dk) { if (!dk.dyn && dk.conf === confId) dids[dk.id] = 1; });
    var set = this.trainingSet(dids), F = K.fsrs(cf.w), t = K.today(), n = 0;
    var seqOf = /** @type {Record<string, any>} */ ({}); set.seqs.forEach(function (/** @type {OSRSeq} */ q) { seqOf[q.cid] = q; });
    this.d.cards.forEach(function (/** @type {OSRCard} */ c) {
      if (!dids[c.odid || c.did] || c.type === 0) return;
      var q = seqOf[c.id] || (c.anki && seqOf[c.anki]); if (!q) return;
      var mem = F.init(q.r[0]);
      for (var k = 1; k < q.dt.length; k++) mem = F.next(mem, q.r[k], q.dt[k]);
      c.s = Math.round(mem.s * 10000) / 10000; c.d = Math.round(mem.d * 10000) / 10000; c.dirty = 1; c.manual = 1;
      if (reschedule && c.queue === 2 && c.lastReview) {
        var last = K.dayKey(c.lastReview * 1000), iv = F.ivl(c.s, target, longest);
        c.ivl = iv; c.due = Math.max(t, last + iv);
      }
      self.touch(self.note[c.nid]); n++;
    });
    this._dbd = null;
    return n;
  };

  // Memory states of cards from their merged review logs (sync calls this
  // after pulling another device's reviews), where Anki's own replay can't be
  // used: cards with reviews of their own still waiting to go, and cards Anki
  // keeps no FSRS state for. Only the memory state changes; the schedule stays
  // whichever side Anki kept. Returns how many changed.
  P.replayCards = function (ids) {
    var self = this, n = 0;
    ids.forEach(function (/** @type {number} */ id) {
      var c = self.card[id], l = self.revByCard[id] || [], m;
      if (!c || !c.type || (c.s && !l.some(function (r) { return r.local; }))) return;
      if (!(m = K.replayMemory(l, self.cconf(c).w)) || (c.s === m.s && c.d === m.d)) return;
      c.s = m.s; c.d = m.d;
      if (!((c.lastReview || 0) > m.lastReview)) c.lastReview = m.lastReview;
      self.touch(self.note[c.nid]); n++;
    });
    if (n) this._dbd = null;
    return n;
  };

  // ================================================================ FSRS Helper tools
  function reviewCardsIn(/** @type {OSRCol} */ self, /** @type {OSRDid} */ did) {
    var ids = did ? self.subtreeIds(did) : null;
    return self.d.cards.filter(function (/** @type {OSRCard} */ c) { return c.queue === 2 && (!ids || ids[c.odid || c.did]); });
  }
  // Postpone: move the n due reviews that can best wait (highest recall
  // chance now) a little later, by about a tenth of their interval.
  P.postpone = function (did, n) {
    var self = this, t = K.today();
    var due = reviewCardsIn(this, did).filter(function (/** @type {OSRCard} */ c) { return c.due <= t; });
    due.sort(function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (self.retrievability(b) || 0) - (self.retrievability(a) || 0); });
    var list = due.slice(0, n);
    list.forEach(function (/** @type {OSRCard} */ c) {
      var cf = self.cconf(c), el = K.elapsedDays(c), delay = Math.max(1, Math.round(Math.max(c.ivl, el) * 0.075 + 0.5));
      c.due = t + delay; c.ivl = Math.min(cf.maxIvl || 36500, Math.max(c.ivl, el + delay)); c.dirty = 1; c.manual = 1; c.mod = K.nowS();
      self.touch(self.note[c.nid]);
    });
    this._dbd = null;
    return list.length;
  };
  // Advance: bring forward the n upcoming reviews that lose least by it
  // (lowest recall chance first, as they're closest to their due date).
  P.advance = function (did, n) {
    var self = this, t = K.today();
    var up = reviewCardsIn(this, did).filter(function (/** @type {OSRCard} */ c) { return c.due > t; });
    up.sort(function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return (self.retrievability(a) || 0) - (self.retrievability(b) || 0) || a.due - b.due; });
    var list = up.slice(0, n);
    list.forEach(function (/** @type {OSRCard} */ c) { c.due = t; c.dirty = 1; c.manual = 1; c.mod = K.nowS(); self.touch(self.note[c.nid]); });
    this._dbd = null;
    return list.length;
  };
  // Disperse siblings: cards of one note due on the same day are spread
  // within each card's fuzz range so they come up on different days.
  P.disperseSiblings = function (did) {
    var self = this, t = K.today(), moved = 0, byNote = /** @type {Record<string, any>} */ ({});
    reviewCardsIn(this, did).forEach(function (/** @type {OSRCard} */ c) { (byNote[c.nid] = byNote[c.nid] || []).push(c); });
    Object.keys(byNote).forEach(function (nid) {
      var cs = byNote[nid]; if (cs.length < 2) return;
      cs.sort(function (/** @type {OSRCard} */ a, /** @type {OSRCard} */ b) { return a.due - b.due; });
      var used = /** @type {Record<string, any>} */ ({});
      cs.forEach(function (/** @type {OSRCard} */ c) {
        if (!used[c.due] && !used[c.due - 1] && !used[c.due + 1]) { used[c.due] = 1; return; }
        var last = c.lastReview ? K.dayKey(c.lastReview * 1000) : c.due - c.ivl;
        var r = K.fuzzRange(c.ivl, 2, self.cconf(c).maxIvl || 36500), best = null;
        for (var iv = r[0]; iv <= r[1]; iv++) {
          var day = last + iv; if (day < t) continue;
          if (used[day] || used[day - 1] || used[day + 1]) continue;
          if (best == null || Math.abs(day - c.due) < Math.abs(best - c.due)) best = day;
        }
        if (best != null && best !== c.due) { c.ivl = best - last; c.due = best; c.dirty = 1; c.manual = 1; self.touch(self.note[c.nid]); moved++; }
        used[c.due] = 1;
      });
    });
    this._dbd = null;
    return moved;
  };
  // Minutes the cards due now would take, from this collection's pace.
  P.timeEstimate = function (counts) {
    var times = this.d.revlog.slice(-500).map(function (r) { return r.time || 0; }).filter(function (x) { return x > 0; });
    var per = times.length ? times.reduce(function (a, b) { return a + b; }, 0) / times.length / 1000 : 10;
    var n = (counts.review || 0) + (counts.learn || 0) * 1.5 + (counts.new || 0) * 3;
    return Math.round(n * per / 60);
  };

  void esc; void DAY;
})(typeof window !== "undefined" ? window : globalThis);
