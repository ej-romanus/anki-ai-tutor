// The app's shared globals: every name the 20-odd claude-app/js scripts pass
// to each other through window. This is the contract the move to ES modules
// (blueprint Stage 2C) replaces one name at a time; until then tsc checks every
// script against it (tsconfig.json, `npm run typecheck` in tools/).
// Add a name here when a script starts sharing it, and say who owns it.

/** Loosely typed module object: a script's public functions by name. */
type OSRModule = { [name: string]: any };

interface Navigator { standalone?: boolean }
interface Window {
  Promise: PromiseConstructor;
  OSRAI?: OSRModule;
  // ---- engines (pure logic)
  /** core.js: collection, FSRS-6, cloze, sanitizer */
  OSRCore: OSRModule & { Col: { new(data?: any, deferIndexes?: boolean): OSRCol; prototype: OSRCol } };
  /** cardx.js: MathJax→MathML, image occlusion, TTS */
  OSRCardX: OSRModule;
  /** store.js: IndexedDB persistence */
  OSRStore: OSRModule;
  /** sync.js: sync backends and the sync worker */
  OSRSync: OSRModule & {new(app: OSRModule): OSRModule};
  OSRSyncEnums: OSRModule;
  /** apkg.js / colpkg: Anki package import and export */
  OSRApkg: OSRModule;
  OSRColpkg: OSRModule;
  /** lazy PDF / Word text extractors (sandbox, coverage) */
  OSRPdfText: (file: File) => Promise<string>;
  OSRDocText: (data: Uint8Array) => Promise<string>;
  /** inbox.js, jobs.js */
  OSRInbox: OSRModule;
  OSRJobs: OSRModule;
  /** tools/diag (Stage 2C): redacted diagnostic export */
  OSRDiag: OSRModule;
  /** core/oplog (Stage 2C): op-log revlog merge */
  OSROplog: OSRModule;

  // ---- app shell and screens
  /** app.js: the running app (collection, settings, ask, tutor) */
  OSR: OSRModule & { col: OSRCol };
  /** pages.js: routes and per-page asset lists */
  OSRPages: OSRModule;
  /** tabs*.js: screen code (review, browse, add, stats, settings, ...) */
  OSRTabs: OSRModule & { _: OSRModule & { O: OSRModule & { col: OSRCol }; col: () => OSRCol } };
  /** oni/: the Onigiri-derived theme layer */
  OSROnigiri: OSRModule;
  /** oni/icons.js provides SVG markup and platform-specific shortcut labels. */
  OSRIcon: {
    (name: string, options?: {
      size?: number | string, stroke?: number | string, label?: string,
      parts?: string[], wrap?: string, cls?: string, style?: string
    }): string;
    has(name: string): boolean;
    body(name: string, parts?: string[]): string;
    names(): string[];
    url(name: string, color?: string): string;
    apple: boolean;
    mod: string;
    keys(spec: string): string;
  };
  OSRBundles: { [page: string]: string | string[] };
  OSRTrace: any;
  osrTrace: (...args: any[]) => void;
  osrDispose: any;
  osrHostListen: (...args: any[]) => any;
  __osrView: any;
  __osrRows: any;
  __osrExamKeys: any;
  __baOpts: any;
  __baSetActive: (...args: any[]) => any;
  __baSetEase: (...args: any[]) => any;
  __baEnterEdit: (...args: any[]) => any;

  // ---- build flags (set by companion/build/build.mjs)
  OSR_BUILD: any;
  OSR_INLINE: any;
  OSR_NO_AUTOSYNC: boolean;
  OSR_MS_IDS: boolean;
  __OSR_CSS__: any;

  // ---- hosts
  /** a Claude artifact host (window.claude) and its AI hook */
  claude: any;
  claudeUse: any;
  /** Anki's webview bridge (add-on) */
  pycmd: (cmd: string, cb?: (r: any) => void) => any;
  webkit: any;
  chrome: any;
  SpeechRecognition: any;
  webkitSpeechRecognition: any;
}
