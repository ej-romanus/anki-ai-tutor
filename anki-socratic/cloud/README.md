# Syncing the app with AnkiWeb from a cloud session

The claude.ai app normally syncs through Anki on your computer. When that
computer isn't on, a Claude cloud session can do the same job with Anki's own
sync code. (Someone with only the app and AnkiMobile can also sync through a
`.colpkg` file inside the app itself, with no cloud session: see "With only
the app" in the main README.)

1. It reads the app's collection from your Claude account to a file.
2. It downloads your collection from AnkiWeb into the cloud machine.
3. It runs the app itself (headless) on that snapshot, and the app's own sync
   talks to this add-on's bridge on the downloaded copy: your reviews (with
   their real times), new and edited notes, suspensions and deck changes go
   in, and what changed in Anki comes back.
4. It syncs the copy up to AnkiWeb, so AnkiMobile, AnkiDroid and Anki on your
   computer get it at their next sync.
5. Only after AnkiWeb has accepted it, it leaves the changes for the app as
   "inbox" documents in your Claude account. The app applies them the next
   time it opens and tells you what came in.

Anything you do in the app between steps 1 and 5 stays as you left it: the
app applies a change only where its copy still matches the snapshot, and
sends your newer work at the next sync.

## What you set up once

- A cloud environment whose network allows `sync.ankiweb.net` (and package
  registries, for `pip install anki`). The "Anki tutor" environment has this.
- Your AnkiWeb login as two environment variables in that environment's
  settings: `ANKIWEB_USER` and `ANKIWEB_PASS`. You type them there yourself;
  never paste them into a chat. A session started after you add them sees them.
- This repository attached to the session.

AnkiWeb sometimes moves an account to another sync host (`syncN.ankiweb.net`).
If the runner reports a blocked host, allow that exact host in the
environment's network settings.

## The procedure (for Claude, in the cloud session)

Ask the person before step 4 of a first sync of a big collection, and before
any `--allow-full-upload`.

1. `pip install anki` if `python -c "import anki"` fails. Node and Playwright
   are already on the machine.
2. Find the app's storage path with `db_whoami` on the Socratic Review
   artifact: the collection is `data/users/<user id>/lists/osr`. Read it with
   `db_list` (`as_file: true`, `limit: 1000`, every page) and note the file
   path.
3. Run:

   ```bash
   python anki-socratic/cloud/ankiweb_sync.py --snapshot SNAPSHOT_FILE --out /tmp/osr-inbox --user USER_ID
   ```

   The last line is a JSON report. Exit codes: 0 done; 1 failed (AnkiWeb and
   the app are unchanged); 2 the AnkiWeb variables are missing; 3 the app
   hasn't applied the previous inbox yet (ask the person to open the app
   once, then start again from step 2); 4 AnkiWeb wants a full upload because
   a note type's fields or cards changed (ask the person, then run again with
   `--allow-full-upload`; their other devices then download the collection).
4. If the report has `files`: write each one with `db_write`, one call per
   file, op `set`, path `data/users/<user id>/lists/osr/<key>`, data the
   file's `doc` exactly as it is (no `ifVersion`: these are new documents).
   Then read the collection again with `db_list` as a file and run
   `node anki-socratic/cloud/verify_inbox.js /tmp/osr-inbox NEW_SNAPSHOT_FILE`.
   Rewrite any part it lists as missing or different, then check again.
   The app also refuses a damaged part, so a mistake can't reach the
   collection.
5. If the report has `backup` instead (the changes were too big to pass
   through storage writes, as on a first sync of a big collection): send that
   file to the person with SendUserFile, and ask them to restore it in the app
   (Settings ▸ Your data ▸ Restore a backup…, then choose the file) before
   they study there again. It holds the synced collection; restoring replaces
   what the app has, which is what was just synced.
6. Tell the person what went to AnkiWeb (`report.push`) and what the app will
   bring in.

`--push-only` sends the app's work to AnkiWeb and brings back only the
bookkeeping (which notes and cards Anki now has), for a quick, small run.
`--no-upload` is a dry run: nothing goes to AnkiWeb and no inbox is written.

## Limits

- Pictures on cards made in Anki aren't copied into the app this way; the app
  shows them after a sync through Anki on your computer. Pictures you add in
  the app (image occlusion) do go to AnkiWeb; the first media sync of a cloud
  machine also downloads your media, so it takes longer.
- Each run starts from a fresh download when the cloud machine is new.
- The inbox documents travel through Claude's storage tools, so a routine
  sync (a day's reviews) costs a few thousand characters; a first sync of a
  big collection goes as a backup file instead.

## Tests

`cloudtest`-style checks run the whole loop against Anki's own sync server
(`python -m anki.syncserver` with `SYNC_USER1=user:pass`) in place of
AnkiWeb, using `--endpoint http://127.0.0.1:PORT/`.
