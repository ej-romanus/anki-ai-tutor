# Browser performance checks

Install Playwright and its Chromium browser in a local test environment. From
`anki-socratic/`, run the following with the Playwright module on `NODE_PATH`.

```sh
node tools/perf/measure.cjs claude-app 1
CHECK=1 node tools/perf/measure.cjs claude-app 4
CHECK=1 node tools/perf/measure.cjs "companion/dist/Socratic Review.html" 4
TOUCH=1 CHECK=1 node tools/perf/measure.cjs companion/dist/web 1
```

The script serves only the chosen directory or file on loopback. It creates
a fresh browser context, blocks external requests, disables automatic sync
and uses a synthetic 530-deck, 20,000-card collection.

Each switch reports synchronous work and elapsed time through mount plus
two animation frames, in milliseconds. Grade time ends when the next card
is assigned. These are local measurements. A 4× CPU slowdown does not
simulate Safari or a physical iPad. Run against a checkout of the previous
version without `CHECK` for comparison.

`CHECK=1` verifies sidebar reuse, collapse and expand, search persistence,
grading, undo and reload. The hosted build also tests reopening offline.
Set `FIXTURE` to a synthetic .colpkg (for example the one created by
`companion/build/test_colpkg.mjs`) to exercise lazy loading of SQLite.

## Roadmap workload

Run these from anki-socratic after building the app.

```sh
CARDS=100000 DECKS=1000 ROADMAP=1 node tools/perf/measure.cjs "companion/dist/Socratic Review.html" 4
CARDS=100000 DECKS=1000 ROADMAP=1 STARTUP=1 node tools/perf/measure.cjs "companion/dist/Socratic Review.html" 4
```

ROADMAP checks grade-to-next-card below 16 ms, each measured view through
two animation frames at or below 100 ms and median saved-collection reload
below 100 ms. Reload ends at the first deck row. These are synthetic browser
measurements. They do not measure device launch or every input. CI records
the large run separately from its existing functional and regression checks.
