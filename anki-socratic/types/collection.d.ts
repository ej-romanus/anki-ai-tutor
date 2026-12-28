// The collection: what a deck, note, card and review are, and what a collection can do.
// core.js and colx.js implement OSRCol; every screen reads it as OSR.col.
// Ids are millisecond timestamps, as in Anki. Dates of review cards are day numbers.

/** Records by id (or by another key). */
type OSRById<T> = { [id: string | number]: T };

interface OSRDeck {
  id: number;
  /** full name, with "::" between levels */
  name: string;
  /** preset id ("a…" once it is matched with one in Anki) */
  conf: number | string;
  /** a filtered deck: its search and order */
  dyn?: any;
  dirty?: number;
  [extra: string]: any;
}

/** Deck options preset. Missing values are filled from DEFAULT_CONF in core.js. */
interface OSRPreset {
  id: number | string; name: string;
  newPerDay: number; revPerDay: number;
  /** minutes */
  learnSteps: number[]; relearnSteps: number[];
  retention: number; maxIvl: number;
  leechFails: number; leechAction: string;
  /** FSRS weights, or null for the defaults */
  w: number[] | null;
  easyDays: number[];
  [extra: string]: any;
}

interface OSRTemplate { name: string; q: string; a: string; [extra: string]: any }
interface OSRNotetype {
  name: string; fields: string[]; tmpls: OSRTemplate[];
  cloze?: any; css?: string; sortf?: number;
  [extra: string]: any;
}

interface OSRNote {
  id: number;
  /** key of its note type in OSRData.models */
  mid: string;
  /** field values, as HTML */
  f: string[];
  tags: string[];
  /** seconds */
  mod: number;
  /** the stored chunk it lives in */
  k?: number;
  dirty?: number;
  [extra: string]: any;
}

interface OSRCard {
  id: number; nid: number; did: number;
  /** template index, or cloze number - 1 */
  ord: number;
  /** 0 new, 1 learning, 2 review, 3 relearning */
  type: number;
  /** -3 hidden by hand, -2 buried, -1 suspended, 0 new, 1 learning, 2 review, 3 day learning */
  queue: number;
  due: number;
  /** days, or minus seconds while learning */
  ivl: number;
  left: number; reps: number; lapses: number; flags: number; mod: number;
  /** FSRS stability and difficulty */
  s?: number | null; d?: number | null;
  /** home deck and due day while in a filtered deck */
  odid?: number; odue?: number;
  /** ms */
  lastReview?: number;
  dirty?: number;
  [extra: string]: any;
}

/** A card, or a stand-in with only what a template needs (previews). */
type OSRCardLike = Partial<OSRCard> & { nid: number; ord: number };

interface OSRReview {
  /** ms */
  id: number; cid: number;
  /** 1 Again, 2 Hard, 3 Good, 4 Easy, 0 rescheduled by hand */
  ease: number;
  ivl: number; lastIvl: number;
  /** ms spent */
  time: number;
  /** 0 learn, 1 review, 2 relearn, 3 filtered, 4 manual */
  type: number;
  confidence?: string;
  [extra: string]: any;
}

/** What FSRS remembers about a card: stability in days, difficulty 1 to 10. */
interface OSRMemory { s: number; d: number }

/** Browse search: a piece of what was typed, and the tree made of the pieces. */
interface OSRToken { t: string; v?: string }
interface OSRTerm {
  op: "all" | "term" | "not" | "and" | "or";
  /** a term's text */
  v: string;
  a: OSRTerm; b: OSRTerm;
}
type OSRTest = (c: OSRCard, note: OSRNote) => any;

/** One card's history for the FSRS optimizer: days since the review before, and the ratings. */
interface OSRSeq { cid: number; dt: number[]; r: number[] }

/** Says what a long job is doing, in words. */
type OSRProgress = ((text: string) => void) | null | undefined;
/** What Anki's side of a sync sends or gets. Not checked: it comes from other programs and versions. */
type OSRWire = any;

/** Everything that is saved. */
interface OSRData {
  /** the day the collection was made */
  crt: number;
  conf: { rollover: number; curDeck: number; nextPos: number; [extra: string]: any };
  decks: OSRDeck[]; dconf: OSRPreset[]; models: OSRById<OSRNotetype>;
  notes: OSRNote[]; cards: OSRCard[]; revlog: OSRReview[];
  dayCounts: any; tasks: any[]; sync: any;
  settings?: any; sources?: any[]; tutorLog?: any[]; readings?: any[]; mistakeNotes?: any; exams?: any;
  [extra: string]: any;
}

/** Deck counts, and lists of cards to study. */
interface OSRCounts { new: number; learn: number; due: number; [extra: string]: any }
type OSRDid = number | string;

interface OSRCol {
  d: OSRData;
  deck: OSRById<OSRDeck>; deckByName: OSRById<OSRDeck>;
  note: OSRById<OSRNote>; card: OSRById<OSRCard>; cardsOf: OSRById<OSRCard[]>;
  revByCard: OSRById<OSRReview[]>;
  undo: any[];
  /** what changed since the last save */
  dirty: any;
  /** goes up with every change, so results can be cached */
  gen: number; viewGen?: number;
  /** another window saved: this copy saves nothing more (store.js) */
  retired?: boolean;

