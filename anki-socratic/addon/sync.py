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
              changes and deletions; presets, note types (fields and
              templates matched by position), notes moved to another
              note type, and images pasted into notes

A card reviewed in Anki after the app's last pull keeps Anki's schedule:
the app's reviews of it are still recorded, and it is reported back as a
conflict. Everything runs on Anki's main thread against the open
collection; Anki's own AnkiWeb sync then carries it to other devices.
"""

from __future__ import annotations

import base64
import os
import time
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
        # display order, audio, timer, auto advance and easy days
        "newGather": _int(conf.get("newGatherPriority")), "newSort": _int(conf.get("newSortOrder")),
        "reviewSort": _int(conf.get("reviewOrder")), "newMix": _int(conf.get("newMix")),
        "interdayMix": _int(conf.get("interdayLearningMix")), "buryInterday": bool(conf.get("buryInterdayLearning", False)),
        "autoplay": bool(conf.get("autoplay", True)), "replayQ": bool(conf.get("replayq", True)),
        "showTimer": bool(conf.get("timer", 0)), "maxAnswerSecs": _int(conf.get("maxTaken"), 60),
        "secsQ": float(conf.get("secondsToShowQuestion") or 0), "secsA": float(conf.get("secondsToShowAnswer") or 0),
        "questionAction": _int(conf.get("questionAction")), "answerAction": _int(conf.get("answerAction")),
        "waitAudio": bool(conf.get("waitForAudio", True)),
        "easyDays": [float(x) for x in (conf.get("easyDaysPercentages") or [1.0] * 7)][:7],
    }


def _model_dict(m: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": m["id"], "name": m["name"], "cloze": m.get("type") == 1,
        "fields": [f["name"] for f in m["flds"]],
        "tmpls": [{"name": t["name"], "q": t["qfmt"], "a": t["afmt"]} for t in m["tmpls"]],
        "css": m.get("css", ""), "sortf": _int(m.get("sortf")),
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
                      "dyn": bool(deck.get("dyn")), "collapsed": bool(deck.get("collapsed")), "desc": deck.get("desc", "")})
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
        # Anki's own clock, so the app's "changed since" mark doesn't depend on the device's
        "now": int(time.time()),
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
    # "after" (the last note id of the page before) pages by id, so notes added or deleted
    # between pages can't shift the pages and skip or repeat notes, as an offset can.
    after = _int(args.get("after"))
    if after:
        offset = 0
    limit = max(1, min(PAGE, _int(args.get("limit"), PAGE)))
    where = []
    if after:
        where.append(f"n.id > {after}")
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
            card = {"id": cid, "did": did, "ord": ord_, "type": ctype, "queue": queue, "ivl": ivl, "factor": factor,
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
        notes.append({"id": nid, "guid": note.guid, "mid": note.mid, "f": list(note.fields), "tags": list(note.tags),
                      "mod": note.mod, "cards": cards})
    full = len(nids) == limit
    return {"notes": notes, "offset": offset, "next": offset + len(nids) if full else None,
            "after": nids[-1] if full else None}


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

STOCK = {"basic": "Basic", "reversed": "Basic (and reversed card)", "optional": "Basic (optional reversed card)",
         "typein": "Basic (type in the answer)", "cloze": "Cloze", "io": "Image Occlusion"}
_made_models: dict[str, int] = {}  # the app's note types made in Anki during this run
MEDIA_IN_MAX = 8_000_000


def _apply_preset(conf: dict[str, Any], p: dict[str, Any]) -> None:
    """The app's preset onto an Anki deck config dict."""
    if p.get("name"):
        conf["name"] = str(p["name"])[:200]
    new, rev, lapse = conf.setdefault("new", {}), conf.setdefault("rev", {}), conf.setdefault("lapse", {})
    if "newPerDay" in p:
        new["perDay"] = max(0, _int(p["newPerDay"], 20))
    if "revPerDay" in p:
        rev["perDay"] = max(0, _int(p["revPerDay"], 200))
    if isinstance(p.get("learnSteps"), list):
        new["delays"] = [max(0.0, float(x)) for x in p["learnSteps"]][:20]
    if isinstance(p.get("relearnSteps"), list):
        lapse["delays"] = [max(0.0, float(x)) for x in p["relearnSteps"]][:20]
    if p.get("retention"):
        conf["desiredRetention"] = min(0.99, max(0.7, float(p["retention"])))
    if "maxIvl" in p:
        rev["maxIvl"] = max(1, _int(p["maxIvl"], 36500))
    if "leechFails" in p:
        lapse["leechFails"] = max(0, _int(p["leechFails"], 8))
    if "leechAction" in p:
        lapse["leechAction"] = 0 if p["leechAction"] == "suspend" else 1
    for src, dst, part in (("buryNew", "bury", new), ("buryRev", "bury", rev)):
        if src in p:
            part[dst] = bool(p[src])
    w = p.get("w")
    if isinstance(w, list) and len(w) >= 19:
        conf["fsrsParams6" if len(w) >= 21 else "fsrsParams5"] = [float(x) for x in w]
    keys = {"newGather": "newGatherPriority", "newSort": "newSortOrder", "reviewSort": "reviewOrder", "newMix": "newMix",
            "interdayMix": "interdayLearningMix", "questionAction": "questionAction", "answerAction": "answerAction",
            "maxAnswerSecs": "maxTaken"}
    for src, dst in keys.items():
        if src in p:
            conf[dst] = _int(p[src])
    for src, dst in (("buryInterday", "buryInterdayLearning"), ("autoplay", "autoplay"), ("replayQ", "replayq"), ("waitAudio", "waitForAudio")):
        if src in p:
            conf[dst] = bool(p[src])
    if "showTimer" in p:
        conf["timer"] = 1 if p["showTimer"] else 0
    for src, dst in (("secsQ", "secondsToShowQuestion"), ("secsA", "secondsToShowAnswer")):
        if src in p:
            conf[dst] = max(0.0, float(p[src] or 0))
    if isinstance(p.get("easyDays"), list) and len(p["easyDays"]) == 7:
        conf["easyDaysPercentages"] = [min(1.0, max(0.0, float(x))) for x in p["easyDays"]]


