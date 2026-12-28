// A sync that finds most of the collection missing from Anki (a new profile, an emptied
// account) makes a backup before it removes anything here, and removes nothing without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function fixture(kept) {
  const window = { backups: [] };
  window.OSRStore = { saveAll() {}, backup: async (why) => { window.backups.push([why, col.d.notes.length]); return kept; } };
  const context = vm.createContext({ window, console, setTimeout });
  for (const f of ['core', 'colx', 'sync']) vm.runInContext(read('claude-app/js/' + f + '.js'), context);
  const K = window.OSRCore, col = new K.Col(), deck = col.deckId('Biology', true);
  for (let i = 0; i < 60; i++) {
    const note = col.addNote('basic', ['Q' + i, 'A' + i], deck, []);
    note.anki = 1000 + i; delete note.dirty; delete note.fdirty;
    col.cardsOf[note.id].forEach((c) => { c.anki = 5000 + i; delete c.dirty; });
  }
  col.addNote('basic', ['only here', 'x'], deck, []);
  col.reindex();
  const sync = new window.OSRSync({ col, changed() {} });
  sync.call = async (tool) => {
    assert.equal(tool, 'pull_notes');
    return { notes: [], next: null };
  };
  const pull = (from) => sync.pullNotes({ noteIds: Array.from({ length: 60 - from }, (_, i) => 1000 + from + i) });
  return { col, sync, window, pull };
}

test('a few notes deleted in Anki go without a backup', async () => {
  const { col, window, pull, sync } = fixture(true);
  await pull(5);
  assert.equal(col.d.notes.length, 56);
  assert.deepEqual(window.backups, []);
  assert.equal(sync.removed, '');
  assert.equal(col.d.sync.deletedNotes.length, 0, 'they are not sent back to Anki as deletions');
});

test('most of them gone: a backup first, and the sync says so', async () => {
  const { col, window, pull, sync } = fixture(true);
  await pull(60);
  assert.equal(col.d.notes.map((n) => n.f[0]).join(), 'only here');
  assert.equal(JSON.stringify(window.backups), JSON.stringify([['Before a sync removed 60 notes', 61]]));
  assert.match(sync.removed, /60 notes that Anki no longer has.*Data & backup/);
});

test('no backup possible: nothing is removed', async () => {
  const { col, pull } = fixture(false);
  await assert.rejects(pull(60), /none were removed/);
  assert.equal(col.d.notes.length, 61);
});

test("Browse keeps a question's first word when it matches the deck's name", () => {
  const { col } = fixture(true), deck = col.deckId('Biology::Cells', true);
  const text = (note) => col.listText(col.cardsOf[note.id][0]).question;
  assert.equal(text(col.addNote('basic', ['Cells divide by what process?', 'Mitosis'], deck, [])), 'Cells divide by what process?');
  const model = JSON.parse(JSON.stringify(col.d.models.basic));
  model.tmpls[0].q = '{{Subdeck}} {{Front}}';
  col.d.models.titled = model;
  assert.equal(text(col.addNote('titled', ['divide by what process?', 'Mitosis'], deck, [])), 'divide by what process?');
});