  // ---- core.js
  reindex(defer?: any): void;
  touchView(): void;
  touch(note?: OSRNote | null): void;
  confFor(did: OSRDid | undefined): OSRPreset;
  cconf(c: OSRCard): OSRPreset;
  decksSorted(): OSRDeck[];
  deckId(name: string, create?: boolean): any;
  children(did: OSRDid, all?: boolean): OSRDeck[];
  hiddenDeckIds(): any;
  setDeckHidden(did: OSRDid, on: any): void;
  subtreeIds(did: OSRDid): any;
  renameDeck(did: OSRDid, newName: string): void;
  reparent(did: OSRDid, target: OSRDid | null): void;
  emptyDyn(did: OSRDid): number;
  deleteDeck(did: OSRDid): any;
  addNote(mid: string, fields: any[], did: number, tags?: string[], chunk?: number): OSRNote;
  _newCard(note: OSRNote, ord: number, did: number): OSRCard;
  ords(note: { mid: string; f: string[]; [extra: string]: any }): number[];
  beforeEdit(note: OSRNote): any;
  updateNote(note: OSRNote, fields?: any, tags?: any): any;
  deleteNote(nid: number, quiet?: boolean): any;
  deleteNotes(nids: number[]): any;
  tmplFor(c: OSRCardLike, note?: OSRNote): OSRTemplate;
  /** c and opts.note may be stand-ins with only what a template needs (previews) */
  renderCard(c: OSRCardLike, opts?: any): any;
  renderCardEditable(c: OSRCard, opts?: any): any;
  summaryInput(): any;
  summaryCached(): any;
  revToday(): any;
  limits(root: OSRDid): any;
  unburyOld(): any;
  queue(root: OSRDid): any;
  _patchQueue(ag: any, c: OSRCard, before: any, buried: any[]): any;
  buildQueue(root: OSRDid): any;
  dynQueue(did: OSRDid): any;
  counts(root: OSRDid): any;
  treeCounts(): any;
  nextCard(root: OSRDid): any;
  nextStates(c: OSRCard, opts?: any): any;
  answer(c: OSRCard, ease: number, ms?: number, opts?: any): any;
  _ridUsed(rid: number): any;
  undoLast(): any;
  returnHome(c: OSRCard): void;
  dueByDay(): any;
  pickIvl(ivl: number, min: number, max: number, seed: any, cf: OSRPreset): number;
  suspend(cids: number[], on: any): void;
  bury(cids: number[]): void;
  hide(cids: number[], mode?: any): void;
  unhide(cids: number[]): void;
  isHidden(c: OSRCard): boolean;
  forget(cids: number[]): void;
  setDue(cids: number[], days: any): void;
  setDeck(cids: number[], did: number): void;
  flag(cids: number[], n: number): void;
  reviewsByDay(): any;
  stateCounts(dids?: any): any;
  retrievability(c: OSRCard): any;

  // ---- colx.js
  compileTerm(raw: string): OSRTest;
  search(q: string): any;
  allTags(): { tag: string; n: number }[];
  setTags(note: OSRNote, tags: string[]): void;
  renameTag(from: string, to: string): any;
  removeTag(tag: string): any;
  findReplace(nids: number[], find: string, repl: string, opts?: any): any;
  findDupes(mid: string, fieldIdx: number, nids?: number[] | null): any;
  indexNote(n: OSRNote): any;
  indexBatch(count: number): any;
  isDupe(mid: string, first: string, exceptNid?: number): any;
  listText(c: OSRCard): string;
  browseRows(query: string, notes: any, sort: string, dir: any): any;
  reposition(cids: number[], start: number, step: number, random?: any, shift?: any): any;
  models(): any;
  noteCount(mid: string): number;
  addModel(from: string, name: string): any;
  uniqueModelName(name: string): string;
  renameModel(key: string, name: string): void;
  deleteModel(key: string): any;
  addField(key: string, name: string): any;
  renameField(key: string, idx: number, name: string): any;
  removeField(key: string, idx: number): any;
  moveField(key: string, from: number, to: number): any;
  addTemplate(key: string, name?: string): any;
  removeTemplate(key: string, idx: number): any;
  moveTemplate(key: string, from: number, to: number): any;
  setTemplate(key: string, idx: number, side: string, text: string): any;
  setSortField(key: string, idx: number): any;
  regenerate(key: string): any;
  changeNotetype(nids: number[], newKey: string, fieldMap: any, tmplMap: any): any;
  emptyCards(): any;
  deleteCards(cids: number[]): any;
  checkDatabase(): any;
  createDyn(name: string, opts?: any): any;
  rebuildDyn(did: OSRDid): any;
  trainingSet(dids: any): any;
  recomputeMemory(confId: number | string, reschedule?: any): any;
  replayCards(ids: any): any;
  postpone(did: OSRDid, n: number): any;
  advance(did: OSRDid, n: number): any;
  disperseSiblings(did: OSRDid): any;
  timeEstimate(counts: any): any;
  [extra: string]: any;
}
