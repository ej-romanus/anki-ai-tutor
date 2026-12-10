"""Two-way sync between Anki and the offline Socratic Review app.

The claude.ai app keeps its own copy of the user's decks and schedules
them with FSRS while Anki is out of reach (weeks on a phone, say). When
the Mac is back, the app calls these through the bridge:

  pull_meta   decks, presets, note types, Anki's "today", all-time
              review counts per day, and the ids of every note in the
              chosen decks (so the app can drop notes deleted in Anki)
  pull_notes  notes with their cards' scheduling, a page at a time,
              optionally only those changed since the last pull
  pull_revlog recent review history, a page at a time
  push        the app's offline work: reviews (written to the revlog
              with their real times, the card left as the app's FSRS
              scheduled it), new and edited notes, card changes, deck
              changes and deletions

A card reviewed in Anki after the app's last pull keeps Anki's schedule:
the app's reviews of it are still recorded, and it is reported back as a
conflict. Everything runs on Anki's main thread against the open
collection; Anki's own AnkiWeb sync then carries it to other devices.
"""

from __future__ import annotations

import base64
import os
from typing import Any, Optional

PAGE = 400  # notes per pull_notes page
REVLOG_PAGE = 5000
MAX_PUSH = 2000  # items per push list
MEDIA_MAX = 1_500_000


class SyncError(Exception):
    pass


def _int(v: Any, default: int = 0) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def _steps(lst: Any) -> list[float]:
    return [float(x) for x in (lst or [])]


def _config_dict(col: Any, conf: dict[str, Any]) -> dict[str, Any]:
    new, rev, lapse = conf.get("new", {}), conf.get("rev", {}), conf.get("lapse", {})
    w = conf.get("fsrsParams6") or conf.get("fsrsParams5") or conf.get("fsrsWeights") or []
    return {
        "id": conf["id"], "name": conf.get("name", ""),
        "newPerDay": _int(new.get("perDay"), 20), "revPerDay": _int(rev.get("perDay"), 200),
        "learnSteps": _steps(new.get("delays", [1, 10])), "relearnSteps": _steps(lapse.get("delays", [10])),
        "retention": float(conf.get("desiredRetention") or 0.9),
        "maxIvl": _int(rev.get("maxIvl"), 36500),
        "leechFails": _int(lapse.get("leechFails"), 8),
        "leechAction": "suspend" if _int(lapse.get("leechAction"), 1) == 0 else "tag",
        "buryNew": bool(new.get("bury", False)), "buryRev": bool(rev.get("bury", False)),
        "newOrder": "random" if _int(new.get("order"), 1) == 0 else "due",
        "w": [float(x) for x in w] if len(w) >= 17 else None,
    }


def _model_dict(m: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": m["id"], "name": m["name"], "cloze": m.get("type") == 1,
        "fields": [f["name"] for f in m["flds"]],
        "tmpls": [{"name": t["name"], "q": t["qfmt"], "a": t["afmt"]} for t in m["tmpls"]],
        "css": m.get("css", ""),
    }


def _deck_ids(col: Any, decks: Any) -> Optional[list[int]]:
    """The chosen decks with all their subdecks; None means every deck."""
    if not decks:
        return None
    out: set[int] = set()
    for d in decks:
        did = _int(d)
        if not col.decks.get(did, default=False):
            continue
        out.add(did)
        for _name, child in col.decks.children(did):
            out.add(int(child))
    return sorted(out)


def _in(ids: list[int]) -> str:
    return "(" + ",".join(str(int(i)) for i in ids) + ")"


def _days_ago_sql(col: Any) -> str:
    cutoff = int(col.sched.day_cutoff)
    return f"cast(({cutoff} - 1 - id/1000) / 86400 as int)"


