import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function fixture() {
  const context = vm.createContext({ window: {} });
  for (const file of ["core", "colx", "pages"])
    vm.runInContext(readFileSync(new URL("../claude-app/js/" + file + ".js", import.meta.url), "utf8"), context);
  const { OSRCore: K, OSRPages: pages } = context.window;
  const col = new K.Col();
  const child = col.deckId("Default::A10", true);
  const nested = col.deckId("Default::A2::B", true);
  col.addNote("basic", ["Q", "A"], child);
  col.addNote("basic", ["Second", "A"], nested);
  return { col, child, nested, K, pages };
}

test("deck ordering and descendant lists follow edits", () => {
  const { col, child, nested } = fixture();
  assert.equal(col.decksSorted()[1].name, "Default::A2");
  assert.equal(col.children(1).length, 2);
  assert.equal(col.children(1, true).length, 3);
  col.renameDeck(child, "Other");
  assert.equal(col.children(1).length, 1);
  col.deckId("Default::More", true);
  assert.equal(col.children(1).length, 2);
  col.setDeckHidden(nested, true);
  assert.equal(col.treeCounts()[1].new, 0);
  col.setDeckHidden(nested, false);
  assert.equal(col.treeCounts()[1].new, 1);
});

test("rows, totals and history caches follow grade, undo and day rollover", () => {
  const { col, child, K, pages } = fixture();
  const cfg = pages.cfg();
  const now = Date.now();
  K.clock.now = () => now;
  const rows = pages.deckTree(col, 1);
  const stats = pages.standing(col, cfg);
  assert.equal(pages.deckTree(col, 1), rows);
  assert.equal(pages.standing(col, cfg), stats);
  const card = col.nextCard(child).card;
  col.answer(card, 3, 500);
  assert.equal(col.revToday().byDeck[child], 1);
  assert.equal(pages.deckTree(col, 1)[0].done, 1);
  assert.equal(pages.standing(col, cfg).today, 1);
  assert.equal(col.undoLast(), card);
  assert.equal(pages.standing(col, cfg).today, 0);
  col.answer(card, 4, 1000);
  assert.equal(col.revToday().ms, 1000);
  K.clock.now = () => now + 86400000;
  assert.equal(pages.standing(col, cfg).today, 0);
  assert.equal(pages.deckTree(col, 1)[0].done, 0);
  assert.equal(col.revToday().n, 0);
});

test("filtered learning counts expire at the learn-ahead boundary", () => {
  const { col, child, K } = fixture();
  let clock = Date.now();
  K.clock.now = () => clock;
  col.deck[child].dyn = 1;
  const card = col.d.cards[0];
  card.queue = 1;
  card.due = K.nowS() + 1201;
  col.touch();
  assert.equal(col.treeCounts()[child].learn, 0);
  clock += 1000;
  assert.equal(col.treeCounts()[child].learn, 1);
});

test("simple indexed searches match compound syntax after edits", () => {
  const { col, child } = fixture();
  const n = col.d.notes[0], c = col.cardsOf[n.id][0];
  col.updateNote(n, ["First", "Answer"], ["Topic::Kid"]);
  col.flag([c.id], 3);
  for (const term of ["deck:Default", "deck:Default::A10", "tag:Topic", "tag:none", "is:new", "flag:3", "is:review"])
    assert.deepEqual(col.search(term), col.search("(" + term + ") deck:*"), term);
  assert.equal(col.listText(c).question, "First");
  assert.ok(col.isDupe(n.mid, "First"));
  assert.ok(!col.isDupe(n.mid, "First", n.id));
  col.updateNote(n, ["Rewritten", "Second"], []);
  assert.equal(col.search("tag:Topic").length, 0);
  assert.equal(col.listText(c).question, "Rewritten");
  assert.ok(!col.isDupe(n.mid, "First"));
  assert.equal(col.browseRows("deck:Default", false, "question", 1).length, 2);
  assert.equal(col.nextCard(child).card, c);
});

test("queue and progress buckets invalidate on grade, undo and rollover", () => {
  const { col, child, K } = fixture();
  let now = Date.now();
  K.clock.now = () => now;
  const q = col.queue(child);
  col.touchView();
  assert.equal(col.queue(child), q);
  col._summary = K.summary(col.summaryInput());
  const card = col.nextCard(child).card;
  col.answer(card, 3, 700);
  assert.notEqual(col.queue(child), q);
  assert.deepEqual(col.summaryCached(), K.summary(col.summaryInput()));
  assert.equal(col.undoLast(), card);
  assert.equal(col.summaryCached(), null);
  col._summary = K.summary(col.summaryInput());
  now += 86400000;
  assert.equal(col.summaryCached(), null);
});

test("escaped deck names match literally and repeated stars stay fast", () => {
  const { col } = fixture();
  const odd = col.deckId("My_Deck*1", true), other = col.deckId("MyXDeckZZ1", true);
  col.addNote("basic", ["Lit", "A"], odd);
  col.addNote("basic", ["Other", "A"], other);
  // what the Browse sidebar builds for "My_Deck*1": _ and * escaped
  assert.equal(col.search('"deck:My\\_Deck\\*1"').length, 1);
  assert.equal(col.search("deck:My_Deck*1").length, 2);
  col.addNote("basic", ["a" + "x".repeat(4000) + "c", "A"], odd);
  const t = Date.now();
  col.search("a*********************b");
  assert.ok(Date.now() - t < 1000);
});

test("deferred indexes see immediate edits and cannot replace a rebuilt index", () => {
  const {col,K} = fixture();
  for (let i=0;i<5000;i++) col.addNote("basic",["Q"+i,"A"],1,[]);
  const copy = new K.Col(col.d,true);
  assert(copy.indexWork);
  const work = copy.indexWork;
  for (const chunk of work) assert.equal(chunk(),false);
  const added = copy.addNote("basic",["Fresh","B"],1,[]);
  const first = copy.d.cards[0];
  assert.equal(copy.card[first.id],first);
  assert.equal(copy.note[added.id],added);
  assert.equal(copy.cardsOf[added.id].length,1);
  for (const chunk of work) assert.equal(chunk(),true);
  assert.equal(copy.cardsOf[added.id].length,1);
  const previous = new K.Col(col.d,true);
  previous.reindex();
  assert.equal(previous.indexWork,null);
  assert.equal(previous.card[first.id],first);
});