def _push_presets(col: Any, presets: list[Any], out: dict[str, Any]) -> None:
    for p in presets[:200]:
        if not isinstance(p, dict):
            continue
        aid = _int(p.get("anki"))
        conf = col.decks.get_config(aid) if aid else None
        if not conf:
            conf = col.decks.add_config(str(p.get("name") or "Preset"))
        _apply_preset(conf, p)
        col.decks.update_config(conf)
        out["presets"][str(p.get("id"))] = conf["id"]


def _push_models(col: Any, models: list[Any], out: dict[str, Any]) -> None:
    """Note types made or changed in the app. Existing fields and templates
    are matched by their original position, so notes keep their content."""
    for mo in models[:50]:
        if not isinstance(mo, dict) or not mo.get("fields") or not mo.get("tmpls"):
            continue
        aid = _int(mo.get("anki"))
        m = col.models.get(aid) if aid else None
        fresh = m is None
        if fresh:
            m = col.models.new(str(mo.get("name") or "Note type"))
            m["type"] = 1 if mo.get("cloze") else 0
            m["flds"], m["tmpls"] = [], []
        old_f = {f["ord"]: f for f in m["flds"]}
        flds = []
        for f in mo["fields"]:
            o = f.get("ord")
            fd = old_f.get(_int(o)) if o is not None and not fresh else None
            if fd is None:
                fd = col.models.new_field(str(f.get("name") or "Field"))
            fd["name"] = str(f.get("name") or fd["name"])
            flds.append(fd)
        old_t = {t["ord"]: t for t in m["tmpls"]}
        tmpls = []
        for t in (mo["tmpls"][:1] if mo.get("cloze") else mo["tmpls"]):
            o = t.get("ord")
            td = old_t.get(_int(o)) if o is not None and not fresh else None
            if td is None:
                td = col.models.new_template(str(t.get("name") or "Card"))
            td["name"] = str(t.get("name") or td["name"])
            td["qfmt"], td["afmt"] = str(t.get("q") or ""), str(t.get("a") or "")
            tmpls.append(td)
        m["flds"], m["tmpls"] = flds, tmpls
        m["name"] = str(mo.get("name") or m["name"])
        m["css"] = str(mo.get("css") or "")
        m["sortf"] = max(0, min(len(flds) - 1, _int(mo.get("sortf"))))
        if fresh:
            mid = col.models.add_dict(m).id
        else:
            col.models.update_dict(m)
            mid = m["id"]
        out["models"][str(mo.get("key"))] = mid
        _made_models[str(mo.get("key"))] = mid