def pull_meta(col: Any, args: dict[str, Any], onigiri: Any = None) -> dict[str, Any]:
    dids = _deck_ids(col, args.get("decks"))
    decks = []
    for d in col.decks.all_names_and_ids(include_filtered=True):
        deck = col.decks.get(d.id)
        decks.append({"id": d.id, "name": d.name, "conf": deck.get("conf", 1) if not deck.get("dyn") else 1,
                      "dyn": bool(deck.get("dyn")), "collapsed": bool(deck.get("collapsed"))})
    where = f"where did in {_in(dids)}" if dids is not None else ""
    note_ids = col.db.list(f"select distinct nid from cards {where}")
    counts = {str(k): v for k, v in col.db.all(f"select {_days_ago_sql(col)} as d, count() from revlog group by d")}
    out = {
        "today": col.sched.today, "dayCutoff": col.sched.day_cutoff,
        "rollover": _int(col.get_config("rollover", 4), 4),
        "fsrs": bool(col.get_config("fsrs", False)),
        "decks": decks,
        "configs": [_config_dict(col, c) for c in col.decks.all_config()],
        "models": [_model_dict(m) for m in col.models.all()],
        "noteIds": note_ids,
        "daysAgo": counts,
        "cardCount": col.card_count(),
    }
    if onigiri is not None:
        try:
            out["onigiri"] = onigiri()
        except Exception:
            out["onigiri"] = None
    return out


def _last_reviews(col: Any, cids: list[int]) -> dict[int, int]:
    if not cids:
        return {}
    return {cid: rid for cid, rid in col.db.all(f"select cid, max(id) from revlog where cid in {_in(cids)} group by cid")}


def pull_notes(col: Any, args: dict[str, Any]) -> dict[str, Any]:
    dids = _deck_ids(col, args.get("decks"))
    since = _int(args.get("since"))
    offset = max(0, _int(args.get("offset")))
    limit = max(1, min(PAGE, _int(args.get("limit"), PAGE)))
    where = []
    if dids is not None:
        where.append(f"c.did in {_in(dids)}")
    if since:
        where.append(f"(c.mod > {since} or n.mod > {since})")
    sql = ("select distinct n.id from notes n join cards c on c.nid = n.id"
           + (" where " + " and ".join(where) if where else "") + " order by n.id limit ? offset ?")
    nids = col.db.list(sql, limit, offset)
    notes = []
    today = col.sched.today
    all_cids: list[int] = []
    rows: dict[int, list[Any]] = {}
    if nids:
        for row in col.db.all(f"select id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, left, flags, mod, odid, odue "
                              f"from cards where nid in {_in(nids)}"):
            rows.setdefault(row[1], []).append(row)
            all_cids.append(row[0])
    last = _last_reviews(col, all_cids)
    for nid in nids:
        note = col.get_note(nid)
        cards = []
        for (cid, _nid, did, ord_, ctype, queue, due, ivl, factor, reps, lapses, left, flags, mod, odid, odue) in rows.get(nid, []):
            if odid:  # in a filtered deck: report its home deck and real due
                did, due = odid, odue
            card = {"id": cid, "did": did, "ord": ord_, "type": ctype, "queue": queue, "ivl": ivl,
                    "reps": reps, "lapses": lapses, "left": left % 1000, "flags": flags, "mod": mod}
            if queue in (2, 3) or (queue in (-1, -2, -3) and ctype == 2):
                card["dueDays"] = due - today
            elif queue == 1 or (queue < 0 and ctype in (1, 3) and due > 1_000_000_000):
                card["dueSecs"] = due
            else:
                card["pos"] = due
            try:
                ms = col.get_card(cid).memory_state
                if ms is not None and ms.stability:
                    card["s"], card["d"] = round(ms.stability, 4), round(ms.difficulty, 4)
            except Exception:
                pass
            if cid in last:
                card["lastReview"] = last[cid] // 1000
            cards.append(card)
        notes.append({"id": nid, "mid": note.mid, "f": list(note.fields), "tags": list(note.tags),
                      "mod": note.mod, "cards": cards})
    return {"notes": notes, "offset": offset, "next": offset + len(nids) if len(nids) == limit else None}


