/* Socratic Review — what Anki's card webview adds to a rendered card:
   maths (\( \) and \[ \], turned into MathML the browser draws, with a
   small \ce for chemistry), image occlusion masks, the type-the-answer
   box, and text-to-speech. Runs in the host page on any view's DOM. */
(function (G) {
  "use strict";
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  // ================================================================ TeX → MathML
  var GREEK = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ",
    iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ",
    varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω" };
  var SYM = { times: "×", cdot: "⋅", pm: "±", mp: "∓", div: "÷", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
    equiv: "≡", sim: "∼", simeq: "≃", propto: "∝", infty: "∞", partial: "∂", nabla: "∇", "in": "∈", notin: "∉", ni: "∋",
    subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇", cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅", forall: "∀",
    exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨", to: "→", rightarrow: "→", leftarrow: "←",
    gets: "←", leftrightarrow: "↔", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", implies: "⟹", iff: "⟺", mapsto: "↦",
    longrightarrow: "⟶", longleftarrow: "⟵", uparrow: "↑", downarrow: "↓", rightleftharpoons: "⇌", cdots: "⋯", ldots: "…", dots: "…",
    vdots: "⋮", ddots: "⋱", circ: "∘", bullet: "∙", star: "⋆", ast: "∗", oplus: "⊕", otimes: "⊗", perp: "⊥", parallel: "∥",
    angle: "∠", triangle: "△", degree: "°", prime: "′", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ", aleph: "ℵ", mid: "∣", ll: "≪",
    gg: "≫", cong: "≅", therefore: "∴", because: "∵", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    setminus: "∖", backslash: "\\", lbrace: "{", rbrace: "}", vert: "|", Vert: "‖", "|": "‖", "{": "{", "}": "}", "%": "%",
    "$": "$", "#": "#", "&": "&", "_": "_", checkmark: "✓", dagger: "†", top: "⊤", bot: "⊥", models: "⊨", vdash: "⊢",
    leftharpoonup: "↼", rightharpoonup: "⇀", nearrow: "↗", searrow: "↘", sharp: "♯", flat: "♭", natural: "♮", deg: "°",
    lvert: "|", rvert: "|", lVert: "‖", rVert: "‖", leftrightharpoons: "⇋", rightleftarrows: "⇄", longleftrightarrow: "⟷",
    Longrightarrow: "⟹", Longleftarrow: "⟸", Longleftrightarrow: "⟺", hookrightarrow: "↪", leadsto: "⇝", nleq: "≰", ngeq: "≱",
    lesssim: "≲", gtrsim: "≳", leqslant: "⩽", geqslant: "⩾", prec: "≺", succ: "≻", sqsubseteq: "⊑", nsubseteq: "⊈", complement: "∁",
    triangleq: "≜", coloneqq: "≔", doteq: "≐", asymp: "≍", bowtie: "⋈", diamond: "⋄", square: "□", blacksquare: "■", Box: "□",
    lozenge: "◊", bigstar: "★", clubsuit: "♣", diamondsuit: "♢", heartsuit: "♡", spadesuit: "♠", wp: "℘", mho: "℧", eth: "ð",
    imath: "ı", jmath: "ȷ", cdotp: "⋅", colon: ":", surd: "√", amalg: "⨿", uplus: "⊎", sqcup: "⊔", sqcap: "⊓", wr: "≀",
    bigvee: "⋁", bigwedge: "⋀", lll: "⋘", ggg: "⋙", nexists: "∄", varpropto: "∝", smallsetminus: "∖", upharpoonright: "↾",
    downharpoonright: "⇂", updownarrow: "↕", Uparrow: "⇑", Downarrow: "⇓", textdegree: "°", euro: "€", pounds: "£" };
  var SPACE = { ",": "0.17em", ":": "0.22em", ";": "0.28em", " ": "0.25em", quad: "1em", qquad: "2em", "!": "-0.17em", enspace: "0.5em" };
  var BIG = { sum: ["∑", 1], prod: ["∏", 1], coprod: ["∐", 1], bigcup: ["⋃", 1], bigcap: ["⋂", 1], bigoplus: ["⨁", 1], bigotimes: ["⨂", 1],
    "int": ["∫", 0], iint: ["∬", 0], iiint: ["∭", 0], oint: ["∮", 0] };
  var FUNCS = "sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det gcd deg dim ker arg hom Pr mod";
  var LIMFUNCS = "lim liminf limsup max min sup inf argmax argmin";
  // siunitx unit macros, for \SI \si \qty \unit \ang
  var UNITS = { metre: "m", meter: "m", second: "s", kilogram: "kg", gram: "g", mole: "mol", kelvin: "K", ampere: "A", candela: "cd",
    joule: "J", newton: "N", watt: "W", pascal: "Pa", litre: "L", liter: "L", hertz: "Hz", volt: "V", coulomb: "C", ohm: "Ω",
    farad: "F", henry: "H", tesla: "T", weber: "Wb", siemens: "S", becquerel: "Bq", gray: "Gy", sievert: "Sv", lumen: "lm", lux: "lx",
    electronvolt: "eV", minute: "min", hour: "h", day: "d", degree: "°", degreeCelsius: "°C", celsius: "°C", percent: "%", bar: "bar",
    dalton: "Da", atomicmassunit: "u", angstrom: "Å", molar: "M", decibel: "dB", radian: "rad", steradian: "sr", katal: "kat",
    yotta: "Y", zetta: "Z", exa: "E", peta: "P", tera: "T", giga: "G", mega: "M", kilo: "k", hecto: "h", deca: "da", deci: "d",
    centi: "c", milli: "m", micro: "μ", nano: "n", pico: "p", femto: "f", atto: "a" };
  function siUnit(u) {
    if (u.indexOf("\\") < 0) return u.replace(/\s*([*.~])\s*/g, "⋅").replace(/\^\{?(-?\d+)\}?/g, function (a, n) { return "^" + n; });
    var out = [], per = false;
    u.replace(/\\([a-zA-Z]+)(?:\{([^}]*)\})?|([^\\\s])/g, function (all, c, arg, ch) {
      if (ch) { out.push({ t: ch }); return all; }
      if (c === "per") { per = true; return all; }
      if (c === "squared" || c === "square") { var l = out[out.length - 1]; if (l) l.p = (l.p || 1) * 2; return all; }
      if (c === "cubed" || c === "cubic") { var l3 = out[out.length - 1]; if (l3) l3.p = (l3.p || 1) * 3; return all; }
      if (c === "tothe" && out.length) { out[out.length - 1].p = +arg || 1; return all; }
      var sym = UNITS[c] != null ? UNITS[c] : c;
      var prev = out[out.length - 1];
      if (prev && prev.prefix) { prev.t += sym; prev.prefix = false; prev.neg = prev.neg || per; per = false; return all; }
      out.push({ t: sym, prefix: /^(yotta|zetta|exa|peta|tera|giga|mega|kilo|hecto|deca|deci|centi|milli|micro|nano|pico|femto|atto)$/.test(c), neg: per });
      if (!out[out.length - 1].prefix) per = false;
      return all;
    });
    return out.map(function (x) { var p = (x.p || 1) * (x.neg ? -1 : 1); return x.t + (p !== 1 ? "^{" + p + "}" : ""); }).join("\\,");
  }
  function siTex(u) { return siUnit(u).split("\\,").map(function (p) { return p.replace(/^([^^]+)/, "\\mathrm{$1}"); }).join("\\,"); }
  var ACC = { hat: "^", widehat: "^", bar: "‾", overline: "‾", vec: "→", overrightarrow: "→", dot: "˙", ddot: "¨", tilde: "~", widetilde: "~", check: "ˇ", breve: "˘", acute: "´", grave: "`" };
  var IGNORE = "displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits left. right. middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr label nonumber notag allowbreak newline centering normalsize small large Large LARGE huge Huge tiny footnotesize scriptsize";
  function letters(t, base, skip, lower) {
    return Array.from(t).map(function (ch) {
      if (skip[ch]) return skip[ch];
      var c = ch.charCodeAt(0);
      if (c >= 65 && c <= 90) return String.fromCodePoint(base + c - 65);
      if (c >= 97 && c <= 122 && lower) return String.fromCodePoint(lower + c - 97);
      return ch;
    }).join("");
  }
  var BB = { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" }, CAL = { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ", e: "ℯ", g: "ℊ", o: "ℴ" },
    FRAK = { C: "ℭ", H: "ℌ", I: "ℑ", R: "ℜ", Z: "ℨ" };
  // Splits a table body at & or \\, outside braces and nested environments.
  function splitTop(t, sep) {
    var out = [], depth = 0, cur = "", i = 0;
    while (i < t.length) {
      if (t.startsWith("\\begin{", i)) depth++;
      else if (t.startsWith("\\end{", i)) depth--;
      var ch = t[i];
      if (ch === "\\" && !t.startsWith(sep, i)) { cur += ch + (t[i + 1] || ""); i += 2; continue; }
      if (ch === "{") depth++; else if (ch === "}") depth--;
      if (depth === 0 && t.startsWith(sep, i)) { out.push(cur); cur = ""; i += sep.length; continue; }
      cur += ch; i++;
    }
    out.push(cur);
    return out;
  }

  function tex(src) {
    var s = src, i = 0;
    function ws() { while (i < s.length && /\s/.test(s[i])) i++; }
    function cmd() { i++; if (/[a-zA-Z]/.test(s[i] || "")) { var st = i; while (i < s.length && /[a-zA-Z]/.test(s[i])) i++; return s.slice(st, i); } return s[i++] || ""; }
    function row(list) { return list.length === 1 ? list[0] : "<mrow>" + list.join("") + "</mrow>"; }
    function raw() {
      ws();
      if (s[i] !== "{") { if (s[i] === "\\") { var st0 = i; cmd(); return s.slice(st0, i); } return s[i++] || ""; }
      var d = 0, st = i + 1;
      for (; i < s.length; i++) { if (s[i] === "\\") { i++; continue; } if (s[i] === "{") d++; else if (s[i] === "}" && --d === 0) { i++; return s.slice(st, i - 1); } }
      return s.slice(st);
    }
    function opt() {
      ws(); if (s[i] !== "[") return null;
      var st = ++i, d = 0;
      while (i < s.length && !(s[i] === "]" && !d)) { if (s[i] === "{") d++; else if (s[i] === "}") d--; i++; }
      var t = s.slice(st, i); i++; return t;
    }
    function group() { ws(); if (s[i] === "{") { i++; var r = seq("}"); i++; return row(r); } return atom(); }
    function delim() {
      ws(); var ch = s[i];
      if (ch === "\\") { var c = cmd(); return c === "{" ? "{" : c === "}" ? "}" : SYM[c] || (c === "|" ? "‖" : ""); }
      i++; return ch === "." ? "" : ch;
    }
    function seq(end) {
      var out = [];
      while (i < s.length) {
        ws(); if (i >= s.length) break;
        if (end && s[i] === end) break;
        if (end === "R" && s.startsWith("\\right", i)) break;
        if (s[i] === "^" || s[i] === "_") { scripts(out); continue; }
        if (/^\\(over|choose|atop)(?![a-zA-Z])/.test(s.slice(i, i + 8))) {
          var kind = cmd(), num = row(out), den = row(seq(end));
          var fr = kind === "over" ? "<mfrac>" + num + den + "</mfrac>" : '<mfrac linethickness="0">' + num + den + "</mfrac>";
          return [kind === "choose" ? "<mrow><mo>(</mo>" + fr + "<mo>)</mo></mrow>" : fr];
        }
        if (s[i] === "'") { i++; var b = out.length ? out.pop() : "<mrow></mrow>"; out.push("<msup>" + b + "<mo>′</mo></msup>"); continue; }
        var a = atom(); if (a) out.push(a);
      }
      return out;
    }
    function scripts(out) {
      var base = out.length ? out.pop() : "<mrow></mrow>", sub = null, sup = null;
      while (i < s.length && (s[i] === "^" || s[i] === "_")) { var k = s[i++], g = group(); if (k === "^") sup = g; else sub = g; ws(); }
      var lim = base.indexOf('data-lim="1"') >= 0;
      var tag = lim ? (sub && sup ? "munderover" : sub ? "munder" : "mover") : (sub && sup ? "msubsup" : sub ? "msub" : "msup");
      out.push("<" + tag + ">" + base + (sub || "") + (sup || "") + "</" + tag + ">");
    }
    function env(name) {
      var endTag = "\\end{" + name + "}", d = 0, st = i, j = i;
      for (; j < s.length; j++) {
        if (s.startsWith("\\begin{", j)) d++;
        else if (s.startsWith("\\end{", j)) { if (!d && s.startsWith(endTag, j)) break; d--; }
      }
      var body = s.slice(st, j); i = Math.min(s.length, j + endTag.length);
      if (name === "array") body = body.replace(/^\s*\{[^}]*\}/, "");
      var rows = splitTop(body, "\\\\").filter(function (r, k, all) { return r.trim() || k < all.length - 1; });
      var align = /^(aligned|align\*?|split|gathered|eqnarray\*?)$/.test(name);
      var tbl = "<mtable" + (align ? ' columnalign="right left" columnspacing="0"' : name === "cases" ? ' columnalign="left left"' : "") + ">" +
        rows.map(function (r) { return "<mtr>" + splitTop(r, "&").map(function (c) { return "<mtd>" + inner(c) + "</mtd>"; }).join("") + "</mtr>"; }).join("") + "</mtable>";
      var F = { pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""] }[name];
      return F ? '<mrow><mo fence="true" stretchy="true" symmetric="true">' + esc(F[0]) + "</mo>" + tbl + (F[1] ? '<mo fence="true" stretchy="true" symmetric="true">' + esc(F[1]) + "</mo>" : "") + "</mrow>" : tbl;
    }
    function atom() {
      ws(); var ch = s[i]; if (ch == null) return "";
      if (ch === "{") { i++; var r = seq("}"); i++; return row(r); }
      if (ch === "}") { i++; return ""; }
      if (ch === "&") { i++; return ""; }
      if (ch === "\\") {
        if (s[i + 1] === "\\") { i += 2; return "<mspace linebreak=\"newline\"></mspace>"; }
        var c = cmd();
        if (c === "frac" || c === "dfrac" || c === "tfrac" || c === "cfrac") return "<mfrac>" + group() + group() + "</mfrac>";
        if (c === "binom" || c === "dbinom" || c === "tbinom") return '<mrow><mo>(</mo><mfrac linethickness="0">' + group() + group() + "</mfrac><mo>)</mo></mrow>";
        if (c === "sqrt") { var n = opt(), b = group(); return n != null ? "<mroot>" + b + inner(n) + "</mroot>" : "<msqrt>" + b + "</msqrt>"; }
        if (/^(text|textrm|mbox|textnormal|textsf|texttt|hbox)$/.test(c)) return "<mtext>" + esc(raw().replace(/\\(.)/g, "$1")) + "</mtext>";
        if (c === "textbf") return '<mtext style="font-weight:bold">' + esc(raw()) + "</mtext>";
        if (c === "textit" || c === "emph") return '<mtext style="font-style:italic">' + esc(raw()) + "</mtext>";
        if (c === "mathrm" || c === "operatorname" || c === "mathsf" || c === "mathtt") return '<mi mathvariant="normal">' + esc(raw().replace(/\\,/g, " ").replace(/\\/g, "")) + "</mi>";
        if (c === "mathbf" || c === "boldsymbol" || c === "bm") return '<mrow style="font-weight:bold">' + group() + "</mrow>";
        if (c === "mathit") return group();
        if (c === "mathbb") return '<mi mathvariant="normal">' + letters(raw(), 0x1D538, BB, 0x1D552) + "</mi>";
        if (c === "mathcal" || c === "mathscr") return '<mi mathvariant="normal">' + letters(raw(), 0x1D49C, CAL, 0x1D4B6) + "</mi>";
        if (c === "mathfrak") return '<mi mathvariant="normal">' + letters(raw(), 0x1D504, FRAK, 0x1D51E) + "</mi>";
        if (c === "boxed" || c === "fbox") return '<mrow style="border:1px solid currentColor;padding:0.15em 0.3em">' + (c === "fbox" ? "<mtext>" + esc(raw()) + "</mtext>" : group()) + "</mrow>";
        if (/^(cancel|bcancel|xcancel|sout)$/.test(c)) return '<mrow style="background:linear-gradient(to top right,transparent calc(50% - 0.6px),currentColor calc(50% - 0.6px),currentColor calc(50% + 0.6px),transparent calc(50% + 0.6px))">' + group() + "</mrow>";
        if (c === "cancelto") { var ct = group(), cb = group(); return '<msup><mrow style="background:linear-gradient(to top right,transparent calc(50% - 0.6px),currentColor calc(50% - 0.6px),currentColor calc(50% + 0.6px),transparent calc(50% + 0.6px))">' + cb + "</mrow>" + ct + "</msup>"; }
        if (c === "phantom" || c === "hphantom" || c === "vphantom") return "<mphantom>" + group() + "</mphantom>";
        if (c === "hspace" || c === "kern" || c === "mkern" || c === "hskip") { var len = c === "hspace" ? raw() : (/^\s*-?[\d.]+\s*[a-z]{2}/.exec(s.slice(i)) || [""])[0]; if (c !== "hspace") i += len.length; len = len.trim().replace(/mu$/, "em"); return /^-?[\d.]+\s*(em|ex|pt|px|mm|cm|in)$/.test(len) ? '<mspace width="' + len.replace(/\s+/g, "") + '"></mspace>' : ""; }
        if (c === "tag") { var tg = raw(); return '<mspace width="2em"></mspace><mtext>(' + esc(tg) + ")</mtext>"; }
        if (c === "SI" || c === "qty" || c === "SIrange") { opt(); var nv = raw(); if (c === "SIrange") { var nv2 = raw(); nv = nv + "\\text{ to }" + nv2; } var uv = raw(); return "<mrow>" + inner(nv.replace(/e(-?\d+)/i, "\\times 10^{$1}")) + '<mspace width="0.17em"></mspace>' + '<mrow class="osr-unit">' + inner(siTex(uv)) + "</mrow></mrow>"; }
        if (c === "si" || c === "unit") { opt(); return inner(siTex(raw())); }
        if (c === "num") { opt(); return inner(raw().replace(/e(-?\d+)/i, "\\times 10^{$1}")); }
        if (c === "ang") { opt(); return inner(raw() + "^\\circ"); }
        if (c === "left") { var l = delim(), body = seq("R"); var rr = ""; if (s.startsWith("\\right", i)) { i += 6; rr = delim(); } return "<mrow>" + (l ? '<mo fence="true" stretchy="true">' + esc(l) + "</mo>" : "") + body.join("") + (rr ? '<mo fence="true" stretchy="true">' + esc(rr) + "</mo>" : "") + "</mrow>"; }
        if (c === "right") { delim(); return ""; }
        if (/^(big|Big|bigg|Bigg)[lrm]?$/.test(c)) { var dl = delim(); return dl ? '<mo stretchy="false" style="font-size:' + ({ big: 1.2, Big: 1.6, bigg: 2, Bigg: 2.4 }[c.replace(/[lrm]$/, "")]) + 'em">' + esc(dl) + "</mo>" : ""; }
        if (c === "begin") { var nm = raw(); return env(nm); }
        if (c === "end") { raw(); return ""; }
        if (ACC[c]) return '<mover accent="true">' + group() + "<mo>" + ACC[c] + "</mo></mover>";
        if (c === "underline") return '<munder accentunder="true">' + group() + "<mo>_</mo></munder>";
        if (c === "overbrace") return '<mover accent="true">' + group() + "<mo>⏞</mo></mover>";
        if (c === "underbrace") return '<munder accentunder="true">' + group() + "<mo>⏟</mo></munder>";
        if (c === "ce") return ce(raw());
        if (c === "pu") return "<mtext>" + esc(raw()) + "</mtext>";
        if (c === "color" || c === "textcolor") { var col = raw(); var tc = c === "textcolor" ? group() : ""; return /^[#a-zA-Z0-9]+$/.test(col) ? '<mrow style="color:' + col + '">' + tc + "</mrow>" : tc; }
        if (c === "not") { var nx = atom(); return "<mrow>" + nx.replace(/<mo>(.)<\/mo>/, "<mo>$1̸</mo>") + "</mrow>"; }
        if (c === "stackrel" || c === "overset") { var top = group(), base = group(); return "<mover>" + base + top + "</mover>"; }
        if (c === "underset") { var under = group(), b2 = group(); return "<munder>" + b2 + under + "</munder>"; }
        if (/^x(right|left|leftright)arrow$|^xrightleftharpoons$|^xLeftrightarrow$|^xRightarrow$/.test(c)) { var below = opt(), lab = group(); var ar = { xrightarrow: "⟶", xleftarrow: "⟵", xleftrightarrow: "⟷", xrightleftharpoons: "⇌", xLeftrightarrow: "⟺", xRightarrow: "⟹" }[c]; return below != null ? "<munderover><mo stretchy=\"true\">" + ar + "</mo>" + inner(below) + lab + "</munderover>" : "<mover><mo stretchy=\"true\">" + ar + "</mo>" + lab + "</mover>"; }
        if (GREEK[c]) return /^[A-Z]/.test(c) ? '<mi mathvariant="normal">' + GREEK[c] + "</mi>" : "<mi>" + GREEK[c] + "</mi>";
        if (SPACE[c]) return '<mspace width="' + SPACE[c] + '"></mspace>';
        if (BIG[c]) return BIG[c][1] ? '<mo data-lim="1" largeop="true" movablelimits="true">' + BIG[c][0] + "</mo>" : '<mo largeop="true">' + BIG[c][0] + "</mo>";
        if (LIMFUNCS.split(" ").indexOf(c) >= 0) return '<mi data-lim="1" mathvariant="normal">' + (c === "liminf" ? "lim inf" : c === "limsup" ? "lim sup" : c) + "</mi>";
        if (FUNCS.split(" ").indexOf(c) >= 0) return "<mi>" + c + "</mi><mo>⁡</mo>";
        if (SYM[c] != null) return "<mo>" + esc(SYM[c]) + "</mo>";
        if (IGNORE.split(" ").indexOf(c) >= 0) return "";
        return '<merror><mtext>\\' + esc(c) + "</mtext></merror>";
      }
      i++;
      if (/[0-9]/.test(ch)) { var st = i - 1; while (i < s.length && /[0-9.]/.test(s[i])) i++; return "<mn>" + s.slice(st, i) + "</mn>"; }
      if (/[a-zA-Z]/.test(ch)) return "<mi>" + ch + "</mi>";
      if (ch === "~") return '<mspace width="0.33em"></mspace>';
      if (ch === "-") return "<mo>−</mo>";
      if (/[Ͱ-ϿЀ-ӿ]/.test(ch)) return "<mi>" + ch + "</mi>";
      return "<mo>" + esc(ch) + "</mo>";
    }
    function inner(t) { var save = [s, i]; s = t; i = 0; var r = row(seq()); s = save[0]; i = save[1]; return r; }
    return row(seq());
  }
  // \ce{…}: formulas with subscripts, charges, states and reaction arrows.
  function ce(t) {
    var out = [], i = 0, m;
    function charge(sup) {
      var last = out.pop() || "<mrow></mrow>";
      if (/^<msub>/.test(last)) out.push(last.replace(/^<msub>/, "<msubsup>").replace(/<\/msub>$/, "<mo>" + esc(sup) + "</mo></msubsup>"));
      else out.push("<msup>" + last + "<mo>" + esc(sup) + "</mo></msup>");
    }
    while (i < t.length) {
      var r = t.slice(i);
      if ((m = /^\s+/.exec(r))) { i += m[0].length; continue; }
      if ((m = /^(<=>>|<<=>|<=>|<->|->|<-|=)(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?/.exec(r))) {
        var arw = "<mo stretchy=\"true\">" + { "<=>>": "⇌", "<<=>": "⇌", "<=>": "⇌", "<->": "↔", "->": "→", "<-": "←", "=": "=" }[m[1]] + "</mo>";
        function lbl(x) { return /\\|\$/.test(x) ? tex(x.replace(/\$/g, "")) : /^[a-z\s,.]*$/i.test(x) && !/[A-Z][a-z]?\d/.test(x) ? "<mtext>" + esc(x) + "</mtext>" : ce(x); }
        if (m[2] != null && m[3] != null) arw = "<munderover>" + arw + lbl(m[3]) + lbl(m[2]) + "</munderover>";
        else if (m[2] != null) arw = "<mover>" + arw + lbl(m[2]) + "</mover>";
        out.push(arw); i += m[0].length; continue;
      }
      if ((m = /^\^\{(\d+)\}_\{(\d+)\}([A-Z][a-z]?)/.exec(r)) || (m = /^\^(\d+)_(\d+)([A-Z][a-z]?)/.exec(r))) { out.push("<mmultiscripts><mi mathvariant=\"normal\">" + m[3] + "</mi><mprescripts></mprescripts><mn>" + m[2] + "</mn><mn>" + m[1] + "</mn></mmultiscripts>"); i += m[0].length; continue; }
      if ((m = /^[.*·](?=\s*\d*[A-Z])/.exec(r))) { out.push("<mo>⋅</mo>"); i += m[0].length; continue; }
      if ((m = /^\\([a-zA-Z]+)/.exec(r))) { out.push(tex(m[0])); i += m[0].length; continue; }
      if ((m = /^\^\{?([0-9]*[+-]?)\}?/.exec(r))) { charge(m[1].replace("-", "−")); i += m[0].length; continue; }
      if ((m = /^_\{?([0-9a-z]+)\}?/.exec(r))) { var lb = out.pop() || "<mrow></mrow>"; out.push("<msub>" + lb + "<mn>" + esc(m[1]) + "</mn></msub>"); i += m[0].length; continue; }
      if ((m = /^\((s|l|g|aq)\)/.exec(r))) { out.push("<mtext>(" + m[1] + ")</mtext>"); i += m[0].length; continue; }
      if ((m = /^([A-Z][a-z]?)(\d*)/.exec(r))) {
        var el = '<mi mathvariant="normal">' + m[1] + "</mi>";
        out.push(m[2] ? "<msub>" + el + "<mn>" + m[2] + "</mn></msub>" : el); i += m[0].length;
        if ((m = /^([+-])(?=\s|$|\))/.exec(t.slice(i))) && out.length) { charge(m[1] === "-" ? "−" : "+"); i += 1; }
        continue;
      }
      if ((m = /^\)(\d+)/.exec(r))) { out.push("<msub><mo>)</mo><mn>" + m[1] + "</mn></msub>"); i += m[0].length; continue; }
      if ((m = /^\d+/.exec(r))) { out.push("<mn>" + m[0] + "</mn>"); i += m[0].length; continue; }
      if (r[0] === "+") { out.push("<mo>+</mo>"); i++; continue; }
      out.push("<mo>" + esc(r[0]) + "</mo>"); i++;
    }
    return "<mrow>" + out.join("") + "</mrow>";
  }
  function decode(h) {
    return h.replace(/<br\s*\/?>/gi, " ").replace(/<\/?[a-zA-Z][^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  }
  function texToMathml(src, display) {
    try { return '<math class="osr-math" display="' + (display ? "block" : "inline") + '">' + tex(decode(src)) + "</math>"; }
    catch (e) { return null; }
  }
  // Every \( \) and \[ \] in some card HTML, as MathML; also Anki's
  // [$] [$$] [latex] tags, which Anki itself draws as pictures.
  function mathify(html) {
    if (!/\\\(|\\\[|\[\$|\[latex\]/i.test(html)) return html;
    function one(src, display, all) { var m = texToMathml(src, display); return m == null ? all : m; }
    return html.replace(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\[\$\$\]([\s\S]*?)\[\/\$\$\]|\[\$\]([\s\S]*?)\[\/\$\]|\[latex\]([\s\S]*?)\[\/latex\]/gi,
      function (all, d, inl, ad, ai, lx) {
        if (d != null) return one(d, true, all);
        if (inl != null) return one(inl, false, all);
        if (ad != null) return one(ad, true, all);
        if (ai != null) return one(ai, false, all);
        // [latex]: a small LaTeX document; draw its maths, keep its words
        var body = lx.replace(/^[\s\S]*?\\begin\{document\}|\\end\{document\}[\s\S]*$/g, "");
        return body.replace(/\$\$([\s\S]+?)\$\$|\$([^$]+?)\$|\\begin\{(equation\*?|align\*?|gather\*?|displaymath)\}([\s\S]*?)\\end\{\3\}|\\begin\{(\w*matrix|cases|array)\}[\s\S]*?\\end\{\5\}/g,
          function (all2, dd, ii, en, eb) {
            if (dd != null) return one(dd, true, all2);
            if (ii != null) return one(ii, false, all2);
            if (en != null) return one(/^align/.test(en) ? "\\begin{aligned}" + eb + "\\end{aligned}" : eb, true, all2);
            return one(all2, true, all2);
          }).replace(/\\(textbf|textit|emph)\{([^{}]*)\}/g, function (z, c, t) { return c === "textbf" ? "<b>" + t + "</b>" : "<i>" + t + "</i>"; })
          .replace(/\\\\(\s*)/g, "<br>").replace(/\\(?:newline|par)\b/g, "<br>");
      });
  }
  // Plain text someone typed or an AI wrote (already HTML-escaped): the
  // card forms above plus Markdown-style $…$ and $$…$$. A $ only opens
  // maths when text follows it at once and closes before a non-digit, so
  // "$5 and $10" stays money.
  function mathText(h) {
    if (h.indexOf("$") < 0 && h.indexOf("\\") < 0 && h.indexOf("[latex]") < 0) return h;
    var keep = [];
    function hold(x) { keep.push(x); return "\u0000" + (keep.length - 1) + "\u0000"; }
    h = h.replace(/\$\$([\s\S]+?)\$\$/g, function (all, t) { var m = texToMathml(t, true); return m == null ? all : hold(m); });
    h = mathify(h).replace(/<math[\s\S]*?<\/math>/g, hold);
    h = h.replace(/(^|[^\\$\w])\$(?=\S)([^$\n]*?[^\s\\$])\$(?![\d$])/g, function (all, pre, t) {
      if (/^\d+([.,]\d+)?$/.test(t)) return all;
      var m = texToMathml(t, false); return m == null ? all : pre + hold(m);
    });
    return { html: h, keep: keep };
  }
  function restore(r) { return typeof r === "string" ? r : r.html.replace(/\u0000(\d+)\u0000/g, function (a, n) { return r.keep[+n]; }); }

  // ================================================================ image occlusion
  function num(v) { var x = parseFloat(v); return isFinite(x) ? x : 0; }
  function drawIO(root, side) {
    var box = root.querySelector("#image-occlusion-container"); if (!box) return;
    var img = box.querySelector("img"); if (!img) return;
    var shapes = Array.prototype.slice.call(root.querySelectorAll("[data-shape]"));
    var cv = box.querySelector("canvas"); if (cv) cv.style.display = "none";
    box.classList.add("osr-io");
    var css = (root.ownerDocument.defaultView || window).getComputedStyle(cv || box);
    function v(name, fb) { var x = css.getPropertyValue(name).trim(); return x || fb; }
    var colors = {
      inactive: v("--inactive-shape-color", "#ffeba2"), active: v("--active-shape-color", "#ff8e8e"),
      inactiveBorder: v("--inactive-shape-border", "1px #212121"), activeBorder: v("--active-shape-border", "1px #212121"),
      highlight: v("--highlight-shape-color", "#ff8e8e00"), highlightBorder: v("--highlight-shape-border", "1px #ff8e8e")
    };
    function border(spec) { var p = spec.split(/\s+/); return { w: parseFloat(p[0]) || 1, c: p[1] || "#212121" }; }
    function draw() {
      var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
      if (!W || !H) return;
      var old = box.querySelector("svg.osr-io-masks"); if (old) old.remove();
      var parts = [];
      shapes.forEach(function (el) {
        var d = el.dataset, cls = el.className, active = /\bcloze\b/.test(cls) && !/inactive/.test(cls), hl = /cloze-highlight/.test(cls);
        var hideAll = d.oi === "1";
        var shown = d.shape === "text" || active || (!hl && !active && hideAll) || hl;
        if (!shown) return;
        var keys = ["left", "top", "width", "height", "rx", "ry"], frac = keys.every(function (k) { return d[k] == null || num(d[k]) <= 1; });
        var sx = frac ? W : 1, sy = frac ? H : 1;
        var fill = hl ? colors.highlight : active ? colors.active : colors.inactive, b = border(hl ? colors.highlightBorder : active ? colors.activeBorder : colors.inactiveBorder);
        var common = ' fill="' + esc(fill) + '" stroke="' + esc(b.c) + '" stroke-width="' + b.w * Math.max(W, H) / 600 + '"';
        var left = num(d.left) * sx, top = num(d.top) * sy, rot = d.angle ? ' transform="rotate(' + num(d.angle) + " " + left + " " + top + ')"' : "";
        if (d.shape === "rect") parts.push('<rect x="' + left + '" y="' + top + '" width="' + num(d.width) * sx + '" height="' + num(d.height) * sy + '"' + common + rot + "/>");
        else if (d.shape === "ellipse") { var rx = num(d.rx) * sx, ry = num(d.ry) * sy; parts.push('<ellipse cx="' + (left + rx) + '" cy="' + (top + ry) + '" rx="' + rx + '" ry="' + ry + '"' + common + rot + "/>"); }
        else if (d.shape === "polygon" && d.points) {
          var pts = d.points.trim().split(/\s+/).map(function (p) { var xy = p.split(","); var x = num(xy[0]), y = num(xy[1]); return (frac ? x * W : x) + "," + (frac ? y * H : y); }).join(" ");
          parts.push('<polygon points="' + pts + '"' + common + "/>");
        } else if (d.shape === "text") {
          var fs = (num(d.fs) || 0.04) * (frac ? H : 1) * (num(d.scale) || 1);
          parts.push('<text x="' + left + '" y="' + (top + fs) + '" font-size="' + fs + '" fill="#212121" font-family="Arial, sans-serif">' + esc(d.text || "") + "</text>");
        }
      });
      var svg = '<svg class="osr-io-masks" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" aria-hidden="true">' + parts.join("") + "</svg>";
      img.insertAdjacentHTML("afterend", svg);
    }
    if (img.complete && img.naturalWidth) draw();
    img.addEventListener("load", draw);
    var tg = root.querySelector("#toggle");
    if (tg) {
      tg.type = "button"; tg.classList.add("osr-btn");
      tg.onclick = function (e) { e.stopPropagation(); box.classList.toggle("osr-io-off"); };
    }
    void side;
  }

  // ================================================================ speech
  function ttsMarkup(html) {
    return html.replace(/\[anki:tts([^\]]*)\]([\s\S]*?)\[\/anki:tts\]/g, function (all, args, text) {
      var a = {}; String(args).trim().split(/\s+/).forEach(function (p) { var k = p.split("="); if (k.length === 2) a[k[0]] = k[1]; else if (p && !a.lang) a.lang = p; });
      var t = decode(text).trim(); if (!t) return "";
      return '<button type="button" class="osr-sound osr-tts" data-lang="' + esc((a.lang || "").replace("_", "-")) + '" data-speed="' + esc(a.speed || "1") + '" data-text="' + esc(t) + '" title="Read aloud" aria-label="Read aloud: ' + esc(t.slice(0, 60)) + '">▶</button>';
    });
  }
  function voiceFor(lang) {
    var vs = (G.speechSynthesis && G.speechSynthesis.getVoices()) || [];
    if (!lang) return null;
    var l = lang.toLowerCase();
    return vs.filter(function (v) { return v.lang.toLowerCase() === l; })[0] || vs.filter(function (v) { return v.lang.toLowerCase().slice(0, 2) === l.slice(0, 2); })[0] || null;
  }
  function speak(text, lang, rate) {
    return new Promise(function (res) {
      if (!G.speechSynthesis || !G.SpeechSynthesisUtterance) { res(false); return; }
      var u = new G.SpeechSynthesisUtterance(text);
      if (lang) u.lang = lang;
      var v = voiceFor(lang); if (v) u.voice = v;
      u.rate = Math.max(0.3, Math.min(3, +rate || 1));
      u.onend = u.onerror = function () { res(true); };
      G.speechSynthesis.speak(u);
    });
  }

  // ================================================================ enhance
  // opts: side ("q"|"a"), onEnter (type box Enter), typed (a's typed value).
  function enhance(root, opts) {
    opts = opts || {};
    var html = root.innerHTML, out = ttsMarkup(mathify(html));
    if (out !== html) root.innerHTML = out;
    drawIO(root, opts.side);
    var ti = root.querySelector("input#typeans");
    if (ti) {
      if (opts.typed != null) ti.value = opts.typed;
      ti.setAttribute("dir", "auto");
      ti.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (opts.onEnter) opts.onEnter(); } });
      if (opts.focus !== false) setTimeout(function () { try { ti.focus(); } catch (e) {} }, 30);
    }
    Array.prototype.slice.call(root.querySelectorAll(".osr-tts")).forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); if (G.speechSynthesis) G.speechSynthesis.cancel(); speak(b.dataset.text, b.dataset.lang, b.dataset.speed); };
    });
  }

  G.OSRCardX = { tex: texToMathml, mathify: mathify, mathText: mathText, restore: restore, enhance: enhance, speak: speak, ce: ce };
})(window);