def _push_retype(col: Any, items: list[Any], out: dict[str, Any]) -> None:
    for r in items[:100]:
        if not isinstance(r, dict):
            continue
        old = _int(r.get("fromAnki"))
        new = _int(r.get("toAnki")) or _int(out["models"].get(str(r.get("to")))) or _int(_made_models.get(str(r.get("to"))))
        if not new and r.get("toKind"):
            new = _model_for(col, {"kind": r.get("toKind")})["id"]
        if not old or not new or not col.models.get(old) or not col.models.get(new):
            continue
        nids = [_int(x) for x in (r.get("notes") or [])]
        nids = [n for n in nids if col.db.scalar("select 1 from notes where id = ? and mid = ?", n, old)]
        if not nids:
            continue
        info = col.models.change_notetype_info(old_notetype_id=old, new_notetype_id=new)
        req = info.input
        req.note_ids.extend(nids)
        nf = [_int(x, -1) for x in (r.get("fields") or [])]
        if len(nf) == len(req.new_fields):
            del req.new_fields[:]
            req.new_fields.extend(nf)
        nt = [_int(x, -1) for x in (r.get("tmpls") or [])]
        if not req.is_cloze and len(nt) == len(req.new_templates):
            del req.new_templates[:]
            req.new_templates.extend(nt)
        col.models.change_notetype_of_notes(req)
        out["retyped"] += len(nids)


def _push_media(col: Any, files: list[Any], out: dict[str, Any]) -> None:
    for f in files[:20]:
        if not isinstance(f, dict):
            continue
        name = os.path.basename(str(f.get("name") or ""))
        if not name or name.startswith(".") or name != str(f.get("name")):
            continue
        try:
            data = base64.b64decode(str(f.get("data") or ""), validate=True)
        except Exception:
            continue
        if not data or len(data) > MEDIA_IN_MAX:
            continue
        out["media"][name] = col.media.write_data(name, data)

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
    key = local.get("modelKey")
    if key and key in _made_models:
        m = col.models.get(_made_models[key])
        if m:
            return m
    std = STOCK.get(kind or "", "Basic")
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
    # A collision with another card shifts the ID. A retry must find the
    # previously shifted review before it allocates another ID.
    while (owner := col.db.scalar("select cid from revlog where id = ?", rid)) is not None:
        if owner == cid:
            return False
        rid += 1
    col.db.execute("insert into revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) values (?,?,?,?,?,?,?,?,?)",
                   rid, cid, col.usn(), max(1, min(4, _int(r.get("ease"), 3))), _int(r.get("ivl")),
                   _int(r.get("lastIvl")), _int(r.get("factor")), max(0, min(60000, _int(r.get("time")))),
                   max(0, min(4, _int(r.get("type")))))
    return True