def pull_revlog(col: Any, args: dict[str, Any]) -> dict[str, Any]:
    days = max(1, min(3650, _int(args.get("days"), 365)))
    offset = max(0, _int(args.get("offset")))
    since_ms = (int(col.sched.day_cutoff) - days * 86400) * 1000
    rows = col.db.all("select id, cid, ease, ivl, lastIvl, time, type from revlog where id > ? order by id limit ? offset ?",
                      since_ms, REVLOG_PAGE, offset)
    return {"revlog": rows, "next": offset + len(rows) if len(rows) == REVLOG_PAGE else None}


def media(col: Any, args: dict[str, Any]) -> dict[str, Any]:
    name = str(args.get("name") or "")
    base = os.path.basename(name)
    if not base or base != name or base.startswith("."):
        raise SyncError("Give a media file name from a card.")
    path = os.path.join(col.media.dir(), base)
    if not os.path.isfile(path):
        return {"name": base, "missing": True}
    if os.path.getsize(path) > MEDIA_MAX:
        return {"name": base, "tooBig": True}
    with open(path, "rb") as f:
        return {"name": base, "data": base64.b64encode(f.read()).decode("ascii")}


# ------------------------------------------------------------------ push

def _model_for(col: Any, local: dict[str, Any]) -> dict[str, Any]:
    """The Anki note type for a note made in the app."""
    mid = local.get("ankiMid")
    if mid:
        m = col.models.get(_int(mid))
        if m:
            return m
    kind = local.get("kind")
    if kind == "socratic":
        from .cards import ensure_notetype
        return ensure_notetype(col)
    std = {"basic": "Basic", "reversed": "Basic (and reversed card)", "cloze": "Cloze"}.get(kind or "", "Basic")
    m = col.models.by_name(std)
    if m:
        return m
    from anki import stdmodels  # renamed or deleted: make a fresh standard type
    for name, fn in stdmodels.get_stock_notetypes(col):
        if name == std:
            col.models.add_dict(fn(col))
            return col.models.by_name(std)
    return col.models.by_name("Basic")


def _apply_state(col: Any, card: Any, st: dict[str, Any]) -> None:
    today = col.sched.today
    ctype, queue = _int(st.get("type")), _int(st.get("queue"))
    card.type, card.queue = ctype, queue
    if "dueDays" in st:
        card.due = today + _int(st["dueDays"])
    elif "dueSecs" in st:
        card.due = _int(st["dueSecs"])
    if "ivl" in st:
        card.ivl = max(0, _int(st["ivl"]))
    for key in ("reps", "lapses"):
        if key in st:
            setattr(card, key, max(0, _int(st[key])))
    if "stepsLeft" in st:
        card.left = max(0, _int(st["stepsLeft"]))
    if st.get("s") and st.get("d"):
        try:
            from anki.cards import FSRSMemoryState
            card.memory_state = FSRSMemoryState(stability=float(st["s"]), difficulty=float(st["d"]))
        except Exception:
            pass
    if ctype == 2 and not card.factor:
        card.factor = 2500
    card.odid = 0
    card.odue = 0


def _insert_revlog(col: Any, cid: int, r: dict[str, Any]) -> bool:
    rid = _int(r.get("id"))
    if rid <= 0:
        return False
    if col.db.scalar("select 1 from revlog where id = ? and cid = ?", rid, cid):
        return False  # already pushed
    while col.db.scalar("select 1 from revlog where id = ?", rid):
        rid += 1
    col.db.execute("insert into revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) values (?,?,?,?,?,?,?,?,?)",
                   rid, cid, col.usn(), max(1, min(4, _int(r.get("ease"), 3))), _int(r.get("ivl")),
                   _int(r.get("lastIvl")), _int(r.get("factor")), max(0, min(60000, _int(r.get("time")))),
                   max(0, min(4, _int(r.get("type")))))
    return True


