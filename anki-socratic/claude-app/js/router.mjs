// Only stable screens have shareable links. Review and deck options require
// session state. Pairing hashes belong exclusively to the native bridge.
const pages = new Set(["add","browse","stats","settings","import","notetypes","appearance","profile","exam","reading"]);

/** @param {string} command */
export function destination(command) {
  return command==="decks" ? "home" : pages.has(command) ? command : null;
}

/** @param {string} page */
export function usesShell(page) {
  return page==="home" || page==="options" || pages.has(page);
}

/** @param {string} hash */
export function fromHash(hash) {
  const value = hash.slice(1);
  if (value.startsWith("pair")) return null;
  if (value==="preferences") return "settings";
  return pages.has(value) ? value : "home";
}

/**
 * @param {Window} win
 * @param {() => string | null} current
 * @param {(page:string) => void} navigate
 */
export function createRouter(win,current,navigate) {
  const read = () => fromHash(win.location.hash);
  function restore() {
    const page = read(), active = current();
    if (active && page && active !== page) navigate(page);
  }
  win.addEventListener("hashchange",restore);
  return {
    initial: () => read() || "home",
    dispose: () => win.removeEventListener("hashchange",restore),
    /** @param {string} page @param {boolean} replace */
    commit(page,replace) {
      if (read()===null || (!pages.has(page) && page!=="home")) return;
      const url = win.location;
      const target = page==="home" ? "" : "#" + (page==="settings" ? "preferences" : page);
      if (target===url.hash) return;
      // Canonicalize old links in place without breaking Forward.
      const method = replace || read()===page ? "replaceState" : "pushState";
      try { win.history[method](null,"",url.pathname+url.search+target); }
      catch { /* Some embedded viewers disallow history changes. */ }
    }
  };
}