def push(col: Any, args: dict[str, Any]) -> dict[str, Any]:
    since = _int(args.get("lastPull"))  # Unix seconds of the app's last pull
    out: dict[str, Any] = {"decks": {}, "notes": {}, "conflicts": [], "missing": [], "reviews": 0,
                           "notesAdded": 0, "notesEdited": 0, "cardsChanged": 0, "deleted": 0,
                           "presets": {}, "models": {}, "media": {}, "retyped": 0}
    _push_presets(col, list(args.get("presets") or []), out)
    _push_models(col, list(args.get("models") or []), out)
    _push_media(col, list(args.get("media") or []), out)

    def preset_of(value: Any) -> int:
        key = str(value)
        if key in out["presets"]:
            return int(out["presets"][key])
        if key.startswith("a"):
            key = key[1:]
        cid = _int(key)
        return cid if cid and col.decks.get_config(cid) else 0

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
            aid = col.decks.id(name)
            out["decks"][str(d.get("id"))] = aid
        deck = col.decks.get(aid)
        changed = False
        if d.get("conf") is not None and not deck.get("dyn"):
            conf_id = preset_of(d["conf"])
            if conf_id and deck.get("conf") != conf_id:
                deck["conf"] = conf_id
                changed = True
        if isinstance(d.get("desc"), str) and deck.get("desc", "") != d["desc"]:
            deck["desc"] = d["desc"]
            changed = True
        if changed:
            col.decks.save(deck)

    _push_retype(col, list(args.get("retype") or []), out)

    def deck_of(value: Any) -> int:
        key = str(value)
        if key in out["decks"]:
            return int(out["decks"][key])
        did = _int(value)
        return did if did and col.decks.get(did, default=False) else 1

    # notes made in the app
    card_map: dict[str, int] = {}
    for n in (args.get("notesNew") or [])[:MAX_PUSH]:
        guid = str(n.get("guid") or "")[:64]
        known = col.db.scalar("select id from notes where guid = ?", guid) if guid else None
        if known:
            # already in Anki (from a package the app exported, or a push whose
            # answer was lost): map it, never add it twice
            cards = {}
            for lc in (n.get("cards") or []):
                ord_ = _int(lc.get("ord"))
                cid = col.db.scalar("select id from cards where nid = ? and ord = ?", known, ord_)
                if not cid:
                    col.after_note_updates([known], mark_modified=False, generate_cards=True)
                    cid = col.db.scalar("select id from cards where nid = ? and ord = ?", known, ord_)
                if cid:
                    cards[str(lc.get("id"))] = cid
                    card_map[str(lc.get("id"))] = cid
            out["notes"][str(n.get("id"))] = {"nid": known, "cards": cards}
            out["notesKnown"] = out.get("notesKnown", 0) + 1
            continue
        m = _model_for(col, n)
        note = col.new_note(m)
        if guid:
            note.guid = guid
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
        newer = since and note.mod > since and note.mod > _int(n.get("mod"))
        fields = list(n.get("f") or [])
        base = n.get("base")
        if (isinstance(base, dict) and isinstance(base.get("fields"), list)
                and len(base["fields"]) == len(fields) == len(note.fields)
                and isinstance(base.get("tags"), list) and isinstance(n.get("tags"), list)):
            # Only send the local delta over the current Anki state. Independent
            # edits commute, retries are idempotent, same-field conflicts are reported.
            for i, old in enumerate(base["fields"]):
                value = str(fields[i])
                if value == old or value == note.fields[i]:
                    continue
                if note.fields[i] != old:
                    out["conflicts"].append({"note": nid, "field": i, "kept": "anki" if newer else "app"})
                    if newer:
                        continue
                note.fields[i] = value
            old_tags = {str(t).casefold() for t in base["tags"]}
            local = {str(t).casefold(): str(t) for t in n["tags"]}
            merged = {t.casefold(): t for t in note.tags if t.casefold() not in old_tags - local.keys()}
            merged.update({key: value for key, value in local.items() if key not in old_tags})
            note.tags = list(merged.values())
        else:
            if newer:
                out["conflicts"].append({"note": nid, "kept": "anki"})
                continue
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
        if not cid and _int(c.get("nid")):
            # a new card of a note Anki already has (a new template, a new
            # cloze number, or a changed note type): Anki makes it, we map it
            anid, aord = _int(c.get("nid")), _int(c.get("ord"))
            if col.db.scalar("select 1 from notes where id = ?", anid):
                cid = col.db.scalar("select id from cards where nid = ? and ord = ?", anid, aord)
                if not cid:
                    col.after_note_updates([anid], mark_modified=False, generate_cards=True)
                    cid = col.db.scalar("select id from cards where nid = ? and ord = ?", anid, aord)
                if cid:
                    out.setdefault("cardIds", {})[key] = cid
                    c = dict(c, new=True)
        if not cid:
            out["missing"].append(key)
            continue
        try:
            card = col.get_card(cid)
        except Exception:
            out["missing"].append(cid)
            continue
        reviews = [r for r in (c.get("reviews") or []) if isinstance(r, dict)]
        last_local = max((_int(r.get("id")) for r in reviews), default=0)
        last_anki = col.db.scalar("select max(id) from revlog where cid = ?", cid) or 0
        conflict = bool(since) and (card.mod > since or last_anki > since * 1000) and not c.get("new")
        for r in reviews:
            if _insert_revlog(col, cid, r):
                out["reviews"] += 1
        # Whose schedule stands: with reviews on both sides, the side with the latest review
        # (the app's newest review against Anki's newest, so an app review after Anki's keeps
        # the app's schedule even if the app also reviewed earlier). With no app reviews,
        # Anki's schedule stays. Flags, deck moves, suspends and buries are separate from the
        # schedule and come over either way.
        keep_anki = conflict and (not reviews or last_anki > last_local)
        st = c.get("state")
        previous_queue = card.queue
        if keep_anki:
            if isinstance(st, dict) and _int(st.get("queue")) < 0:
                card.queue = _int(st.get("queue"))
        elif isinstance(st, dict):
            _apply_state(col, card, st)
        if c.get("did") is not None:
            card.did = deck_of(c["did"])
        if conflict and previous_queue < 0 and not c.get("queueEdited"):
            card.queue = previous_queue
        elif keep_anki and c.get("queueEdited") and isinstance(st, dict):
            card.queue = _int(st.get("queue"))
        if conflict and last_anki > since * 1000 and reviews and col.get_config("fsrs", False) and hasattr(col, "compute_memory_state"):
            # Replay both devices' reviews with Anki's own scheduler and preset.
            state = col.compute_memory_state(cid)
            if state.stability and state.difficulty:
                from anki.cards import FSRSMemoryState
                card.memory_state = FSRSMemoryState(stability=state.stability, difficulty=state.difficulty)
        if "flags" in c and (not conflict or c.get("flagEdited", True)):
            card.flags = max(0, min(7, _int(c["flags"])))
        col.update_card(card, skip_undo_entry=True)
        out["cardsChanged"] += 1
        if keep_anki:
            out["conflicts"].append({"card": cid, "kept": "anki" if reviews else "anki-schedule"})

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
    cids = [_int(x) for x in (args.get("cardsDelete") or [])[:MAX_PUSH] if _int(x)]
    cids = [c for c in cids if col.db.scalar("select 1 from cards where id = ?", c)]
    if cids:
        col.remove_cards_and_orphaned_notes(cids)
        out["deleted"] += len(cids)
    out["modelsKept"] = []
    for mid in (args.get("modelsDelete") or [])[:50]:
        mid = _int(mid)
        m = col.models.get(mid) if mid else None
        if not m:
            continue
        if col.models.use_count(m):  # Anki still has notes of this type the app didn't delete
            out["modelsKept"].append(mid)
            continue
        col.models.remove(mid)
        out["deleted"] += 1
    return out