def push(col: Any, args: dict[str, Any]) -> dict[str, Any]:
    since = _int(args.get("lastPull"))  # Unix seconds of the app's last pull
    out: dict[str, Any] = {"decks": {}, "notes": {}, "conflicts": [], "missing": [], "reviews": 0,
                           "notesAdded": 0, "notesEdited": 0, "cardsChanged": 0, "deleted": 0}

    # decks: created or renamed in the app
    for d in (args.get("decks") or [])[:MAX_PUSH]:
        name = str(d.get("name") or "").strip()
        if not name:
            continue
        aid = _int(d.get("anki"))
        if aid and col.decks.get(aid, default=False):
            deck = col.decks.get(aid)
            if deck["name"] != name:
                col.decks.rename(deck, name)
            out["decks"][str(d.get("id"))] = aid
        else:
            out["decks"][str(d.get("id"))] = col.decks.id(name)

    def deck_of(value: Any) -> int:
        key = str(value)
        if key in out["decks"]:
            return int(out["decks"][key])
        did = _int(value)
        return did if did and col.decks.get(did, default=False) else 1

    # notes made in the app
    card_map: dict[str, int] = {}
    for n in (args.get("notesNew") or [])[:MAX_PUSH]:
        m = _model_for(col, n)
        note = col.new_note(m)
        fields = list(n.get("f") or [])
        for i in range(min(len(fields), len(note.fields))):
            note.fields[i] = str(fields[i])
        note.tags = [str(t) for t in (n.get("tags") or [])]
        col.add_note(note, deck_of(n.get("did")))
        cards = {}
        local_cards = {int(c.get("ord", 0)): c for c in (n.get("cards") or [])}
        for card in note.cards():
            lc = local_cards.get(card.ord)
            if lc is not None:
                if lc.get("did") is not None:
                    card.did = deck_of(lc["did"])
                    col.update_card(card, skip_undo_entry=True)
                cards[str(lc.get("id"))] = card.id
                card_map[str(lc.get("id"))] = card.id
        out["notes"][str(n.get("id"))] = {"nid": note.id, "cards": cards}
        out["notesAdded"] += 1

    # edited notes: the newer edit wins
    for n in (args.get("notesEdit") or [])[:MAX_PUSH]:
        nid = _int(n.get("anki"))
        try:
            note = col.get_note(nid)
        except Exception:
            out["missing"].append(nid)
            continue
        if since and note.mod > since and note.mod > _int(n.get("mod")):
            out["conflicts"].append({"note": nid, "kept": "anki"})
            continue
        fields = list(n.get("f") or [])
        for i in range(min(len(fields), len(note.fields))):
            note.fields[i] = str(fields[i])
        if isinstance(n.get("tags"), list):
            note.tags = [str(t) for t in n["tags"]]
        col.update_note(note, skip_undo_entry=True)
        out["notesEdited"] += 1

    # cards: reviews and other changes, one entry per card
    for c in (args.get("cards") or [])[:MAX_PUSH]:
        key = str(c.get("id"))
        cid = card_map.get(key) or _int(c.get("anki"))
        try:
            card = col.get_card(cid)
        except Exception:
            out["missing"].append(cid)
            continue
        reviews = [r for r in (c.get("reviews") or []) if isinstance(r, dict)]
        first_local = min((_int(r.get("id")) for r in reviews), default=0)
        last_anki = col.db.scalar("select max(id) from revlog where cid = ?", cid) or 0
        conflict = bool(since) and (card.mod > since or last_anki > since * 1000) and not c.get("new")
        for r in reviews:
            if _insert_revlog(col, cid, r):
                out["reviews"] += 1
        if conflict and last_anki > first_local:
            out["conflicts"].append({"card": cid, "kept": "anki"})
            continue
        st = c.get("state")
        if isinstance(st, dict):
            _apply_state(col, card, st)
        if c.get("did") is not None:
            card.did = deck_of(c["did"])
        if "flags" in c:
            card.flags = max(0, min(7, _int(c["flags"])))
        col.update_card(card, skip_undo_entry=True)
        out["cardsChanged"] += 1

    # deletions
    gone = [_int(x) for x in (args.get("notesDelete") or [])[:MAX_PUSH] if _int(x)]
    gone = [nid for nid in gone if col.db.scalar("select 1 from notes where id = ?", nid)]
    if gone:
        col.remove_notes(gone)
        out["deleted"] += len(gone)
    for did in (args.get("decksDelete") or [])[:200]:
        did = _int(did)
        if did and did != 1 and col.decks.get(did, default=False):
            col.decks.remove([did])
            out["deleted"] += 1
    return out
