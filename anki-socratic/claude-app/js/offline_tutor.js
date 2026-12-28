/* Socratic Review — the tutor without AI: checks a typed answer against the card's key
   terms, on the device. Loaded with the review screen, not at start-up. */
(function (G) {
  "use strict";
  /** @type {any} */ var host = G; var K = host.OSRCore, S = host.OSR.studyLab;
  function cleanText(/** @type {unknown} */ s) { return String(s || "").replace(/\s+/g, " ").trim(); }

  // The tutor with no AI: a short, honest routine instead of a conversation.
  //   1. Answer in your own words. Each answer is checked against the answer's key terms
  //      (stopwords left out, plurals and -ing/-ed endings folded), and you hear which you missed.
  //   2. "Hint" reveals the answer step by step, like a cloze: how many key terms and their first
  //      letters, then the answer with every key term masked, then half of them shown, then all.
  //      Any hint marks the card as helped (capped at Again under the tutor rules).
  //   3. A word check can't recognise every good answer. When it doesn't know yours, you can
  //      compare it with the card and say yourself whether it makes the same point.
  //   4. Once you've covered most of it, you rate your own depth (1 recalled, 2 could explain,
  //      3 could apply), and the turn finishes with a grade for FSRS from what you covered,
  //      the hints you used and the depth you claimed.
  // State lives per card here, not in the chat: a new card (or a new chat) starts again.
  // The language of the card being checked, and what is known about each (see "Cards in other languages")
  /** @type {Record<string, Tongue>} */
  var TONGUES = {};
  var tongue = "en";
  /** @type {Record<string, number>} */
  var OFFLINE_STOP = {};
  ("a an the and or but if then than so of to in on at by for from with without into onto over under about above below " +
   "between through during before after is are was were be been being am do does did done has have had having it its " +
   "this that these those there here which who whom whose what when where why how not no nor can could will would " +
   "shall should may might must also just very more most less least such some any each every both all other another " +
   "same own only as while because until via per i you he she we they me him her us them my your his our their " +
   "one two etc ie eg e.g i.e out up down off again further once toward towards quickly slowly rapidly usually often always never mainly mostly largely far much many even").split(" ").forEach(function (w) { OFFLINE_STOP[w] = 1; });
  function offStem(/** @type {any} */ w) {
    w = w.toLowerCase();
    if (w === "activation") return w; // "activation energy" activates nothing
    if (w.length > 7) w = w.replace(/([^e])at(?:es?|ed|ing|ors?)$/, "$1").replace(/ments?$/, "");
    if (w.length > 5) w = w.replace(/(abilit(?:y|ies)|able|ations?|ing|edly|ed|ies|es|ly|s)$/, function (/** @type {any} */ m) { return m === "ies" ? "y" : ""; }).replace(/([bdgmnprt])\1$/, "$1");
    else if (w.length > 4) w = w.replace(/([^e])ed$|(?:([^s])s)$/, "$1$2");
    else if (w.length > 3) w = w.replace(/s$/, "");
    // "price" and "prices", "move" and "moving" come down to the same letters
    return w.length > 3 ? w.replace(/e$/, "") : w;
  }
  // Symbols and their names count as the same word ("K+" answers "potassium").
  /** @type {Record<string, string>} */
  var SYMBOL = { na: "sodium", k: "potassium", ca: "calcium", cl: "chloride", mg: "magnesium", fe: "iron", zn: "zinc", cu: "copper", h: "hydrogen", o2: "oxygen", h2o: "water", n2: "nitrogen" };
  // Words that mean the same in an answer. The first of each line stands for the rest.
  /** @type {Record<string, string>} */
  var SAME = {};
  ("increase rise raise raised rises rose grow grew growth climb elevate elevated high higher greater upregulate faster quicker accelerate speed speeds\n" +
   "decrease fall falls fell fallen drop dropped decline reduce reduction lessen low lower lowered smaller diminish downregulate slow slower slowed decelerate\n" +
   "large big huge\nsmall little tiny\n" +
   "begin start starts initiate commence\nstop end cease halt terminate\n" +
   "inhibit block blocks blocked prevent suppress\nactivate stimulate trigger promote\n" +
   "break split cleave breakdown broken\nmake produce create form forms synthesise synthesize generate made synthesis build built\n" +
   "release secrete discharge\nabsorb uptake\nattach bind binds bound\nsurround enclose\n" +
   "need require\nuse uses using used utilise utilize\nkeep maintain retain\nshow demonstrate display\nhelp aid assist\n" +
   "lose losing lost loss\n" +
   "gain gaining gained\nspend spent\nhold held\n" +
   "open opened\nclose closed shut\nstrong powerful\nweak feeble\nimportant key crucial vital essential\n" +
   "change alter modify\nmove travel\nbuy bought purchase\ncountry nation\ncollide collision hit strike\nwar conflict\nking monarch\ndoctor physician\n" +
   "let allow permit enable\ngive provide supply offer\nget obtain receive acquire\nstay remain persist\nseparate divide\nconnect link\n" +
   "repair fix mend\nhalve half halves halved\nrebuild reconstruct rebuilt\nintend intention\npoor poverty\nillness disease sickness\nmedicine drug medication\nkill destroy\neat ingest consume\n" +
   "send transmit\ncarry transport deliver\nsurplus excess\nshortage scarcity\ncost price\npay payment paid wage wages salary\nsell sale sold\nmiddle centre center\nedge border boundary\n" +
   "answer response reply respond responsive responsiveness\nexact precise\nstage phase\nrotate spin\ntilt lean slant\n" +
   "heart cardiac\nkidney renal\nliver hepatic\nlung pulmonary\n" +
   "adrenaline epinephrine\nnoradrenaline norepinephrine\nglucose dextrose\nerythrocyte rbc\nleukocyte leucocyte wbc\nthrombocyte platelet\n" +
   "colour color\nhaemoglobin hemoglobin\noxidation oxidise oxidize oxidised oxidized\ndefeat beat\nshort shorter\nlong longer\nhypertension hypertensive\n" +
   // everyday ways of putting things
   "dense density denser\ndescendant offspring\ndifference different differ\nrelationship relation\npunish punishment\nsay said says tell told\nexpand expansion\nshrink contract contraction\nexpensive dear dearer\nrepresentation representative represent\n" +
   "thin thinner\nwide wider\nnarrow narrower\nhot hotter\ncold colder cool cooler\nwarm warmer\nrich richer wealthy\nlimit restrict control\norganisation organization group association\norganise organised organized organize\nexpect expected expectation\nmean meant meaning\nafford affordable\nbuyer consumer customer purchaser\ngoods products product\nfat fatter thick thicker\n" +
   "harmful dangerous damaging deleterious\nhelpful advantageous beneficial useful favourable favorable\n" +
   "affect influence impact\ninherit inherited heritable hereditary\nultraviolet uv\nbarrier obstacle\n" +
   "army armies troops soldiers military\njoin joined member membership\nusa us america american\nbritain british uk\n" +
   "sugar sugars\nprotein polypeptide\nsubstance material chemical\nindividual organism\nparticle molecule\nimpulse signal\njump leap hop\npath route loop\n" +
   "invasion invade invaded invader\ncollapse fail failing failed failure\nremove eliminate\nregenerate reform remake remade renew\n" +
   "know knows knew known knowledge knowing aware\nthink thinks thought thoughts idea\nbelief believe believes\nsee sees saw seen\nchoose chose choice choosing pick chosen\n" +
   "sacrifice forgo\nequal equals same identical\nseem appear\nbegan begun\nfight fought\nreabsorb reabsorption\npermeable permeability\n" +
   "attractive appealing appeal attract\ndark night\naudience viewer spectator\nvary varied variable variation variety\nseller vendor\ncompany firm business\n" +
   "worker employee labourer laborer\njob employment work\ncitizen people person\nchild children\nruler leader\ntax taxes taxation\nlaw legislation\nvote voted voting election\n" +
   "revolt rebellion uprising rebel\nattack attacked assault\nland territory\ntrade commerce\nescape flee fled fleeing\nleave leaving left\nrain rainfall precipitation\n" +
   "vibrate vibration oscillate oscillation\ndissolve soluble solubility\nevaporate evaporation vapour vapor\nheat thermal\nforce push pull\nmatch correspond").split("\n").forEach(function (line) {
    var ws = line.split(" "); ws.forEach(function (w) { SAME[offStem(w)] = offStem(ws[0]); });
  });
  // Opposites: saying one where the card says the other is wrong, not just missing.
  /** @type {Record<string, string>} */
  var OPPOSITE = {};
  ("increase decrease,short long,large small,begin stop,inhibit activate,break make,release absorb,open close,strong weak," +
   "hot cold,left right,before after,inside outside,positive negative,anterior posterior,proximal distal,medial lateral,superior inferior,dorsal ventral," +
   "afferent efferent,sympathetic parasympathetic,hypertonic hypotonic,anabolic catabolic,aerobic anaerobic,acidic alkaline,acid base," +
   "depolarise hyperpolarise,depolarize hyperpolarize,systole diastole,systolic diastolic,arteries veins,artery vein,agonist antagonist," +
   "exothermic endothermic,double halve,shortage surplus,legal illegal,visible invisible,win lose,gain lose,early late,maximum minimum,import export,influx efflux,vasodilation vasoconstriction,expand shrink,thick thin,wide narrow,likely unlikely,full empty,add remove,same different,true false,wet dry,clean dirty,attract repel,accept reject,victory defeat,majority minority,toxic harmless,domestic foreign,public private,urban rural,easy difficult,safe dangerous,external internal,voluntary involuntary,conscious unconscious,reversible irreversible,saturated unsaturated").split(",").forEach(function (p) {
    var ab = p.split(" ").map(function (w) { return canon(w); }); OPPOSITE[ab[0]] = ab[1]; OPPOSITE[ab[1]] = ab[0];
  });
  // Said instead of the card's word, these are wrong too, though they are nobody's plain opposite.
  /** @type {Record<string, string[]>} */
  var AGAINST = {}; AGAINST[canon("make")] = ["destroy", "delete", "erase", "wipe"].map(canon); AGAINST[canon("limit")] = ["increase"].map(canon); AGAINST[canon("contract")] = ["relax"]; AGAINST[canon("relax")] = ["contract"].map(canon); AGAINST[canon("repair")] = ["destroy", "damage"].map(canon);
  // One of a family where the card names another: protons for neutrons, meiosis for mitosis.
  ("proton neutron electron,mitosis meiosis,dna rna,atrium ventricle,transcription translation,supply demand,summer winter,sensory motor,prokaryote eukaryote,monocot dicot," +
   "plaintiff defendant,xylem phloem,anode cathode,latitude longitude,numerator denominator,genotype phenotype,homozygous heterozygous,dominant recessive,isotope isomer," +
   "red green blue yellow,oestrogen testosterone progesterone,insulin glucagon,monday tuesday wednesday thursday friday saturday sunday").split(",").forEach(function (line) {
    var ws = line.split(" ").map(canon); ws.forEach(function (w) { AGAINST[w] = (AGAINST[w] || []).concat(ws.filter(function (o) { return o !== w; })); });
  });
  /** @param {string} w */
  function canon(w) {
    if (tongue !== "en") { var L = TONGUES[tongue], e = ending(w); return Object.prototype.hasOwnProperty.call(L.same, e) ? L.same[e] : e; }
    var st = offStem(w); return Object.prototype.hasOwnProperty.call(SAME, st) ? SAME[st] : st;
  }
  // ------------------------------------------------------------ Cards in other languages
  // The rules above are English. For a card in one of the app's other languages: its own filler
  // words, endings, opposites and ways of saying "not". Japanese, Chinese and Korean are cut into
  // words by the browser. `tongue` is the language of the card being checked ("en" when unsure).
  /** @typedef {{stop: Set<string>, ends: RegExp|null, not: RegExp, opp: Record<string, string>, same: Record<string, string>}} Tongue */
  /** @param {string} w */
  function fold(w) { return w.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC"); }
  /** @param {string} id @param {string} stop @param {RegExp|null} ends @param {RegExp} not @param {string} opp @param {string} same */
  function speak(id, stop, ends, not, opp, same) {
    /** @type {Tongue} */
    var L = TONGUES[id] = { stop: new Set(stop.split(" ").map(function (w) { return ends ? fold(w) : w; })), ends: ends, not: not, opp: {}, same: {} };
    var was = tongue; tongue = id;
    same.split(",").forEach(function (line) { var ws = line.split(" ").map(ending); ws.forEach(function (w) { L.same[w] = ws[0]; }); });
    opp.split(",").forEach(function (p) { var ab = p.split(" ").map(canon); L.opp[ab[0]] = ab[1]; L.opp[ab[1]] = ab[0]; });
    tongue = was;
  }
  /** The word without its ending. @param {string} w */
  function ending(w) {
    var L = TONGUES[tongue];
    if (!L.ends) return w.toLowerCase().replace(/([\uac00-\ud7a3]{2,}?)(?:에서|에게|으로|부터|까지|입니다|합니다|됩니다|한다|된다|했다|하는|되는|하여|해요|돼요|이다|은|는|이|가|을|를|에|의|로|와|과|도|만)$/, "$1");
    w = fold(w);
    var cut = w.replace(L.ends, "");
    return cut.length >= 4 ? cut : w.length > 4 ? w.replace(/(?:es|en|[aeosn])$/, "") : w;
  }
  speak("es", "el la los las lo un una unos unas y e o u de del al a en con por para sin sobre entre que quien cual cuales cuyo como cuando donde es son era eran fue ser esta estan estar ha han hay se su sus le les me te nos este esta esto ese esa eso estos estas mas menos muy pero porque pues si no ni ya tambien solo cada todo toda todos todas otro otra desde hasta durante segun hacia ante tras mediante mismo misma hace tiene tienen puede pueden",
    /(?:amientos?|imientos?|aciones|acion|adoras?|adores|ador|mente|idades|idad|ando|iendo|ados?|adas?|idos?|idas?|aron|ieron|aban?|ian?|ar|er|ir|an|en|as|es|os|a|e|o|s)$/,
    /(?<!\p{L})(?:no|nunca|sin|ni|tampoco|jamas|jamás)(?!\p{L})/iu,
    "aumentar disminuir,abrir cerrar,activar inhibir,liberar absorber,positivo negativo,interno externo,ganar perder,antes despues,caliente frio,arteria vena,maximo minimo,izquierda derecha,fuerte debil,grande pequeno,corto largo,entrar salir,dilatacion contraccion,aerobico anaerobico,simpatico parasimpatico",
    "aumentar aumento subir sube suben subida crecer crece elevar eleva incrementar incremento mayor,disminuir disminuye disminuyen disminucion bajar baja bajan reducir reduce reduccion descender desciende decrecer menor,inhibir bloquear impedir,activar estimular promover,liberar secretar segregar,absorber captar absorcion,romper descomponer degradar,producir produccion fabricar generar formar,necesitar requerir,mantener conservar,comenzar empezar iniciar,terminar acabar finalizar,na sodio,k potasio,ca calcio,cl cloro,fe hierro,o2 oxigeno,h2o agua");
  speak("fr", "le la les un une des du de d l et ou a au aux en dans par pour avec sans sur sous entre que qui quoi dont ou comme quand est sont etait etaient fut etre a ont avoir se sa son ses leur leurs lui elle il ils elles on nous vous ce cet cette ces plus moins tres mais parce car si ne pas non ni aussi seulement chaque tout toute tous toutes autre autres depuis jusque pendant selon vers chez afin donc ainsi meme fait peut peuvent",
    /(?:issements?|ements?|ations?|ateurs?|atrices?|euses?|ites?|ives?|ifs?|aient|ait|ant|ents?|ees?|es|er|ir|re|ez|e|s|x)$/,
    /(?<!\p{L})(?:n['’]|(?:ne|pas|sans|jamais|aucune?)(?!\p{L}))/iu,
    "augmenter diminuer,ouvrir fermer,activer inhiber,liberer absorber,positif negatif,interne externe,gagner perdre,avant apres,chaud froid,artere veine,maximum minimum,gauche droite,fort faible,grand petit,court long,entrer sortir,dilatation contraction,aerobie anaerobie,sympathique parasympathique",
    "augmenter augmentation monter monte elever eleve accroitre croitre hausse,diminuer diminution baisser baisse reduire reduit reduction descendre descend chuter,inhiber bloquer empecher,activer stimuler favoriser,liberer secreter,absorber absorption capter,casser decomposer degrader,produire production fabriquer generer former,necessiter requerir,maintenir conserver,commencer debuter,finir terminer,na sodium,k potassium,ca calcium,cl chlore,fe fer,o2 oxygene,h2o eau");
  speak("de", "der die das den dem des ein eine einen einem einer eines und oder von vom zu zum zur in im ins an am auf aus bei mit nach vor uber unter zwischen durch fur gegen ohne um dass was wer wie wo wann welche welcher welches ist sind war waren sein wird werden wurde wurden hat haben hatte sich sie er es wir ihr ihre ihren seine seinen dieser diese dieses mehr weniger sehr aber weil wenn nicht kein keine nur auch jede jeder jedes alle andere so als bis seit wahrend kann konnen muss man",
    /(?:ungen|ung|heiten|heit|keiten|keit|lichen|liche|lich|ischen|ische|isch|enden|ende|end|sten|test|ten|te|en|em|er|es|st|e|n|s|t)$/,
    /(?<!\p{L})(?:nicht|kein\p{L}*|ohne|nie|niemals|weder)(?!\p{L})/iu,
    "erhohen senken,offnen schliessen,aktivieren hemmen,freisetzen aufnehmen,positiv negativ,innen aussen,gewinnen verlieren,vorher nachher,heiss kalt,arterie vene,maximum minimum,links rechts,stark schwach,gross klein,kurz lang,ausdehnung kontraktion,aerob anaerob,sympathisch parasympathisch",
    "erhohen erhoht erhoht erhohen steigen steigt gestiegen zunehmen zunahme anstieg steigern steigert wachst wachsen,senken senkt sinken sinkt gesunken abnehmen abnahme verringern verringert reduzieren reduziert fallen fallt,hemmen hemmt blockieren verhindern unterdrucken,aktivieren stimulieren anregen fordern fordern,freisetzen freigesetzt abgeben ausschutten,aufnehmen aufnahme absorbieren aufgenommen,spalten abbauen zerlegen,herstellen erzeugen bilden produzieren gebildet,brauchen benotigen,erhalten bewahren,beginnen anfangen starten,enden aufhoren,na natrium,k kalium,ca calcium kalzium,cl chlor,fe eisen,o2 sauerstoff,h2o wasser");
  speak("pt", "o a os as um uma uns umas e ou de do da dos das ao aos em no na nos nas com por pelo pela para sem sobre entre que quem qual quais cujo como quando onde ser sao era eram foi esta estao estar ha tem se seu sua seus suas lhe me te este esta isto esse essa isso estes estas mais menos muito mas porque pois nao nem ja tambem so cada todo toda todos todas outro outra desde ate durante segundo mesmo mesma faz pode podem",
    /(?:amentos?|imentos?|acoes|acao|adoras?|adores|ador|mente|idades|idade|ando|endo|indo|ados?|adas?|idos?|idas?|aram|eram|iram|avam?|iam?|ar|er|ir|am|em|as|es|os|a|e|o|s)$/,
    /(?<!\p{L})(?:n[ãa]o|nunca|sem|nem|tampouco|jamais)(?!\p{L})/iu,
    "aumentar diminuir,abrir fechar,ativar inibir,liberar absorver,positivo negativo,interno externo,ganhar perder,antes depois,quente frio,arteria veia,maximo minimo,esquerda direita,forte fraco,grande pequeno,curto longo,entrar sair,dilatacao contracao,aerobico anaerobico,simpatico parassimpatico",
    "aumentar aumento subir sobe sobem crescer cresce elevar eleva incrementar maior,diminuir diminui diminuem diminuicao baixar baixa reduzir reduz reducao cair cai descer desce menor,inibir bloquear impedir,ativar estimular promover,liberar secretar,absorver captar absorcao,quebrar decompor degradar,produzir producao fabricar gerar formar,precisar necessitar requerer,manter conservar,comecar iniciar,terminar acabar finalizar,na sodio,k potassio,ca calcio,cl cloro,fe ferro,o2 oxigenio,h2o agua");
  speak("ja", "の は が を に へ と で も や か から まで より など する した して し される された れる いる ある なる なり なっ です ます た て い う こと もの ため それ これ その この よう という", null,
    /ない|なく(?!な[るっり])|ません|ず(?:に)?(?![\p{L}])|無い|なし/u,
    "増加 減少,上昇 低下,上昇 下降,吸収 放出,拡張 収縮,促進 抑制,活性 抑制,動脈 静脈,最大 最小,陽性 陰性,内側 外側,左 右,大きい 小さい,高い 低い,多い 少ない,速い 遅い", "増加 増える 増え 増やす 増大,減少 減る 減り 減らす 減っ,上昇 上がる 上がり 上げる 上げ 高まる 高める,低下 下がる 下がり 下げる 下げ 低める,抑制 阻害 抑える,放出 分泌,吸収 取り込む,必要 要る");
  speak("zh", "的 了 是 在 和 与 及 或 把 被 对 从 到 向 于 以 之 其 它 他 她 它们 他们 这 那 这个 那个 一个 一种 种 个 会 能 可以 使 让 而 但 因为 所以 就 也 都 很 更 地 得 着 过 有 为 由 并", null,
    /不|没有?|无法|未|并非/u,
    "增加 减少,上升 下降,升高 降低,吸收 释放,扩张 收缩,促进 抑制,激活 抑制,动脉 静脉,最大 最小,阳性 阴性,内部 外部,左 右,大 小,高 低,多 少,快 慢,强 弱", "增加 增多 增大 提高,减少 减小 变少,上升 升高 上涨,下降 降低 下跌,抑制 阻止 阻断,释放 分泌,需要 必须");
  speak("ko", "그 이 저 것 수 등 및 또는 그리고 하지만 때문 때문에 있다 있는 없다 하다 한다 되다 된다 더 매우 각 모든 에서 에게 으로", null,
    /않|못|없|안 |아니/u,
    "증가 감소,상승 하강,상승 저하,흡수 방출,이완 수축,촉진 억제,활성화 억제,동맥 정맥,최대 최소,양성 음성,내부 외부,왼쪽 오른쪽", "증가 늘어나 늘어난다 높아진다 높인다 높여요 높여 올라간다 올린다,감소 줄어들 줄어든다 낮아진다 낮춘다 낮춰요 낮춰 내려간다 내린다,억제 차단 저해,방출 분비,필요 필요하다");

  /** Saying more, and saying less. @type {Record<string, [RegExp, RegExp]>} */
  var LESS = {
    es: [/(?<!\p{L})m[áa]s\s\p{L}+/iu, /(?<!\p{L})menos\s\p{L}+/iu], fr: [/(?<!\p{L})plus\s\p{L}+/iu, /(?<!\p{L})moins\s\p{L}+/iu],
    de: [/(?<!\p{L})mehr(?!\p{L})/iu, /(?<!\p{L})weniger(?!\p{L})/iu], pt: [/(?<!\p{L})mais\s\p{L}+/iu, /(?<!\p{L})menos\s\p{L}+/iu]
  };
  /** Which language a card is in, from its script and small words.
   * @param {string} text */
  S.tongueOf = function (text) {
    text = String(text || "");
    if (/[\u3040-\u30ff]/.test(text)) return "ja";
    if (/[\uac00-\ud7a3]/.test(text)) return "ko";
    if (/[\u4e00-\u9fff]/.test(text)) return "zh";
    var words = text.toLowerCase().match(/\p{L}+/gu) || [], best = "en", top = words.filter(function (w) { return OFFLINE_STOP[w]; }).length;
    ["es", "fr", "de", "pt"].forEach(function (id) {
      var marks = /** @type {Record<string, RegExp>} */ ({ es: /[ñ¿¡]|ción\b/i, fr: /[œè]|(?<!\p{L})(?:ça|être|même)(?!\p{L})|(?<!\p{L})[ldn]['’]/iu, de: /[ßäöü]/i, pt: /[ãõ]|ção|(?<!\p{L})(?:é|à|às)(?!\p{L})/iu })[id];
      var n = words.filter(function (w) { return TONGUES[id].stop.has(fold(w)); }).length + (marks && marks.test(text) ? 1.5 : 0);
      if (n > top) { top = n; best = id; }
    });
    return best;
  };
  /** Check in the language of this card from here on. @param {string} text */
  S.speakAs = function (text) { tongue = S.tongueOf(text); return tongue; };

  var cutters = /** @type {Record<string, any>} */ ({});
  /** The words of a text, as written. @param {string} text @returns {string[]} */
  function wordsOf(text) {
    if (tongue === "ja" || tongue === "zh") {
      var Cut = /** @type {any} */ (Intl).Segmenter;
      if (Cut) {
        cutters[tongue] = cutters[tongue] || new Cut(tongue, { granularity: "word" });
        return Array.from(cutters[tongue].segment(text)).filter(function (/** @type {any} */ s) { return s.isWordLike; }).map(function (/** @type {any} */ s) { return s.segment; });
      }
      return text.match(/[\u4e00-\u9fff]{1,2}|[\u30a0-\u30ff]+|[a-z0-9]+/gi) || [];
    }
    var words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
    return tongue === "fr" ? words.map(function (w) { return w.replace(/^(?:[ldjmnstc]|qu|jusqu|lorsqu|puisqu)['’](?=\p{L})/iu, ""); }) : words;
  }
  // One slip of the finger inside a long word: "mitochondira", "photosynthsis". Never in the
  // first four or last three letters, where real words differ (hypo/hyper, sulfate/sulfite).
  /** @param {string} a @param {string} b */
  function typo(a, b) {
    var once = /(.)\1/g;  // a missed or doubled letter: "canbera"
    if (a.length > 5 && a.replace(once, "$1") === b.replace(once, "$1")) return true;
    if (a.length > b.length) { var t = a; a = b; b = t; }
    if (a.length < 6 || b.length - a.length > 1 || a.slice(0, 4) !== b.slice(0, 4) || a.slice(-3) !== b.slice(-3)) return false;
    for (var i = 0; i < a.length && a[i] === b[i];) i++;
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) || a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  // Words said to be not so: "does not increase", "no longer binds", "without oxygen".
  /** @param {string} text @returns {Record<string, number>} */
  function negated(text) {
    /** @type {Record<string, number>} */ var out = {};
    if (tongue !== "en") {
      var L = TONGUES[tongue];
      String(text || "").split(/[.,;:!?。、，；：！？]/).forEach(function (part) {
        var at = L.not.exec(part);
        if (!at) return;
        // the verb follows "not" in most of these; German, Japanese and Korean put it before
        var after = L.ends && tongue !== "de" ? S.keyTerms(part.slice(at.index + at[0].length)).slice(0, 1) : S.keyTerms(part);
        after.forEach(function (/** @type {any} */ t) { out[t.stem] = 1; });
      });
      return out;
    }
    plain(text).toLowerCase().split(/[.,;:!?]|\b(?:but|because|so|and|as|which|while)\b/).forEach(function (part) {
      var m = /(?:\b(?:not|no|never|without|unless|cannot|neither|nor|except|exclud(?:es?|ed|ing)|(?:left|leaves?|leaving) out)\b|n['’]t\b)([\s\S]*)/.exec(part);
      if (m) {
        // "without lowering the maximum" is about the lowering
        var ts = S.keyTerms(m[1]);
        ts.slice(0, ts[0] && OPPOSITE[ts[0].stem] ? 1 : 2).forEach(function (/** @type {any} */ t) { out[t.stem] = 1; });
      }
    });
    // "energy to change state without changing temperature": said both ways, so it settles nothing
    var times = plain(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
    Object.keys(out).forEach(function (k) { if (times.filter(function (w) { return canon(w) === k; }).length > 1) delete out[k]; });
    return out;
  }
  // "more ATP", "less permeable": which way each thing goes. A thing that goes both ways is left out.
  var MORE = /\b(more|greater|higher|larger|bigger|increased|extra|less|fewer|lower|smaller|reduced|decreased)\s+(?!than\b)([\p{L}\p{N}]+)/giu;
  /** @param {string} text @returns {Record<string, number>} */
  function ways(text) {
    /** @type {Record<string, number>} */ var out = {};
    var x; MORE.lastIndex = 0;
    while ((x = MORE.exec(text))) {
      var k = canon(x[2]), up = /^(?:more|gre|hi|la|bi|in|ex)/i.test(x[1]) ? 1 : -1;
      if (!OFFLINE_STOP[x[2].toLowerCase()]) out[k] = out[k] && out[k] !== up ? 0 : up;
    }
    // "buys less over time": the verb in front, when nothing is named after it
    var y, AFTER = /([\p{L}]+)\s+(more|less|fewer)\b(?!\s+than\b)(?:\s+([\p{L}]+)|(?=\s*(?:[.,;!?]|$)))/giu;
    while ((y = AFTER.exec(text))) {
      if (OFFLINE_STOP[y[1].toLowerCase()] || y[3] && !OFFLINE_STOP[y[3].toLowerCase()]) continue;
      var v = canon(y[1]), way = /^more/i.test(y[2]) ? 1 : -1;
      out[v] = out[v] && out[v] !== way ? 0 : way;
    }
    return out;
  }
  // "demand is greater than supply": what is compared with what, bigger or faster first
  /** @param {string} text @returns {string[]|null} */
  function versus(text) {
    var m = /([^.,;]*?)\b(more|greater|higher|larger|bigger|faster|quicker|hotter|warmer|denser|stronger|heavier|longer|less|fewer|lower|smaller|slower|cooler|colder|weaker|lighter|shorter)\b([^.,;]*?)\bthan\b([^.,;]*)/i.exec(text);
    if (!m) return null;
    var a = S.keyTerms(m[1])[0], b = S.keyTerms(m[4])[0];
    if (!a || !b || a.stem === b.stem) return null;
    return /^(?:less|fewer|lower|smaller|slower|cooler|colder|weaker|lighter|shorter)$/i.test(m[2]) ? [b.stem, a.stem, m[0].trim()] : [a.stem, b.stem, m[0].trim()];
  }
  // Two things swapped round: the card says "reflects green and absorbs red", the student "absorbs
  // green and reflects red". Every word is right, so what counts is which end goes with what.
  /** Each end of a scale: [the scale, which end]. @type {Record<string, [string, number]>} */
  var ENDS = {};
  Object.keys(OPPOSITE).forEach(function (w) { if (w === canon("same") || w === canon("different")) return; var o = OPPOSITE[w], up = w < o; ENDS[w] = [up ? w : o, up ? 1 : -1]; });
  "east west,north south,dilute concentrated,reactant product,rich poor,old young,solid liquid,oxidise reduced".split(",").forEach(function (p) {
    var ab = p.split(" ").map(canon); if (!ENDS[ab[0]] && !ENDS[ab[1]]) { ENDS[ab[0]] = [ab[0], 1]; ENDS[ab[1]] = [ab[0], -1]; }
  });
  ENDS[canon("reflect")] = ENDS[canon("release")]; ENDS[canon("bounce")] = ENDS[canon("release")]; ENDS[canon("soak")] = ENDS[canon("absorb")];
  /** What each scale's ends go with, and the order they come in after "from" and around "than".
   * @param {string} text */
  function ends(text) {
    /** @type {Record<string, Record<string, number>>} */ var goes = {};
    /** @type {Record<string, number>} */ var from = {};
    /** @type {Record<string, number>} */ var than = {};
    /** @type {Record<string, boolean>} */ var both = {};
    /** @type {[string, number]|null} */ var last = null;
    /** @param {string} scale @param {string} word @param {number} end */
    function put(scale, word, end) { var g = goes[scale] = goes[scale] || {}; g[word] = word in g && g[word] !== end ? 0 : end; }
    // [\s\S]: the text with its joining words kept, so "and" can carry the last verb on
    plain(text).split(/([.;:!?,]|\b(?:and|but|while|whereas|by|so|because|since|when|which|then|if)\b)/i).reduce(function (/** @type {string} */ join, part, i) {
      if (i % 2) return part.trim().toLowerCase();
      var words = S.keyTerms(part, true).map(function (/** @type {any} */ t) { return t.stem; }), at = words.filter(function (/** @type {string} */ w) { return ENDS[w]; });
      if (/\b(?:not|no|never|cannot)\b|n['’]t\b/i.test(part)) { last = null; return join; }
      var things = words.filter(function (/** @type {string} */ w) { return !ENDS[w] && !OFFLINE_STOP[w]; });
      if (!at.length) { if (last && (join === "and" || join === ",") && things.length < 3) things.forEach(function (/** @type {string} */ w) { if (last) put(last[0], w, last[1]); }); else last = null; return join; }
      at.forEach(function (/** @type {string} */ w) {
        var e = ENDS[w], alone = at.every(function (/** @type {string} */ o) { return ENDS[o][0] !== e[0] || ENDS[o][1] === e[1]; });
        if (alone) things.forEach(function (/** @type {string} */ t) { put(e[0], t, e[1]); });
        else if (/\b(?:from|than)\b/i.test(part)) return; // read below, by their order
        else { both[e[0]] = true; var next = words[words.indexOf(w) + 1]; if (next && !ENDS[next] && !OFFLINE_STOP[next]) put(e[0], next, e[1]); }
      });
      last = at.length === 1 ? ENDS[at[0]] : null;
      var m = /\bfrom\b([\s\S]*?)\b(?:in)?to\b([\s\S]*)/i.exec(part), t = /([\s\S]*)\bthan\b([\s\S]*)/i.exec(part);
      /** @param {string} half @returns {[string, number][]} */
      function poles(half) { return S.keyTerms(half, true).filter(function (/** @type {any} */ k) { return ENDS[k.stem]; }).map(function (/** @type {any} */ k) { return ENDS[k.stem]; }); }
      if (m) poles(m[1]).forEach(function (a) { if (m && poles(m[2]).some(function (b) { return b[0] === a[0] && b[1] !== a[1]; })) from[a[0]] = a[1]; });
      if (t) poles(t[1]).forEach(function (a) { if (t && poles(t[2]).some(function (b) { return b[0] === a[0] && b[1] !== a[1]; })) than[a[0]] = /\b(?:less|fewer)\b/i.test(t[1]) ? -a[1] : a[1]; });
      return join;
    }, "");
    return { goes: goes, from: from, than: than, both: both };
  }
  /** Whether the student has the card's two things the wrong way round. @param {string} answer @param {string} said */
  function swapped(answer, said) {
    if (tongue !== "en") return false;
    var a = ends(answer), b = ends(said), n = counts(answer), c = counts(said);
    // "stops blood clotting" for a card that says it helps it
    var halts = /\b(?:stops?|prevents?|blocks?|inhibits?) ([\p{L}]+)(?: ([\p{L}]+))?/iu.exec(said), known = S.keyTerms(answer).map(function (/** @type {any} */ t) { return t.stem; });
    if (halts && /\b(?:helps?|causes?|makes?|lets?|allows?)\b/i.test(answer) && !/\b(?:stop|prevent|block|inhibit|avoid|without|less|not?|never)/i.test(answer) && [halts[1], halts[2] || halts[1]].every(function (w) { return known.indexOf(canon(w)) >= 0; })) return true;
    if (Object.keys(n).some(function (k) { return n[k] && c[k] && n[k] !== c[k]; })) return true;
    /** @param {Record<string, number>} x @param {Record<string, number>} y */
    function flips(x, y) { return Object.keys(x).some(function (k) { return x[k] * (y[k] || 0) < 0; }); }
    if (flips(a.from, b.from) || flips(a.than, b.than)) return true;
    return Object.keys(a.goes).some(function (scale) {
      var x = a.goes[scale], y = b.goes[scale] || {}, up = 0, down = 0, off = 0, on = 0;
      Object.keys(x).forEach(function (w) { if (x[w] > 0) up++; if (x[w] < 0) down++; if (x[w] * (y[w] || 0) < 0) off++; if (x[w] * (y[w] || 0) > 0) on++; });
      return (up > 0 && down > 0 || a.both[scale]) && off > on;
    });
  }
  var SIZES = /^(?:big|larg|small|long|short|high|low|fast|slow|thick|thin|wide|narrow|strong|weak|hot|cold|great)(?:e?r|e?st|e)?$/i;
  // The terms where the student says the opposite of the card: [{ word, stem, said }]
  S.contradictions = function (/** @type {string} */ answer, /** @type {string} */ said) {
    /** @type {Record<string, number>} */ var card = {}, noCard = negated(answer), noSaid = negated(said), out = /** @type {any[]} */ ([]);
    /** @type {Record<string, string>} */ var spoke = {};
    S.keyTerms(answer).forEach(function (/** @type {any} */ t) { card[t.stem] = 1; });
    S.keyTerms(said).forEach(function (/** @type {any} */ t) { spoke[t.stem] = t.word; });
    S.keyTerms(answer).forEach(function (/** @type {any} */ t) {
      var opp = (tongue === "en" ? OPPOSITE : TONGUES[tongue].opp)[t.stem], same = !!noCard[t.stem];
      if (tongue === "en" && AGAINST[t.stem] && !spoke[t.stem]) opp = AGAINST[t.stem].filter(function (w) { return spoke[w] && !card[w]; })[0] || opp;
      // both ends on the card ("rises, then falls") or both said: order matters, and that is beyond a word check
      if (opp && spoke[opp] && !card[opp] && !spoke[t.stem] && !!noSaid[opp] === same) out.push({ word: t.word, stem: t.stem, said: spoke[opp] });
      else if (spoke[t.stem] && !!noSaid[t.stem] !== same) out.push({ word: t.word, stem: t.stem, said: (same ? "" : "not ") + spoke[t.stem] });
    });
    var than = LESS[tongue]; // none for English: ways() has it
    if (than && !out.length) {
      // "less dense" for "denser": one says more where the other says less
      /** @param {string} text */
      var sign = function (text) { var up = than[0].test(text), down = than[1].test(text); return up === down ? 0 : up ? 1 : -1; };
      if (sign(answer) * sign(said) < 0) { var w = than[sign(said) > 0 ? 0 : 1].exec(said); out.push({ word: S.keyTerms(answer)[0].word, stem: "", said: w ? w[0].trim() : said }); }
    }
    var goes = ways(answer), went = ways(said), va = versus(answer), vb = versus(said);
    Object.keys(goes).forEach(function (k) {
      if (goes[k] && went[k] === -goes[k] && !noSaid[k] && !noCard[k] && !out.length) out.push({ word: k, stem: k, said: (went[k] > 0 ? "more " : "less ") + (spoke[k] || k) });
    });
    // "the land heats slower than the sea" is "the sea heats faster than the land"
    if (va && vb && va[0] === vb[0] && va[1] === vb[1]) out = out.filter(function (o) { return !/^(?:increas|decreas|larg|small|strong|weak|long|short)/.test(o.stem); });
    if (va && vb && va[0] === vb[1] && va[1] === vb[0] && !/\b(?:not|n['’]t)\b/i.test(va[2] + vb[2])) out.push({ word: va[0], stem: va[0], said: vb[2] });
    // "from high to low" said as "from low to high"
    /** @param {string} text @returns {string[]|null} */
    function way(text) { var m = /\bfrom (?:an? |the |areas? of |regions? of )*([\p{L}]+)[^.;]*? to (?:an? |the |areas? of |regions? of )*([\p{L}]+)/iu.exec(plain(text)); return m && [canon(m[1]), canon(m[2])]; }
    var a = way(answer), b = way(said);
    // "-cos x" for "cos x", in an answer short enough to be a formula
    /** @param {string} text */
    function minus(text) { return (text.match(/(?:^|[\s=(+])[-\u2212](?=[\p{L}\d(])/gu) || []).length; }
    if (S.keyTerms(answer).length <= 4 && minus(answer) !== minus(said)) out.push({ word: answer, stem: "", said: said.trim() });
    if (a && b && OPPOSITE[a[0]] === a[1] && a[0] === b[1] && a[1] === b[0]) out.push({ word: a[0], stem: a[0], said: (/\bfrom .*? to (?:an? |the )?[\p{L}]+/iu.exec(said) || [said])[0] });
    return out;
  };
  // Phrases that say one thing in several words, as the one word the check knows.
  var PHRASES = /** @type {[RegExp, string][]} */ ([
    [/\bno longer\b/gi, "not"],
    [/\b(?:do|does|did)(?:n['’]?t| not) (?:vary|depend)\b/gi, "unchanged"],
    [/\bmore slowly\b/gi, "slower"], [/\bmore (?:quickly|rapidly)\b/gi, "faster"],
    [/\b(?:net|resultant|overall|total) ([\p{L}]+) (?:is|becomes|equals) (?:zero|0|nil)\b/giu, "no resultant $1"],
    [/\bno (?:net|overall) (?=[\p{L}])/giu, "no resultant "],
    [/\b(?:(?:do|does|did|is|are|was|were)(?:n['’]?t| not) (?:be )?(?:chang(?:e|ed|ing)|affected|altered)|(?:stay|remain|keep)(?:s|ed)? (?:(?:exactly )?the same|constant)|(?:has |have )?no (?:change|effect)|unaffected|unaltered|unchanged|(?:at |a )?constant(?= (?:temperature|pressure|volume|speed|velocity)))\b/gi, "unchanged"],
    [/\b(?:un|not )able to\b/gi, "cannot"],
    [/\b(?:lets?|letting|allows?)\b(?=[^.;,]{1,30}\bthrough\b)/gi, "permeable to"],
    [/\b(?:go|goes|going|went|gone|speed|speeds|sped)(?: it| them)? up\b/gi, "increases"],
    [/\b(?:go|goes|going|went|gone|slow|slows|slowed)(?: it| them)? down\b/gi, "decreases"],
    [/\b(?:give|gives|giving|given|gave)(?: it)? (?:out|off|up)\b/gi, "releases"],
    [/\b(?:take|takes|taking|taken|took)(?: it)? (?:in|up)\b/gi, "absorbs"],
    [/\b(?:absorbs|tak(?:es?|en|ing)|pass(?:es|ed)?) back\b/gi, "reabsorbed"],
    [/\b(?:made|ma(?:kes?|king)|form(?:s|ed|ing)?|produced?) again\b/gi, "regenerated"],
    [/\bback ?flow(?:s|ing)?\b/gi, "flow back"],
    [/\b(?:bring|brings|bringing|brought)(?: [\p{L}]+){0,3} down\b/giu, "$& decreases"], [/\b(?:push|pushes|bring|brings|brought)(?: [\p{L}]+){0,3} up\b/giu, "$& increases"],
    [/\bspr(?:ing|ings|inging|ang) back\b/gi, "recoil"],
    [/\b(?:the )?(?:US|U\.S\.(?:A\.)?|United States(?: of America)?)(?![\p{L}])/gu, "USA"],
    [/\bCO2\b|\bCO₂/g, "carbon dioxide"], [/\bmore expensive\b/gi, "increases the price"], [/\bcheaper\b/gi, "decreases the price"], [/\b(?:doesn['’]?t|don['’]?t) have far\b/gi, "has a short distance"],
    [/\barmed forces\b/gi, "army"],
    [/\banions?\b/gi, "negative ions"], [/\bcations?\b/gi, "positive ions"],
    [/\bcosine\b/gi, "cos"], [/\btangent of\b/gi, "tan"], [/\bsine of\b/gi, "sin"],
    [/\b(?:exceeds?|outstrips?|outgrows?|outweighs?|(?:is|are) more than)\b/gi, "greater than"],
    [/\b(?:slow|fast|quick)(?:er|ly)? (?:heart ?beat|pulse)\b/gi, "$& rate"], [/\bheart ?beats?(?= (?:slow|fast|quick|more|less))/gi, "heart rate"],
    [/\bmax\b/gi, "maximum"], [/\bmin\b(?=\s+(?:value|speed|temperature))/gi, "minimum"]
  ]);
  // "thirty seconds" and "30 seconds" are the same
  /** @type {Record<string, string>} */
  var NUMBERS = {}; "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").forEach(function (w, i) { if (i > 2) NUMBERS[w] = String(i); });
  "thirty forty fifty sixty seventy eighty ninety".split(" ").forEach(function (w, i) { NUMBERS[w] = String(30 + 10 * i); });
  NUMBERS.hundred = "100"; NUMBERS.thousand = "1000";
  /** @param {string} text */
  function digits(text) { return text.replace(/(?<![\p{L}\d-])[a-z]{3,9}(?![\p{L}\d-])/giu, function (w) { return NUMBERS[w.toLowerCase()] || w; }); }
  /** What each number counts: { item: "7", second: "30" }. @param {string} text */
  function counts(text) {
    /** @type {Record<string, string>} */ var out = {}, m, re = /(?<![\p{L}\d.,])(\d+(?:\.\d+)?) ([\p{L}]{3,})/gu;
    text = plain(text); while ((m = re.exec(text))) if (!OFFLINE_STOP[m[2].toLowerCase()]) { var k = canon(m[2]); out[k] = k in out && out[k] !== m[1] ? "" : m[1]; }
    return out;
  }
  /** @param {string} text */
  function plain(text) { return PHRASES.reduce(function (t, p) { return t.replace(p[0], p[1]); }, digits(String(text || ""))); }
  // "CNS" for "central nervous system", either way round
  /** @param {string} text @param {string} other */
  function expand(text, other) {
    var words = String(other || "").match(/[\p{L}\p{N}]+/gu) || [], extra = "";
    (String(text || "").match(/\b\p{Lu}{2,5}\b/gu) || []).forEach(function (abbr) {
      for (var i = 0; i + abbr.length <= words.length; i++) {
        var run = words.slice(i, i + abbr.length);
        if (run.map(function (w) { return w[0]; }).join("").toUpperCase() === abbr) { extra += " " + run.join(" "); break; }
      }
    });
    return text + extra;
  }
  // The key terms of an answer, in the order they first appear: [{ word, stem }]
  S.keyTerms = function (/** @type {any} */ text, /** @type {any} */ all) {
    /** @type {Record<string, number>} */ var seen = {};
    /** @type {{word: string, stem: string}[]} */ var out = [];
    var other = tongue !== "en", L = TONGUES[tongue];
    wordsOf(other ? String(text || "") : plain(text)).forEach(function (w) {
      var lw = w.toLowerCase().replace(/['’]s$/, "").replace(/^(\d+)(?:st|nd|rd|th)$/, "$1");
      var filler = other ? L.stop.has(L.ends ? fold(lw) : lw) : OFFLINE_STOP[lw];
      // two letters or fewer is noise unless it is written like a symbol: Na, K, pH, CO2
      var symbol = /\d/.test(lw) || (w !== lw && !filler);
      if (!all && (filler || (lw.length < 3 && !symbol && !(other && !L.ends && (lw.length > 1 || /[\u4e00-\u9fff]/.test(lw)))))) return;
      var st = canon(!other && symbol && SYMBOL[lw] || lw);
      if (seen[st]) return;
      seen[st] = 1; out.push({ word: w, stem: st });
    });
    // a very short answer ("A", "pH", "Na"): every word is a key term
    return out.length || all ? out : S.keyTerms(text, true);
  };
  // Which key terms a student's answer covers: { hit: [terms], miss: [terms], ratio }
  // Words the question already gives away don't count, unless nothing else is left.
  // Verbs and nouns that carry a sentence but no fact. They don't count where the answer has enough else.
  /** @type {Record<string, number>} */
  var LIGHT = {};
  "make let give get keep take show use go put cause become happen part thing something meet own next way order hold help each".split(" ").forEach(function (w) { LIGHT[canon(w)] = 1; });
  S.answerTerms = function (/** @type {string} */ answer, /** @type {string} */ question) {
    /** @type {any} */ var given = {}; var terms = S.keyTerms(answer);
    S.keyTerms(question || "").forEach(function (/** @type {any} */ t) { given[t.stem] = 1; });
    var own = terms.filter(function (/** @type {any} */ t) { return !given[t.stem]; });
    if (!own.length) return terms;
    // "In the stroma of the chloroplast": naming the stroma is the answer
    var place = tongue === "en" && /^\s*(?:in|on|at)\s+(?:the\s+)?([\p{L}\s-]{3,30}?)\s+of\s+(?:the\s+|an?\s+)?[\p{L}\s-]{3,30}[.\s]*$/iu.exec(answer);
    if (place) { var spot = S.keyTerms(place[1]).map(function (/** @type {any} */ t) { return t.stem; }), named = own.filter(function (/** @type {any} */ t) { return spot.indexOf(t.stem) >= 0; }); if (named.length) return named; }
    var heavy = tongue === "en" ? own.filter(function (/** @type {any} */ t) { return !LIGHT[t.stem]; }) : own;
    return heavy.length >= 3 ? heavy : own;
  };
  // said: the student's words, or the stems collected from earlier answers.
  S.keywordCheck = function (/** @type {any} */ answer, /** @type {any} */ said, /** @type {string} */ question) {
    var terms = S.answerTerms(answer, question), have = said && typeof said === "object" ? said : {};
    if (have !== said) {
      S.keyTerms(tongue === "en" ? expand(said, answer) : said).forEach(function (/** @type {any} */ t) { have[t.stem] = 1; });
      // the same word can be cut differently in another sentence
      if (tongue !== "en" && !TONGUES[tongue].ends) terms.forEach(function (/** @type {any} */ t) { if (t.stem.length > 1 && String(said || "").indexOf(t.stem) >= 0) have[t.stem] = 1; });
    }
    /** @type {any[]} */ var hit = [];
    /** @type {any[]} */ var miss = [];
    terms.forEach(function (/** @type {any} */ t) {
      var ok = have[t.stem] || Object.keys(have).some(function (h) { 
        // a one-word answer has to be that word, give or take a slip
        return typo(h, t.stem) || terms.length > 1 && h.length >= 5 && t.stem.length >= 5 && (h.indexOf(t.stem) === 0 || t.stem.indexOf(h) === 0); });
      (ok ? hit : miss).push(t);
    });
    return { hit: hit, miss: miss, ratio: terms.length ? hit.length / terms.length : 0 };
  };
  // The answer the offline tutor checks against: a cloze card's own deletions, else the back.
  S.offlineAnswer = function (/** @type {any} */ col, /** @type {any} */ card) {
    var note = col.note[card.nid], m = note && col.d.models[note.mid];
    if (m && m.cloze) {
      var re = new RegExp("\\{\\{c" + (card.ord + 1) + "::([\\s\\S]*?)(?:::[\\s\\S]*?)?\\}\\}", "g"), x;
    /** @type {string[]} */ var parts = [];
      (note.f || []).forEach(function (/** @type {any} */ f) { re.lastIndex = 0; while ((x = re.exec(f))) parts.push(K.stripHtml(x[1])); });
      if (parts.length) return cleanText(parts.join(" · "));
    }
    // a front/back note's own answer field, without the explanation or extra fields the back also shows
    var fi = m && card.ord === 0 && m.fields ? m.fields.findIndex(function (/** @type {any} */ f, /** @type {number} */ i) { return i > 0 && /^(answer|back)$/i.test(String(f.name || f)); }) : -1;
    if (fi > 0 && cleanText(K.stripHtml(note.f[fi] || ""))) return cleanText(K.stripHtml(note.f[fi]));
    return cleanText(col.renderCard(card).aText || "");
  };
  // The question as asked: the front field itself when the front only adds things
  // around it (a deck name, a tag), else everything the front shows.
  S.offlineQuestion = function (/** @type {any} */ col, /** @type {any} */ card) {
    var front = cleanText(col.renderCard(card).qText || ""), note = col.note[card.nid];
    var first = card.ord === 0 && note ? cleanText(K.stripHtml(note.f[0] || "")) : "";
    return first && front.indexOf(first) >= 0 ? first : front;
  };
  function maskWord(/** @type {any} */ w) { return w.slice(0, 1) + new Array(Math.min(10, Math.max(1, w.length - 1)) + 1).join("·"); }
  // The answer with key terms masked, except those whose stems are in `show`.
  function maskAnswer(/** @type {any} */ answer, /** @type {any} */ show, /** @type {any} */ terms) {
    /** @type {Record<string, number>} */ var isTerm = {};
    terms.forEach(function (/** @type {any} */ t) { isTerm[t.stem] = 1; });
    var out = "", at = 0;
    wordsOf(answer).forEach(function (/** @type {string} */ w) {
      var i = answer.indexOf(w, at); if (i < 0) return;
      var st = canon(w.toLowerCase().replace(/['’]s$/, ""));
      out += answer.slice(at, i) + (!isTerm[st] || show[st] ? w : maskWord(w)); at = i + w.length;
    });
    return out + answer.slice(at);
  }
  /** @type {any} */
  var offline = { cid: null };
  S.offlineReset = function () { offline = { cid: null }; };
  function stateFor(/** @type {any} */ card, /** @type {any} */ turns) {
    var studentTurns = (turns || []).filter(function (/** @type {any} */ t) { return t.who === "s"; }).length;
    if (offline.cid !== card.id || studentTurns <= 1 && offline.turns > 1) offline = { cid: card.id, hints: 0, tries: 0, best: null, phase: "answer", said: {}, heard: "", turns: 0 };
    offline.turns = studentTurns;
    return offline;
  }
  // The tutor's words in the app's language. {name} stands for what goes in.
  /** @param {string} text @param {Record<string, any>=} put @returns {string} */
  function T(text, put) {
    var t = host.onigiriPhrase ? host.onigiriPhrase(text) : text;
    return put ? t.replace(/\{(\w+)\}/g, function (/** @type {string} */ all, /** @type {string} */ k) { return put && put[k] != null ? String(put[k]) : all; }) : t;
  }
  /** Was one of these pressed, or typed in the app's language? @param {string} q @param {string[]} labels */
  function pressed(q, labels) { return labels.map(function (l) { return T(l).toLowerCase(); }).indexOf(q.toLowerCase()) + 1; }
  /** @param {string[]} labels */
  function say(labels) { return labels.map(function (l) { return T(l); }); }
  var COMPARE = "Compare with the card";
  // What can be pressed instead of typed
  var DEPTHS = ["Recalled it", "Could explain why", "Could apply it"], SAME_POINT = ["Yes", "Partly", "No"];
  var WANTS_HELP = /^(i don['’]t know|hint|help(?: me)?(?=[\s.!?]*$)|clue|tell me|give me the answer|show(?: me)?(?: the answer| it)?(?=[\s.!?]*$)|pista|no (?:lo )?s[eé](?!\p{L})|indice|je ne sais pas|hinweis|tipp|wei(?:ß|ss) (?:ich )?nicht|ich wei(?:ß|ss) (?:es )?nicht|dica|n[ãa]o sei|ヒント|わからない|分からない|提示|不知道|힌트|모르)/iu, DEEPER = /^go deeper/i;
  // A date, year or amount has to be the right one, however much else matches.
  function wrongNumber(/** @type {any[]} */ terms, /** @type {any[]} */ miss) {
    return terms.length <= 6 && miss.some(function (/** @type {any} */ t) { return /^\d+$/.test(t.word); });
  }
  /** What the word check and the model (js/meaning.js) make of an answer together:
   * "same", "clash", or "" to leave it to the words. The cut-offs come from
   * tests/fixtures/offline_answers.json; tools/answer_check scores them.
   * @param {string} answer @param {string} said @param {string} question @param {any} view */
  S.sameMeaning = function (answer, said, question, view) {
    var chk = S.keywordCheck(answer, said, question), against = S.contradictions(answer, said).length;
    if (!view || wrongNumber(S.answerTerms(answer, question), chk.miss)) return "";
    if (view.clash > 0.7 && view.same < 0.9) return "clash";
    if (against) return view.same > 0.98 && view.sameLow > 0.5 && view.clash < 0.1 ? "same" : "";
    return view.same > 0.98 && view.clash < 0.7 ? "same" : "";
  };
  /** The tutor's next message, with the model's view of the answer where it is turned on.
   * @param {any} col @param {any} card @param {any} input @param {any} turns @returns {Promise<any>} */
  S.offlineReply = async function (col, card, input, turns) {
    var st = stateFor(card, turns), q = cleanText(input || ""), verdict = "";
    // the model reads English only
    if (S.speakAs(S.offlineQuestion(col, card) + " " + S.offlineAnswer(col, card)) === "en" && S.meaning && S.meaning.on() && q && st.phase === "answer" && !WANTS_HELP.test(q) && !DEEPER.test(q)) {
      var answer = S.offlineAnswer(col, card), question = S.offlineQuestion(col, card), terms = S.answerTerms(answer, question);
      var words = S.keywordCheck(answer, q, question);
      // one or two words, a date: right words are enough, and the model is poor at spelling and symbols
      if (terms.length && !(terms.length <= 4 && words.ratio >= 0.6 && (terms.length <= 2 || /\d/.test(answer)))) {
        var tries = st.heard ? [q, st.heard + " " + q] : [q];
        for (var i = 0; i < tries.length && verdict !== "same"; i++) {
          var v = S.sameMeaning(answer, tries[i], question, await S.meaning.judge(question + " " + answer, question + " " + tries[i]));
          if (!i || v === "same") verdict = v;
        }
      }
    }
    return S.offlineTutor(col, card, input, turns, verdict);
  };
  // verdict: "same" or "clash" when the model has judged the answer (S.offlineReply)
  S.offlineTutor = function (/** @type {any} */ col, /** @type {any} */ card, /** @type {any} */ input, /** @type {any} */ turns, /** @type {string|undefined} */ verdict) {
    var answer = S.offlineAnswer(col, card), q = cleanText(input || ""), question = S.offlineQuestion(col, card);
    S.speakAs(question + " " + answer);
    var st = stateFor(card, turns);
    var terms = S.answerTerms(answer, question), N = terms.length;
    // the tutor covers the card, so its first message has to ask the question
    var ask = question ? "**" + question.slice(0, 600).replace(/\*/g, "") + "**\n\n" : "";
    function reply(/** @type {any} */ o) { return Object.assign({ done: false, grade: null, assisted: st.hints > 0, offline: true }, o); }
    function finish(/** @type {any} */ grade, /** @type {any} */ depth, /** @type {any} */ verdict, /** @type {any} */ extra) {
      st.phase = "done";
      var b = st.best || { hit: [], miss: terms };
      return reply(Object.assign({
        done: true, grade: grade, depth: depth || null, verdict: verdict,
        gotRight: b.same ? [T("Your answer means the same as the card.")] : b.hit.length ? [T("Key terms you used: {words}", { words: b.hit.slice(0, 12).map(function (/** @type {any} */ t) { return t.word; }).join(", ") })] : [],
        wrong: b.miss.length ? [T("Key terms you left out: {words}", { words: b.miss.slice(0, 12).map(function (/** @type {any} */ t) { return t.word; }).join(", ") })] : [],
        improve: st.hints ? [T("Hints used: {n}. Try it again from memory before your next review.", { n: st.hints })] : [],
        missed: b.miss.length ? T("Left out: {words}", { words: b.miss.slice(0, 6).map(function (/** @type {any} */ t) { return t.word; }).join(", ") }) : null,
        summary: (b.same ? T("Same meaning as the card.") : T("Key terms covered: {n} of {m}.", { n: b.hit.length, m: N })) + (st.hints ? " " + T("Hints used: {n}.", { n: st.hints }) : "")
      }, extra || {}));
    }
    if (!N) {
      // nothing to check against (a picture-only answer): rate it yourself
      if (/^[1-4]\b/.test(q)) return finish(+q[0], null, null, { summary: T("You rated this yourself.") });
      return reply({ message: ask + T("This answer has no words to check against. Say your answer aloud or in the box, reveal the card, then reply 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy).") });
    }
    if (st.phase === "done") return reply({ message: T("This card is finished. Rate it below, or move on.") });
    if (st.phase === "depth") {
      var at = pressed(q, DEPTHS), dm = at ? [0, String(at)] : /^\s*([123])\b/.exec(q) || (/recall/i.test(q) ? [0, "1"] : /explain/i.test(q) ? [0, "2"] : /apply/i.test(q) ? [0, "3"] : null);
      if (!dm) return reply({ choices: say(DEPTHS), message: T("How deep is it?") });
      var depth = +dm[1], ratio = st.best.ratio, grade;
      if (st.hints) grade = 1;
      else if (depth === 1 || ratio < 0.6 || st.slips) grade = 2;
      else if (depth === 3 && ratio >= 0.9 && !st.best.judged) grade = 4;
      else grade = 3;
      return finish(grade, depth, grade >= 3 ? "right" : grade === 2 ? "partly" : "wrong", {
        message: grade === 1 ? T("You got there with hints, so this one comes back soon. Read the answer once more and say it in your own words.") :
          grade === 2 ? T("Close enough to pass, but not secure: it comes back sooner.") :
          st.best.same ? T("Good. Your answer means the same as the card.") : T("Good. Your answer covered the key terms.")
      });
    }
    if (st.phase === "judge") {
      var at2 = pressed(q, SAME_POINT), said = at2 ? 4 - at2 : /^(?:y|yes|yeah|yep|same)\b/i.test(q) ? 3 : /^(?:part|half|almost|nearly|some)/i.test(q) ? 2 : /^(?:n|no|nope|not)\b/i.test(q) ? 1 : 0;
      if (!said) return reply({ choices: say(SAME_POINT), message: T("Does your answer make the same point as the card? Reply yes, partly or no.") });
      if (said === 1) return finish(1, 1, "wrong", { message: T("Then it comes back soon. Say the card's answer once in your own words before you move on.") });
      if (said === 2) return finish(st.hints ? 1 : 2, 1, "partly", { message: T("Partly right, so it comes back sooner. Say the part you left out before you move on.") });
      st.phase = "depth"; st.best = { hit: S.keywordCheck(answer, st.said, question).hit, miss: [], ratio: 1, same: true, judged: true };
      return reply({ choices: say(DEPTHS), message: T("Taken as right.") + " " + T("How deep is it?") });
    }
    // The card beside what was said, for the student to judge
    function compare(/** @type {string} */ lead) {
      st.phase = "judge"; st.best = st.best || S.keywordCheck(answer, st.said, question);
      return reply({ choices: say(SAME_POINT), message: lead + "**" + T("The card:") + "** " + answer.slice(0, 800) + "\n\n**" + T("You:") + "** " + st.heard.slice(0, 800) + "\n\n" + T("Does yours make the same point? Be strict: a missing step or a wrong direction is “partly” or “no”.") });
    }
    // enough of an answer to be right in other words
    function substantial() { return S.keyTerms(st.heard).length >= Math.min(3, N) && !/^(?:no idea|not sure|dunno|idk|pass|skip)\b/i.test(st.heard); }
    if (/^compare\b/i.test(q) || pressed(q, [COMPARE])) {
      if (st.heard) return compare("");
      return reply({ message: T("Answer first, then compare it with the card.") });
    }
    if (!q) {
      return reply({ message: ask + T("Offline tutor (no AI connected). Answer in your own words and I'll check it against the key terms. Type “hint” for a clue (it counts as help).") });
    }
    if (DEEPER.test(q)) {
      return reply({ message: T("What changes if you reverse the premise? Give a concrete counterexample, then explain where the original answer still holds.") });
    }
    if (WANTS_HELP.test(q)) {
      st.hints++;
      /** @type {Record<string, number>} */ var shown = {};
      Object.keys(st.said).forEach(function (k) { shown[k] = 1; });
      if (st.hints === 1) return reply({ assisted: true, message: T("Hint 1 of 4. Key terms in the answer: {n}. First letters:", { n: N }) + " " + terms.slice(0, 20).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join("  ") + (N > 20 ? " …" : "") });
      if (st.hints === 2) return reply({ assisted: true, message: T("Hint 2 of 4, the answer with its key terms masked:") + "\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      if (st.hints === 3) {
        terms.forEach(function (/** @type {any} */ t, /** @type {any} */ i) { if (i % 2 === 0) shown[t.stem] = 1; });
        return reply({ assisted: true, message: T("Hint 3 of 4, half the key terms shown:") + "\n\n" + maskAnswer(answer, shown, terms).slice(0, 600) });
      }
      st.phase = "depth"; st.best = st.best || { hit: [], miss: terms, ratio: 0 };
      return reply({ assisted: true, choices: say(DEPTHS), message: T("The answer:") + "\n\n" + answer.slice(0, 800) + "\n\n" + T("Say it back in your own words, then say how deep it is.") });
    }
    // said the wrong way round: name it, and don't let the other words carry the answer
    if (verdict === "same") {
      st.tries++; st.phase = "depth";
      st.best = { hit: S.keywordCheck(answer, q, question).hit, miss: [], ratio: 1, same: true };
      return reply({ choices: say(DEPTHS), message: T("That means the same as the card.") + " " + T("How deep is it?") });
    }
    var wrong = S.contradictions(answer, q);
    // "because they are big", when the card calls something else small: a size on its own
    // doesn't say what it describes, so it isn't the card the wrong way round.
    if (N > 2 && !S.keywordCheck(answer, q, question).hit.length) wrong = wrong.filter(function (/** @type {any} */ w) { return !SIZES.test(w.said); });
    // "the king wasn't above the law" for "subject to the law": a "not" the card lacks may be
    // the same thing put another way, so it is a question for the student, not a mistake.
    if (wrong.length && N > 1 && wrong.every(function (/** @type {any} */ w) { return /^not /.test(w.said); })) {
      st.tries++; st.heard = (st.heard + " " + q).trim();
      if (st.tries >= 3) return compare(T("I can't tell from the words whether this agrees with the card, so judge it yourself.") + "\n\n");
      return reply({ choices: say([COMPARE]), message: T("Check the direction: you say what is not so, and the card doesn't put it that way. If yours comes to the same thing, compare it with the card. If not, answer again.") });
    }
    if (wrong.length) {
      st.tries++; st.slips = (st.slips || 0) + 1; st.heard = (st.heard + " " + q).trim();
      st.best = st.best || S.keywordCheck(answer, st.said, question);
      if (st.tries >= 3) return finish(1, 1, "wrong", { message: T("The card says the opposite of “{words}”. Reveal the answer and compare it with yours: it comes back soon.", { words: wrong[0].said }) });
      return reply({ verdict: "wrong", message: T("Check the direction: you said “{words}”. The card says otherwise. Think it through and answer again.", { words: wrong[0].said }), choices: say([COMPARE]) });
    }
    if (verdict !== "same" && swapped(answer, q)) verdict = "clash";
    var chk = S.keywordCheck(answer, q, question);
    chk.hit.forEach(function (/** @type {any} */ t) { st.said[t.stem] = 1; });
    // what counts is everything said so far: a second try can add what the first left out
    var all = S.keywordCheck(answer, st.said, question);
    st.best = all; st.tries++; st.heard = (st.heard + " " + q).trim();
    var clash = verdict === "clash", number = wrongNumber(terms, all.miss);
    if (all.ratio >= 0.6 && !clash && !number) {
      st.phase = "depth";
      return reply({ choices: say(DEPTHS), message: T("Key terms covered: {n} of {m}.", { n: all.hit.length, m: N }) + (all.miss.length ? " " + T("Not yet: {words}.", { words: all.miss.slice(0, 5).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join(", ") }) : "") + " " + T("How deep is it?") });
    }
    if (st.tries >= 3 && !number && substantial()) return compare(T("I can't match this to the card by its words, so judge it yourself.") + "\n\n");
    if (st.tries >= 3) return finish(1, 1, "wrong", { message: T("Key terms covered: {n} of {m}.", { n: all.hit.length, m: N }) + " " + T("That was the third try. Reveal the answer and study the gap: it comes back soon.") });
    if (clash || number && all.ratio >= 0.6) return reply({ verdict: "wrong", message: number ? T("Close, but check the number and answer again.") : T("That doesn't agree with the card. Check each part of what you said, and answer again.") });
    return reply({ choices: substantial() ? say([COMPARE]) : null, message: T("Key terms covered: {n} of {m}.", { n: all.hit.length, m: N }) + " " + T("Still missing: {words}. Try again with what's missing, or type “hint”.", { words: all.miss.slice(0, 4).map(function (/** @type {any} */ t) { return maskWord(t.word); }).join(", ") }) + (substantial() ? " " + T("If you already said it in other words, compare it with the card.") : "") +
      (st.tries === 1 && tongue === "en" && S.meaning && !S.meaning.on() ? "\n\n" + T("This check looks for the card's own words. To have the meaning checked as well, turn on “Judge meaning too” in Settings › AI & tutor.") : "") });
  };

  // ------------------------------------------------------------ An AI tutor's first question
  // The part of the answer a first question gives away, or "". A word the question
  // already has is no secret. A short answer is given away by any telling word of its own,
  // a longer one by two that stand together in it or by half of them.
  S.givenAway = function (/** @type {string} */ message, /** @type {string} */ answer, /** @type {string} */ question) {
    S.speakAs(question + " " + answer);
    var secret = S.answerTerms(answer, question), order = S.keyTerms(answer);
    var known = S.keyTerms(question || "", true).map(function (/** @type {any} */ t) { return t.stem; });
    if (secret.every(function (/** @type {any} */ t) { return known.indexOf(t.stem) >= 0; })) return "";
    /** @type {Record<string, number>} */ var said = {};
    S.keyTerms(message, true).forEach(function (/** @type {any} */ t) { said[t.stem] = 1; });
    var out = secret.filter(function (/** @type {any} */ t) { return said[t.stem]; });
    if (!out.length) return "";
    var words = out.map(function (/** @type {any} */ t) { return t.word; });
    // one word is a secret only if it is telling: not Na, not "increases"
    // (in a middling answer it takes a longer one, like "potassium")
    var telling = out.filter(function (/** @type {any} */ t) { return t.word.length > (secret.length < 6 ? 5 : 7) && !OPPOSITE[t.stem]; });
    if (secret.length > 1 && secret.length < 12 && telling.length) return words.join(", ");
    if (secret.length === 2 && out.length === 1) return "";
    if (out.length * 2 >= secret.length) return words.join(", ");
    var stems = out.map(function (/** @type {any} */ t) { return t.stem; });
    for (var i = 1; i < order.length; i++) if (stems.indexOf(order[i - 1].stem) >= 0 && stems.indexOf(order[i].stem) >= 0) return words.join(", ");
    return "";
  };
  S.askAgain = function (/** @type {string} */ prompt, /** @type {string} */ message, /** @type {string} */ words) {
    return prompt + "\n\nYOUR FIRST QUESTION GAVE AWAY PART OF THE ANSWER (" + words + "):\n" + message.slice(0, 600) + "\n\nAsk a different first question that uses none of the answer's words or ideas. Reply with only the JSON object the instructions ask for.";
  };
  // The tutor's next reply. A first question that gives the answer away is asked for once more.
  S.askTutor = function (/** @type {any} */ app, /** @type {any} */ card, /** @type {any[]} */ turns, /** @type {any} */ opts) {
    var prompt = app.tutorPrompt(card, turns), tier = turns.length < 2 ? "quick" : "default";
    opts = Object.assign({ tutor: true }, opts);
    return app.ask(prompt, tier, opts).then(function (/** @type {any} */ v) {
      if (turns.length || !v || !v.message || app.settings().aiPhoneHandoffOnly) return v;
      var words = S.givenAway(v.message, S.offlineAnswer(app.col, card), app.cardFront(card));
      return words ? app.ask(S.askAgain(prompt, v.message, words), tier, opts).then(function (/** @type {any} */ w) { return w && w.message ? w : v; }, function (/** @type {any} */ e) { if (e && e.name === "AbortError") throw e; return v; }) : v;
    });
  };
})(typeof window === "undefined" ? globalThis : window);
