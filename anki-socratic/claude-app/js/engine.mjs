// The worker-compatible engines also run as standalone scripts in the
// package importer. Expose their installed APIs as module bindings here.
import "./core.js";
import "./colx.js";
import "./jobs.js";
import "./cardx.js";
import "./pages.js";
import "./store.js";
import "./inbox.js";
import "./apkg.js";
import "./sync.js";
export const core = window.OSRCore;
export const pages = window.OSRPages;
export const store = window.OSRStore;
export const Sync = window.OSRSync;
export const jobs = window.OSRJobs;
