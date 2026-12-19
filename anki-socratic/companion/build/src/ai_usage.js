// @ts-check
// Latency and cost controls: every AI call's time and rough size (4 characters a token),
// kept per day in settings.aiUsage. settings.aiDailyCap (0 = no limit) stops calls for the
// rest of the day; the tutor then falls back to offline hints.

function todayKey() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

/** @param {any} settings */
export function usageToday(settings) {
  const u = (settings && settings.aiUsage) || null;
  return u && u.day === todayKey() ? u : { day: todayKey(), calls: 0, inTok: 0, outTok: 0, ms: 0, last: null };
}

/** @param {any} settings */
export function overDailyCap(settings) {
  const cap = +((settings && settings.aiDailyCap) || 0);
  return cap > 0 && usageToday(settings).calls >= cap;
}

/** @param {any} settings @param {{ms?:number,inChars?:number,outChars?:number,model?:string,ok?:boolean}} entry */
export function recordUsage(settings, entry) {
  if (!settings) return;
  const u = usageToday(settings), inTok = Math.round((entry.inChars || 0) / 4), outTok = Math.round((entry.outChars || 0) / 4);
  u.calls++;
  u.inTok += inTok;
  u.outTok += outTok;
  u.ms += entry.ms || 0;
  u.last = { ms: entry.ms || 0, model: entry.model || "", inTok, outTok, ok: entry.ok !== false };
  settings.aiUsage = u;
}

/** @param {any} settings */
export function usageLine(settings) {
  const u = usageToday(settings);
  if (!u.calls) return "No AI calls yet today.";
  /** @param {number} n */
  const k = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n));
  const cap = +((settings && settings.aiDailyCap) || 0);
  return "Today: " + u.calls + (cap ? " of " + cap : "") + (u.calls === 1 ? " AI call" : " AI calls") +
    " · about " + k(u.inTok) + " tokens sent, " + k(u.outTok) + " received · average " + (u.ms / u.calls / 1000).toFixed(1) + " s" +
    (u.last ? " · last " + (u.last.ms / 1000).toFixed(1) + " s" + (u.last.model ? " (" + u.last.model + ")" : "") : "");
}
