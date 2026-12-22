#!/usr/bin/env python3
"""
studio.py — the batch studio: one tracker, one board, one schedule step (stdlib only).

batch-tracker.csv is the single source of truth. Each row is one Short, moving through:
  idea -> script -> visuals -> voice -> final -> scheduled -> live -> measured
(`live` and `measured` are read off the schedule time and the day-7 columns, not set by hand.)

Run from the repo root:
  python3 tools/studio.py status                     # the board, in the terminal
  python3 tools/studio.py stage DAY STAGE [--final PATH] [--folder NAME] [--note TEXT]
  python3 tools/studio.py script DAY [DAY ...]       # the VO lines, approval state, budget left
  python3 tools/studio.py script DAY ... --approve   # OWNER ONLY: OK the VO text (voice may then spend)
  python3 tools/studio.py script DAY --auto          # autonomous mode: approve on a fact-check PASS
  python3 tools/studio.py meta DAY --auto            # autonomous mode: approve on frame QA PASS of the final
  python3 tools/studio.py due [--within-days N]      # days the autopilot should work on now
  python3 tools/studio.py meta DAY [--force]         # draft shorts/<folder>/publish.json from script.md
  python3 tools/studio.py meta DAY --approve         # mark the reviewed title/description ready
  python3 tools/studio.py start YYYY-MM-DD           # local date of batch day 1
  python3 tools/studio.py schedule [DAY ...]         # DRY RUN: what would go up, and when
  python3 tools/studio.py schedule [DAY ...] --go    # upload as private + scheduled publish time
  python3 tools/studio.py serve [--port 8765]        # local board with the Schedule button
  python3 tools/studio.py metrics [--dry-run]        # live numbers; fills day-2 / day-7 columns when due

Safety rails (the month-1 test forbids edits and re-uploads after publishing):
  - only `final` rows with an existing, vertical, voiced file and APPROVED metadata go up;
  - a row that has a video id is never uploaded again;
  - publish times in the past or under min_lead_minutes away are refused (they'd go live at once);
  - anything under output/freetier/ is refused (free-tier ElevenLabs audio isn't licensed);
  - a broken connection mid-upload marks the row CHECK-STUDIO instead of retrying.
"""
import argparse
import contextlib
import csv
import datetime as dt
import fcntl
import hashlib
import http.server
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import webbrowser
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import budget  # noqa: E402
import youtube  # noqa: E402

ROOT = os.environ.get("STUDIO_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRACKER = os.path.join(ROOT, "batch-tracker.csv")
CONFIG = os.path.join(ROOT, "studio.json")
LOCKFILE = os.path.join(ROOT, ".studio.lock")
BOARD_HTML = os.path.join(os.path.dirname(os.path.abspath(__file__)), "studio_board.html")

STAGES = ["idea", "script", "visuals", "voice", "final", "scheduled", "live", "measured"]
SETTABLE = ["idea", "script", "visuals", "voice", "final"]
NEW_COLS = ["publish_date", "stage", "final_file", "youtube_video_id"]
CHECK_STUDIO = "CHECK-STUDIO"
STOP_REASONS = {"quotaExceeded", "uploadLimitExceeded", "rateLimitExceeded", "notConnected",
                "noClient", "badClient", "invalid_grant", "authError", "signInExpired"}
DEFAULTS = {
    "batch_start_date": None, "publish_time_local": "07:00", "timezone": None, "utc_offset_hours": 0,
    "min_lead_minutes": 60, "duration_s": {"min": 28, "max": 35},
    "hashtags": ["#shorts"], "tags": [], "category_id": "28",
    "default_language": "en", "default_audio_language": "en-US",
    "made_for_kids": False, "contains_synthetic_media": False,
}
_thread_lock = threading.Lock()


class StudioError(Exception):
    pass


# ---------- tracker + config ----------

def load_config():
    cfg = dict(DEFAULTS)
    if os.path.exists(CONFIG):
        with open(CONFIG, encoding="utf-8") as f:
            cfg.update(json.load(f))
    return cfg


def save_config(cfg):
    _atomic_write(CONFIG, json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")


def _atomic_write(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    os.replace(tmp, path)


def load_tracker():
    with open(TRACKER, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fields = list(reader.fieldnames)
        rows = list(reader)
    missing = [c for c in NEW_COLS if c not in fields]
    if missing:  # add the studio columns right after working_title
        at = fields.index("working_title") + 1 if "working_title" in fields else len(fields)
        fields[at:at] = missing
        for r in rows:
            for c in missing:
                r[c] = "idea" if c == "stage" else ""
    for r in rows:
        r["stage"] = r.get("stage") or "idea"
    return rows, fields


def save_tracker(rows, fields):
    import io
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow({k: r.get(k, "") for k in fields})
    _atomic_write(TRACKER, buf.getvalue())


def find_row(rows, day):
    for r in rows:
        if r["day"].strip() == str(day):
            return r
    raise StudioError(f"No day {day} in batch-tracker.csv")


@contextlib.contextmanager
def studio_lock():
    """One writer at a time, across the board server and the CLI."""
    with _thread_lock:
        with open(LOCKFILE, "w") as lf:
            try:
                fcntl.flock(lf, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise StudioError("Another studio command is running; try again when it finishes.")
            try:
                yield
            finally:
                fcntl.flock(lf, fcntl.LOCK_UN)


# ---------- time ----------

def tz_local(cfg):
    """The channel's zone: studio.json `timezone` (follows daylight saving), else a fixed offset."""
    if cfg.get("timezone"):
        try:
            return ZoneInfo(cfg["timezone"])
        except (ZoneInfoNotFoundError, ValueError):
            raise StudioError(f"studio.json timezone {cfg['timezone']!r} isn't a known zone, e.g. America/New_York.") from None
    return dt.timezone(dt.timedelta(hours=cfg["utc_offset_hours"]))


def publish_at(cfg, day):
    """Aware datetime when batch day `day` goes live, or None until the start date is set."""
    if not cfg.get("batch_start_date"):
        return None
    d0 = dt.date.fromisoformat(cfg["batch_start_date"])
    hh, mm = (int(x) for x in cfg["publish_time_local"].split(":"))
    return dt.datetime.combine(d0 + dt.timedelta(days=int(day) - 1), dt.time(hh, mm), tz_local(cfg))


def row_publish_at(cfg, row):
    """When this row goes (or went) live. In order: the time it actually went out
    (published_at_local, set on upload or when the owner published early); its own publish_date
    (YYYY-MM-DD at publish_time_local, or YYYY-MM-DD HH:MM local for a Short kept off the daily
    slot, like a spike outside the type test); else its batch day's date."""
    actual = parse_local(row.get("published_at_local"), cfg)
    if actual:
        return actual
    d = (row.get("publish_date") or "").strip()
    if not d:
        return publish_at(cfg, row["day"])
    if " " in d:
        at = parse_local(d, cfg)
        if at is None:
            raise StudioError(f"Day {row['day']}: publish_date {d!r} isn't YYYY-MM-DD or YYYY-MM-DD HH:MM.")
        return at
    try:
        day = dt.date.fromisoformat(d)
    except ValueError:
        raise StudioError(f"Day {row['day']}: publish_date {d!r} isn't YYYY-MM-DD or YYYY-MM-DD HH:MM.") from None
    hh, mm = (int(x) for x in cfg["publish_time_local"].split(":"))
    return dt.datetime.combine(day, dt.time(hh, mm), tz_local(cfg))


def by_publish_time(cfg, rows):
    """Rows in the order they go live (rows without a date last, in tracker order)."""
    far = dt.datetime.max.replace(tzinfo=dt.timezone.utc)
    return sorted(rows, key=lambda r: row_publish_at(cfg, r) or far)


def rfc3339_utc(t):
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fmt_local(t):
    return t.strftime("%Y-%m-%d %H:%M") if t else ""


def fmt_us_eastern(t):
    try:
        from zoneinfo import ZoneInfo
        e = t.astimezone(ZoneInfo("America/New_York"))
        return e.strftime("%a %b %-d, %-I:%M %p ") + e.tzname()
    except Exception:
        return ""


def parse_local(s, cfg):
    if not s:
        return None
    try:
        return dt.datetime.strptime(s.strip(), "%Y-%m-%d %H:%M").replace(tzinfo=tz_local(cfg))
    except ValueError:
        return None


def now_utc():
    return dt.datetime.now(dt.timezone.utc)


def effective_stage(row, cfg, now=None):
    if (row.get("views_d7") or "").strip():
        return "measured"
    st = row.get("stage") or "idea"
    if st == "scheduled":
        t = parse_local(row.get("published_at_local"), cfg)
        if t and t <= (now or now_utc()):
            return "live"
    return st


# ---------- publish metadata ----------

def meta_path(row):
    folder = (row.get("short_folder") or "").strip()
    return os.path.join(ROOT, "shorts", folder, "publish.json") if folder else None


def meta_hash(meta):
    return hashlib.sha256((meta.get("title", "") + "\n" + meta.get("description", "")).encode()).hexdigest()[:16]


def load_meta(row):
    p = meta_path(row)
    if not p or not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def meta_approved(meta):
    return bool(meta and meta.get("reviewed") and meta.get("reviewed_hash") == meta_hash(meta))


_DOMAIN = re.compile(r"\b((?:[a-z0-9-]+\.)+(?:com|org|gov|edu|net|int|aero|mil|museum|io))\b", re.I)
# Sites often cited by name without a URL. Only names that ARE the source, not organizations
# a source merely mentions (e.g. "SKYbrary, ICAO Annex 14" must not add icao.int).
_NAMED = {"wikipedia": "wikipedia.org", "skybrary": "skybrary.aero"}


def idea_sentence(script):
    m = re.search(r"\*\*The idea\.\*\*\s*(.+?)(?:\n\s*\n|$)", script, re.S)
    if not m:
        return ""
    text = re.sub(r"[*`_]", "", " ".join(m.group(1).split()))
    return re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])", text)[0].strip()


def script_title(script):
    """The title script.md's Production notes name (brand.md §8), e.g.
    - **Title:** `Why planes leave white trails: they're clouds`
    Only a backticked value counts. None when the script names no title."""
    m = re.search(r"^\s*-?\s*\*\*Title[^*\n]*:\*\*\s*`([^`\n]+)`", script, re.M)
    return m.group(1).strip() if m else None


def source_domains(script):
    m = re.search(r"^## Facts.*?$(.+?)(?=^## |^---|\Z)", script, re.S | re.M)
    out = []
    for line in (m.group(1) if m else "").splitlines():
        line = line.strip()
        if not line.startswith("|") or set(line) <= set("|-: "):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        src = cells[-1] if cells else ""
        found = [d.lower().removeprefix("www.") for d in _DOMAIN.findall(src)]
        found += [dom for name, dom in _NAMED.items() if re.search(rf"\b{name}\b", src, re.I)]
        for d in found:
            if d not in out:
                out.append(d)
    return out


def draft_meta(row, cfg):
    folder = (row.get("short_folder") or "").strip()
    if not folder:
        raise StudioError(f"Day {row['day']} has no short_folder yet.")
    sp = os.path.join(ROOT, "shorts", folder, "script.md")
    if not os.path.exists(sp):
        raise StudioError(f"No script at shorts/{folder}/script.md")
    with open(sp, encoding="utf-8") as f:
        script = f.read()
    parts = [idea_sentence(script) or "TODO: one sentence about this Short."]
    doms = source_domains(script)
    if doms:
        parts.append("Sources: " + ", ".join(doms))
    parts.append(" ".join(cfg["hashtags"]))
    title = script_title(script) or row["working_title"].strip()
    return {"title": title, "description": "\n\n".join(parts), "reviewed": False}


def meta_problems(meta, cfg):
    errs, warns = [], []
    title, desc = meta.get("title", ""), meta.get("description", "")
    if not title.strip():
        errs.append("title is empty")
    if len(title) > 100:
        errs.append(f"title is {len(title)} characters (YouTube max 100)")
    elif len(title) > 60:
        warns.append(f"title is {len(title)} characters (plan says under ~60)")
    for name, v in (("title", title), ("description", desc)):
        if "<" in v or ">" in v:
            errs.append(f"{name} contains < or >, which YouTube rejects")
    if len(desc.encode("utf-8")) > 5000:
        errs.append("description is over 5,000 bytes")
    if "TODO" in desc:
        errs.append("description still has a TODO")
    return errs, warns


# ---------- readiness ----------

def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                          "stream=codec_type,width,height:format=duration", "-of", "json", path],
                         capture_output=True, text=True)
    if out.returncode != 0:
        raise StudioError(f"ffprobe failed on {path}: {out.stderr.strip()[:200]}")
    info = json.loads(out.stdout)
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), {})
    return {"width": v.get("width", 0), "height": v.get("height", 0),
            "duration": float(info.get("format", {}).get("duration") or 0),
            "has_audio": any(s.get("codec_type") == "audio" for s in info.get("streams", []))}


def check_ready(row, cfg, now=None, probe_fn=probe):
    """-> (blockers, warnings, plan). plan is filled when there are no blockers."""
    now = now or now_utc()
    blockers, warnings = [], []
    st = effective_stage(row, cfg, now)
    if (row.get("youtube_video_id") or "").strip():
        vid = row["youtube_video_id"].strip()
        blockers.append("upload result unknown: check YouTube Studio, then set youtube_video_id"
                        if vid == CHECK_STUDIO else f"already uploaded ({vid})")
        return blockers, warnings, None
    if st != "final":
        blockers.append(f"stage is '{st}', needs 'final'")
    rel = (row.get("final_file") or "").strip()
    path = os.path.join(ROOT, rel) if rel else None
    if not rel:
        blockers.append("no final_file set")
    elif "freetier" in rel.lower():
        blockers.append("final_file is a free-tier render (not licensed for commercial use)")
    elif not os.path.exists(path):
        blockers.append(f"final_file not found: {rel}")
    else:
        info = probe_fn(path)
        if not info["has_audio"]:
            blockers.append("final file has no audio track")
        if info["height"] <= info["width"]:
            blockers.append(f"final file isn't vertical ({info['width']}x{info['height']})")
        if info["duration"] > 180:
            blockers.append(f"final file is {info['duration']:.1f} s (Shorts max 180)")
        lo, hi = cfg["duration_s"]["min"], cfg["duration_s"]["max"]
        if not lo - 0.5 <= info["duration"] <= hi + 0.5:
            warnings.append(f"{info['duration']:.1f} s is outside the plan's {lo}-{hi} s")
    meta = load_meta(row)
    if meta is None:
        blockers.append("no publish.json yet (run: studio.py meta DAY)")
    else:
        errs, warns = meta_problems(meta, cfg)
        blockers += errs
        warnings += warns
        if not meta_approved(meta):
            blockers.append("title/description not approved yet")
    when = row_publish_at(cfg, row)
    if when is None:
        blockers.append("batch start date not set (run: studio.py start YYYY-MM-DD)")
    else:
        rows, _ = load_tracker()
        clash = [r["day"] for r in rows if r["day"] != row["day"] and row_publish_at(cfg, r) == when]
        if clash:
            blockers.append(f"day {', '.join(clash)} also publishes at {fmt_local(when)} local")
    if when is not None and when < now + dt.timedelta(minutes=cfg["min_lead_minutes"]):
        blockers.append(f"publish time {fmt_local(when)} local is in the past or under "
                        f"{cfg['min_lead_minutes']} min away")
    if blockers:
        return blockers, warnings, None
    return blockers, warnings, {"day": int(row["day"]), "file": rel, "path": path,
                                "title": meta["title"], "description": meta["description"],
                                "publish_at": when}


def build_request(plan, cfg):
    snippet = {"title": plan["title"], "description": plan["description"], "tags": cfg["tags"],
               "categoryId": str(cfg["category_id"]), "defaultLanguage": cfg["default_language"],
               "defaultAudioLanguage": cfg["default_audio_language"]}
    status = {"privacyStatus": "private", "publishAt": rfc3339_utc(plan["publish_at"]),
              "selfDeclaredMadeForKids": bool(cfg["made_for_kids"]),
              "containsSyntheticMedia": bool(cfg["contains_synthetic_media"])}
    return snippet, status


# ---------- schedule ----------

def signin_warning(yt=youtube):
    """A sign-in made while the Google app was in Testing lasts 7 days. Say so before it bites.
    One made after the app went to production doesn't expire (youtube.signin_lifetime_days)."""
    if not yt.is_connected():
        return None
    age, life = yt.signin_age_days(), yt.signin_lifetime_days()
    if age is None or life is None:
        return None
    left = life - age
    if left <= 0:
        return yt.EXPIRED_HELP
    if left < 1:
        return (f"Your YouTube sign-in expires in about {left * 24:.0f} h. Reconnect first "
                "(python3 tools/youtube.py auth) so uploads don't stop halfway.")
    return None


def _append_note(row, note):
    row["notes"] = "; ".join(x for x in [(row.get("notes") or "").strip(), note] if x)


def schedule(days=None, go=False, now=None, yt=youtube, probe_fn=probe, log=print):
    """Dry run by default. Returns {"channel", "ready": [...], "skipped": [...], "results": [...]}."""
    with studio_lock():
        cfg = load_config()
        rows, fields = load_tracker()
        now = now or now_utc()
        if days:
            picked = [find_row(rows, d) for d in days]
        else:
            picked = [r for r in rows if effective_stage(r, cfg, now) == "final"
                      and not (r.get("youtube_video_id") or "").strip()]
        ready, skipped = [], []
        for r in picked:
            b, w, plan = check_ready(r, cfg, now, probe_fn)
            item = {"day": int(r["day"]), "title": r["working_title"], "blockers": b, "warnings": w}
            if plan:
                item.update({"file": plan["file"], "publish_local": fmt_local(plan["publish_at"]),
                             "publish_et": fmt_us_eastern(plan["publish_at"])})
                ready.append((r, plan, item))
            else:
                skipped.append(item)
        tok = yt.load_token() or {}
        warn = signin_warning(yt)
        report = {"channel": tok.get("channel_title"), "channel_id": tok.get("channel_id"),
                  "signin_warning": warn, "signin_expired": warn == yt.EXPIRED_HELP,
                  "ready": [i for _, _, i in ready], "skipped": skipped, "results": [], "go": go}
        if not go or not ready:
            return report
        if not yt.is_connected():
            raise StudioError("Not signed in to YouTube. Run: python3 tools/youtube.py auth")
        if report["signin_expired"]:
            raise StudioError(yt.EXPIRED_HELP)
        for r, plan, item in ready:
            snippet, status = build_request(plan, cfg)
            log(f"Uploading day {item['day']}: {item['title']} -> {item['publish_local']} local ...")
            res = {"day": item["day"], "title": item["title"]}
            try:
                video = yt.upload(plan["path"], snippet, status)
            except yt.UploadUncertain as e:
                r["youtube_video_id"] = CHECK_STUDIO
                _append_note(r, f"upload uncertain {now.date()}: {e}")
                save_tracker(rows, fields)
                res.update(ok=False, error=f"{e} Marked {CHECK_STUDIO}; check YouTube Studio before retrying.")
                report["results"].append(res)
                break
            except yt.YouTubeError as e:
                res.update(ok=False, error=str(e))
                report["results"].append(res)
                if e.reason in STOP_REASONS:
                    break
                continue
            vid = video["id"]
            r["youtube_video_id"] = vid
            r["stage"] = "scheduled"
            r["published_at_local"] = fmt_local(plan["publish_at"])
            save_tracker(rows, fields)  # persist right away: a crash later must not re-upload this one
            res.update(ok=True, video_id=vid, publish_local=item["publish_local"],
                       studio_url=f"https://studio.youtube.com/video/{vid}/edit")
            try:
                st = yt.video_status(vid) or {}
                got = st.get("publishAt")
                same = got and dt.datetime.fromisoformat(got.replace("Z", "+00:00")) == plan["publish_at"]
                if st.get("privacyStatus") != "private" or not same:
                    res["warning"] = (f"YouTube reports privacy={st.get('privacyStatus')} publishAt={got}; "
                                      "check it in Studio.")
            except yt.YouTubeError as e:
                res["warning"] = f"Uploaded, but couldn't read the status back ({e})."
            report["results"].append(res)
        return report


# ---------- commands ----------

# ---------- metrics (read-only) ----------

METRIC_COLS = ["views_d2", "views_d7", "us_views_pct_d7", "viewed_vs_swiped_pct_d7", "avg_pct_viewed_d7",
               "avg_view_duration_s_d7", "likes_d7", "comments_d7", "shares_d7", "subs_gained_d7"]
D7_METRICS = ["views", "averageViewPercentage", "averageViewDuration", "likes", "comments", "shares",
              "subscribersGained", "engagedViews"]
ANALYTICS_LAG_DAYS = 3  # YouTube Analytics fills in over 2-3 days, so day-7 numbers are read after that


def pacific_date(t):
    """YouTube Analytics reports by US Pacific calendar day."""
    from zoneinfo import ZoneInfo
    return t.astimezone(ZoneInfo("America/Los_Angeles")).date()


def _num(x, digits=1):
    if x is None or x == "":
        return ""
    return str(int(round(float(x)))) if digits == 0 else f"{float(x):.{digits}f}"


def video_numbers(vid, start, end, yt=youtube):
    """Analytics totals for one video over Pacific dates start..end (inclusive) + US share of views."""
    tot = dict((yt.analytics(vid, start.isoformat(), end.isoformat(), D7_METRICS) or [{}])[0])
    geo = yt.analytics(vid, start.isoformat(), end.isoformat(), ["views"], dimensions="country")
    every = sum(r.get("views") or 0 for r in geo)
    us = sum(r.get("views") or 0 for r in geo if r.get("country") == "US")
    tot["usPct"] = 100.0 * us / every if every else None
    return tot


def metrics(save=True, now=None, yt=youtube, log=print):
    """Print every published Short's numbers. Fill views_d2 once a Short is 48 h old (live Data API
    count, read time noted) and the day-7 columns once its first 7 Pacific days are in Analytics.
    Viewed-vs-swiped isn't in the API: that column stays a manual read from Studio."""
    cfg = load_config()
    now = now or now_utc()
    with studio_lock():
        rows, fields = load_tracker()
        for c in METRIC_COLS:
            if c not in fields:
                fields.append(c)
                for r in rows:
                    r[c] = r.get(c) or ""
        live = [(r, parse_local(r.get("published_at_local"), cfg)) for r in rows
                if (r.get("youtube_video_id") or "").strip() and r["youtube_video_id"] != CHECK_STUDIO]
        live = [(r, t) for r, t in live if t and t <= now]
        if not live:
            log("No published Shorts yet.")
            return {}
        stats = yt.video_stats([r["youtube_video_id"] for r, _ in live])
        can = yt.has_analytics()
        if not can:
            log("! " + yt.ANALYTICS_HELP)
        today = pacific_date(now)
        report, changed, measured = {}, False, False
        for r, t in live:
            vid, st = r["youtube_video_id"], stats.get(r["youtube_video_id"], {})
            age_h = (now - t).total_seconds() / 3600
            if age_h >= 48 and not (r.get("views_d2") or "").strip() and st:
                r["views_d2"] = str(st["views"])
                _append_note(r, f"views_d2 read at {age_h:.0f} h")
                changed = True
            snap = {}
            if can:
                start = pacific_date(t)
                try:
                    snap = video_numbers(vid, start, max(start, today), yt)
                    d7_end = start + dt.timedelta(days=6)
                    if not (r.get("views_d7") or "").strip() and today >= d7_end + dt.timedelta(days=ANALYTICS_LAG_DAYS):
                        d7 = video_numbers(vid, start, d7_end, yt)
                        r.update({
                            "views_d7": _num(d7.get("views"), 0),
                            "avg_pct_viewed_d7": _num(d7.get("averageViewPercentage")),
                            "avg_view_duration_s_d7": _num(d7.get("averageViewDuration"), 0),
                            "likes_d7": _num(d7.get("likes"), 0),
                            "comments_d7": _num(d7.get("comments"), 0),
                            "shares_d7": _num(d7.get("shares"), 0),
                            "subs_gained_d7": _num(d7.get("subscribersGained"), 0),
                            "us_views_pct_d7": _num(d7.get("usPct")),
                        })
                        changed = measured = True
                except youtube.YouTubeError as e:
                    log(f"! {e}")
                    can = False
            report[r["day"]] = {"video": vid, "age_h": age_h, "now": st, "analytics": snap}
            line = (f"day {r['day']:>2}  {age_h:6.1f} h  views {st.get('views', '?'):>6}  likes {st.get('likes', '?'):>4}"
                    f"  comments {st.get('comments', '?'):>3}  {r['working_title'][:44]}")
            if snap:
                us = snap.get("usPct")
                # engaged views / views: the API's nearest number to Studio's viewed-vs-swiped
                # (seen on the original channel); every served Short hits the same ~1.3K
                # views, so this and avg viewed are what tell the openings apart
                eng = (100.0 * snap["engagedViews"] / snap["views"]
                       if snap.get("engagedViews") is not None and snap.get("views") else None)
                line += (f"\n{'':>17}analytics: engaged {_num(eng) + '%' if eng is not None else '-'}"
                         f" · avg viewed {_num(snap.get('averageViewPercentage')) or '-'}%"
                         f" · avg {_num(snap.get('averageViewDuration'), 0) or '-'} s · shares {_num(snap.get('shares'), 0) or 0}"
                         f" · subs +{_num(snap.get('subscribersGained'), 0) or 0} · US {_num(us) + '%' if us is not None else '-'}")
            log(line)
        if can:
            log("(Analytics runs a day or more behind the live view counts.)")
        if measured:
            log("Day-7 numbers saved. Viewed-vs-swiped isn't in the API: copy it from Studio into viewed_vs_swiped_pct_d7.")
        if changed and save:
            save_tracker(rows, fields)
    return report


def cmd_metrics(a):
    metrics(save=not a.dry_run)
    return 0


def cmd_status(_args):
    cfg = load_config()
    rows, _ = load_tracker()
    now = now_utc()
    tok = youtube.load_token() or {}
    print(f"Batch start: {cfg.get('batch_start_date') or 'not set'} · publish {cfg['publish_time_local']} local · "
          f"YouTube: {tok.get('channel_title') or 'not connected'} · "
          f"mode: {'AUTONOMOUS (reviewers approve, autopilot uploads)' if autonomous(cfg) else 'owner approves'}")
    warn = signin_warning()
    if warn:
        print(f"! {warn}")
    print(f"{'day':>3}  {'publishes (local)':16}  {'type':10}  {'stage':9}  title")
    for r in by_publish_time(cfg, rows):
        st = effective_stage(r, cfg, now)
        when = row_publish_at(cfg, r)
        print(f"{r['day']:>3}  {fmt_local(when) or '-':16}  {r['type']:10}  {st:9}  {r['working_title']}")
        sd = short_dir(r)
        if sd and st in ("script", "visuals", "voice", "final"):
            print(f"{'':>34}{spend_line(sd)}")
        if st == "final":
            b, w, _ = check_ready(r, cfg, now)
            for x in b:
                print(f"{'':>34}! {x}")
            for x in w:
                print(f"{'':>34}~ {x}")
    return 0


def cmd_stage(a):
    if a.stage not in SETTABLE:
        raise StudioError(f"stage must be one of {', '.join(SETTABLE)} (scheduled/live/measured are automatic)")
    with studio_lock():
        rows, fields = load_tracker()
        r = find_row(rows, a.day)
        if (r.get("youtube_video_id") or "").strip():
            raise StudioError(f"Day {a.day} is already uploaded; its stage can't go back.")
        if a.folder:
            if not os.path.isdir(os.path.join(ROOT, "shorts", a.folder)):
                raise StudioError(f"No folder shorts/{a.folder}")
            r["short_folder"] = a.folder
        if a.final:
            rel = os.path.relpath(os.path.abspath(a.final), ROOT)
            if not os.path.exists(os.path.join(ROOT, rel)):
                raise StudioError(f"File not found: {a.final}")
            r["final_file"] = rel
        if a.stage == "final" and not r.get("final_file"):
            raise StudioError("Set the finished video with --final PATH when marking a Short final.")
        if a.idea_no or a.title:  # a swap to a reserve idea (same type), before anything is uploaded
            if a.stage != "idea":
                raise StudioError("Change the idea only while setting the stage back to 'idea'.")
            r["idea_no"] = a.idea_no or r.get("idea_no", "")
            r["working_title"] = a.title or r["working_title"]
            r["short_folder"], r["final_file"] = "", ""
        r["stage"] = a.stage
        if a.note:
            _append_note(r, a.note)
        save_tracker(rows, fields)
    print(f"Day {a.day} -> {a.stage}")
    return 0


# ---------- script approval + spend (tools/budget.py) ----------

def short_dir(row):
    folder = (row.get("short_folder") or "").strip()
    return os.path.join(ROOT, "shorts", folder) if folder else None


def load_beats(row):
    sd = short_dir(row)
    if not sd:
        raise StudioError(f"Day {row['day']} has no short_folder yet.")
    p = os.path.join(sd, "beats.json")
    if not os.path.exists(p):
        raise StudioError(f"No beats.json in {os.path.relpath(sd, ROOT)}")
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def spend_line(sd):
    b = budget.load_budgets(CONFIG)
    v, x = budget.spent(sd, "voice_chars"), budget.spent(sd, "sfx_credits")
    return f"spent: voice {v}/{b['voice_chars_per_short']} chars · sfx {x}/{b['sfx_credits_per_short']} credits"


# ---------- autonomous mode: automated checks stand in for the owner's approvals ----------

FACTCHECK_REPORT = "factcheck.md"   # the fact-checker agent's report, saved verbatim by the coordinator
QA_FINAL_REPORT = "qa-final.md"     # the frame-qa agent's report on the finished mp4
_VERDICT = re.compile(r"^\s*\**VERDICT:\s*(PASS|FIX|SWAP)\b", re.I | re.M)


def autonomous(cfg):
    return (cfg.get("autonomy") or {}).get("enabled") is True


def report_verdict(path):
    """(verdict, text) from a reviewer report: the LAST 'VERDICT: PASS|FIX|SWAP' line counts."""
    if not os.path.exists(path):
        return None, ""
    with open(path, encoding="utf-8") as f:
        text = f.read()
    found = _VERDICT.findall(text)
    return (found[-1].upper() if found else None), text


def auto_approve_script(day):
    """Autonomous mode: a fact-check PASS for exactly the current VO text approves the script."""
    cfg = load_config()
    if not autonomous(cfg):
        raise StudioError("Autonomy is off (studio.json autonomy.enabled), so the owner approves scripts.")
    with studio_lock():
        rows, _ = load_tracker()
        r = find_row(rows, day)
        beats, sd = load_beats(r), short_dir(r)
        verdict, text = report_verdict(os.path.join(sd, FACTCHECK_REPORT))
        if verdict is None:
            raise StudioError(f"No fact-check verdict in {os.path.relpath(sd, ROOT)}/{FACTCHECK_REPORT}. "
                              "Run the fact-checker and save its report there.")
        if verdict != "PASS":
            raise StudioError(f"The fact-check verdict is {verdict}, not PASS.")
        h = budget.vo_hash(beats)
        if f"vo_hash={h}" not in text:
            raise StudioError(f"The fact-check report isn't for the current VO text (vo_hash={h}). "
                              "Re-run the fact-checker on it.")
        return budget.approve_script(sd, beats, by=f"auto: fact-checker PASS ({FACTCHECK_REPORT})")


def auto_approve_meta(day):
    """Autonomous mode: approve the title/description when the final passed frame QA after its
    last render, the script approval is current, and the metadata has no errors or warnings."""
    cfg = load_config()
    if not autonomous(cfg):
        raise StudioError("Autonomy is off (studio.json autonomy.enabled), so the owner approves titles.")
    with studio_lock():
        rows, _ = load_tracker()
        r = find_row(rows, day)
        sd = short_dir(r)
        if effective_stage(r, cfg) != "final":
            raise StudioError(f"Day {day} isn't at 'final'.")
        final = os.path.join(ROOT, (r.get("final_file") or "").strip())
        if not os.path.isfile(final):
            raise StudioError(f"Day {day}'s final_file is missing.")
        if budget.approval_state(sd, load_beats(r)) != "approved":
            raise StudioError(f"Day {day}'s script approval doesn't match its current VO text.")
        qa = os.path.join(sd, QA_FINAL_REPORT)
        verdict, text = report_verdict(qa)
        if verdict != "PASS":
            raise StudioError(f"Frame QA on the final isn't PASS ({verdict or 'no report'} in "
                              f"{os.path.relpath(qa, ROOT)}).")
        if os.path.basename(final) not in text or os.path.getmtime(qa) < os.path.getmtime(final):
            raise StudioError(f"{QA_FINAL_REPORT} isn't a review of the current {os.path.basename(final)}. "
                              "Run frame-qa on it again.")
        meta = load_meta(r)
        if meta is None:
            raise StudioError(f"Day {day} has no publish.json; draft it first (studio.py meta {day}).")
        errs, warns = meta_problems(meta, cfg)
        if errs or warns:
            raise StudioError("Can't auto-approve: " + "; ".join(errs + warns))
        meta.update({"reviewed": True, "reviewed_hash": meta_hash(meta),
                     "reviewed_at": now_utc().isoformat(timespec="seconds"),
                     "reviewed_by": "auto: frame-qa PASS on the final + fact-check PASS"})
        _atomic_write(meta_path(r), json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
        return meta


def due_days(cfg, within_days, now=None):
    """Rows the autopilot should work on: not yet final, publishing within `within_days` and far
    enough ahead to still be uploaded in time."""
    now = now or now_utc()
    rows, _ = load_tracker()
    out = []
    for r in by_publish_time(cfg, rows):
        when = row_publish_at(cfg, r)
        if (r.get("youtube_video_id") or "").strip() or when is None:
            continue
        st = effective_stage(r, cfg, now)
        if st == "final" and meta_approved(load_meta(r) or {}):
            continue  # finished and approved: only the upload is left, which isn't production work
        if st in ("idea", "script", "visuals", "voice", "final") and \
                now + dt.timedelta(minutes=cfg["min_lead_minutes"]) < when <= now + dt.timedelta(days=within_days):
            out.append(int(r["day"]))
    return out


def cmd_due(a):
    cfg = load_config()
    days = (cfg.get("autonomy") or {}).get("work_ahead_days", 4) if a.within_days is None else a.within_days
    print(" ".join(str(d) for d in due_days(cfg, days)))
    return 0


def cmd_script(a):
    rows, _ = load_tracker()
    for day in a.days:
        r = find_row(rows, day)
        beats = load_beats(r)
        sd = short_dir(r)
        if a.auto:
            auto_approve_script(day)
            print(f"Auto-approved day {day}'s script on its fact-check PASS. Voice may now spend this "
                  f"Short's standing budget on exactly this text.")
            continue
        if a.approve:
            with studio_lock():
                budget.approve_script(sd, beats)
            print(f"Approved day {day}'s script ({len(beats['vo'])} lines). Voice may now spend this "
                  f"Short's standing budget on exactly this text.")
            continue
        state = {"approved": "APPROVED", "changed": "CHANGED since the owner approved it",
                 "none": "not approved yet"}[budget.approval_state(sd, beats)]
        chars = sum(len(line.get("tts", line.get("text", ""))) for line in beats.get("vo") or [])
        print(f"Day {day} · {r['working_title']}\n  {os.path.relpath(sd, ROOT)} · script {state} · "
              f"{chars} characters · vo_hash={budget.vo_hash(beats)} · {spend_line(sd)}")
        for i, line in enumerate(beats.get("vo") or []):
            tts = f"   [spoken: {line['tts']}]" if line.get("tts") and line["tts"] != line.get("text") else ""
            print(f"  {i:2d}  {line.get('text', '')}{tts}")
        if state != "APPROVED":
            print(f"  To approve (owner only): python3 tools/studio.py script {day} --approve")
    return 0


def approve_meta(day):
    with studio_lock():
        rows, _ = load_tracker()
        r = find_row(rows, day)
        meta = load_meta(r)
        if meta is None:
            raise StudioError(f"Day {day} has no publish.json; draft it first (studio.py meta {day}).")
        errs, _ = meta_problems(meta, load_config())
        if errs:
            raise StudioError("Can't approve: " + "; ".join(errs))
        meta["reviewed"] = True
        meta["reviewed_hash"] = meta_hash(meta)
        meta["reviewed_at"] = now_utc().isoformat(timespec="seconds")
        _atomic_write(meta_path(r), json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
        return meta


def cmd_meta(a):
    if a.auto:
        meta = auto_approve_meta(a.day)
        print(f"Auto-approved day {a.day}:\n  {meta['title']}\n\n{meta['description']}")
        return 0
    if a.approve:
        meta = approve_meta(a.day)
        print(f"Approved day {a.day}:\n  {meta['title']}\n\n{meta['description']}")
        return 0
    with studio_lock():
        cfg = load_config()
        rows, _ = load_tracker()
        r = find_row(rows, a.day)
        p = meta_path(r)
        if p and os.path.exists(p) and not a.force:
            raise StudioError(f"{os.path.relpath(p, ROOT)} exists; use --force to redraft (this un-approves it).")
        meta = draft_meta(r, cfg)
        _atomic_write(p, json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    errs, warns = meta_problems(meta, cfg)
    print(f"Drafted {os.path.relpath(p, ROOT)} (not approved yet):\n\nTITLE: {meta['title']}\n\n{meta['description']}")
    for x in errs + warns:
        print("! " + x)
    print(f"\nEdit the file if needed, then: python3 tools/studio.py meta {a.day} --approve")
    return 0


def cmd_start(a):
    d = dt.date.fromisoformat(a.date)
    with studio_lock():
        cfg = load_config()
        rows, _ = load_tracker()
        if any((r.get("youtube_video_id") or "").strip() for r in rows):
            raise StudioError("Shorts are already uploaded with the current dates; the start date is locked.")
        if d < dt.datetime.now(tz_local(cfg)).date():
            raise StudioError("Start date is in the past.")
        cfg["batch_start_date"] = d.isoformat()
        save_config(cfg)
    order = [r for r in by_publish_time(cfg, rows) if row_publish_at(cfg, r)]
    if not order:
        print(f"Start date set to {d}. No Shorts planned yet: run /setup-channel in Claude Code to add ideas.")
        return 0
    first, last = row_publish_at(cfg, order[0]), row_publish_at(cfg, order[-1])
    print(f"First Short publishes {fmt_local(first)} local ({fmt_us_eastern(first)}); "
          f"the last on {fmt_local(last)} local.")
    return 0


def print_report(rep):
    print(f"YouTube channel: {rep['channel'] or 'NOT CONNECTED (run: python3 tools/youtube.py auth)'}")
    if rep.get("signin_warning"):
        print(f"  ! {rep['signin_warning']}")
    for i in rep["ready"]:
        print(f"  READY  day {i['day']}: {i['title']}\n         {i['publish_local']} local · {i['publish_et']} · {i['file']}")
        for w in i["warnings"]:
            print(f"         ~ {w}")
    for i in rep["skipped"]:
        print(f"  SKIP   day {i['day']}: {i['title']}")
        for b in i["blockers"]:
            print(f"         ! {b}")
    for res in rep["results"]:
        if res.get("ok"):
            print(f"  DONE   day {res['day']}: scheduled for {res['publish_local']} local · {res['studio_url']}")
            if res.get("warning"):
                print(f"         ~ {res['warning']}")
        else:
            print(f"  FAILED day {res['day']}: {res['error']}")
    if not rep["go"] and rep["ready"]:
        print("\nDry run only. To upload these as scheduled private videos, add --go.")
    if not rep["ready"] and not rep["skipped"]:
        print("Nothing is at the 'final' stage yet.")


def cmd_schedule(a):
    rep = schedule(days=a.days or None, go=a.go)
    print_report(rep)
    return 1 if any(not r.get("ok") for r in rep["results"]) else 0


# ---------- board server ----------

def board_state():
    cfg = load_config()
    rows, _ = load_tracker()
    now = now_utc()
    tok = youtube.load_token() or {}
    out = []
    for r in by_publish_time(cfg, rows):
        st = effective_stage(r, cfg, now)
        when = row_publish_at(cfg, r)
        meta = load_meta(r)
        b, w, _ = check_ready(r, cfg, now) if st == "final" else ([], [], None)
        vid = (r.get("youtube_video_id") or "").strip()
        out.append({
            "day": int(r["day"]), "type": r["type"], "idea_no": r.get("idea_no"),
            "title": r["working_title"], "folder": r.get("short_folder"), "stage": st,
            "publish_local": fmt_local(when), "publish_et": fmt_us_eastern(when) if when else "",
            "final_file": r.get("final_file"), "video_id": vid,
            "studio_url": f"https://studio.youtube.com/video/{vid}/edit" if vid and vid != CHECK_STUDIO else "",
            "meta": None if meta is None else {"title": meta.get("title"), "description": meta.get("description"),
                                               "approved": meta_approved(meta)},
            "blockers": b, "warnings": w, "views_d7": r.get("views_d7"), "notes": r.get("notes"),
        })
    return {"start": cfg.get("batch_start_date"), "publish_time": cfg["publish_time_local"],
            "channel": tok.get("channel_title"), "signin_warning": signin_warning(),
            "stages": STAGES, "rows": out}


def make_handler(port, token):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class Handler(http.server.BaseHTTPRequestHandler):
        def _send(self, code, body, ctype="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _guard(self, api):
            if self.headers.get("Host") not in allowed_hosts:  # blocks DNS-rebinding pages
                self._send(403, {"error": "bad host"})
                return False
            # a custom header forces a CORS preflight, which this server never approves
            if api and not secrets.compare_digest(self.headers.get("X-Studio-Token", ""), token):
                self._send(403, {"error": "bad token"})
                return False
            return True

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                if not self._guard(False):
                    return
                with open(BOARD_HTML, encoding="utf-8") as f:
                    html = f.read().replace("__STUDIO_TOKEN__", token)
                self._send(200, html.encode(), "text/html; charset=utf-8")
            elif self.path == "/api/state":
                if self._guard(True):
                    self._run(board_state)
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self):
            if not self._guard(True):
                return
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._send(400, {"error": "bad json"})
            if self.path == "/api/approve":
                self._run(lambda: {"meta": approve_meta(int(body["day"]))})
            elif self.path == "/api/schedule":
                days = [int(d) for d in body.get("days") or []] or None
                self._run(lambda: _jsonable(schedule(days=days, go=bool(body.get("go")), log=lambda *_: None)))
            else:
                self._send(404, {"error": "not found"})

        def _run(self, fn):
            try:
                self._send(200, fn())
            except (StudioError, youtube.YouTubeError) as e:
                self._send(400, {"error": str(e)})
            except Exception as e:  # keep the board alive; show the error instead
                self._send(500, {"error": f"{type(e).__name__}: {e}"})

        def log_message(self, *a):
            pass

    return Handler


def _jsonable(rep):
    return json.loads(json.dumps(rep, default=str))


def cmd_serve(a):
    token = secrets.token_urlsafe(24)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(a.port, token))
    url = f"http://127.0.0.1:{a.port}/"
    print(f"Studio board: {url}  (Ctrl+C to stop)", flush=True)
    if not a.no_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="Shorts batch studio")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    p = sub.add_parser("stage")
    p.add_argument("day", type=int)
    p.add_argument("stage")
    p.add_argument("--final")
    p.add_argument("--folder")
    p.add_argument("--note", help="append a note to the row's notes column")
    p.add_argument("--idea-no", help="swap in another idea (with stage 'idea'): its IDEAS.md number")
    p.add_argument("--title", help="swap in another idea: its working title")
    p = sub.add_parser("script")
    p.add_argument("days", nargs="+", type=int)
    p.add_argument("--approve", action="store_true", help="owner only: approve the current VO text")
    p.add_argument("--auto", action="store_true",
                   help="autonomous mode: approve on a fact-check PASS for the current VO text")
    p = sub.add_parser("meta")
    p.add_argument("day", type=int)
    p.add_argument("--force", action="store_true")
    p.add_argument("--approve", action="store_true")
    p.add_argument("--auto", action="store_true",
                   help="autonomous mode: approve when frame QA passed on the current final")
    p = sub.add_parser("due")
    p.add_argument("--within-days", type=int, help="default: studio.json autonomy.work_ahead_days (4)")
    p = sub.add_parser("start")
    p.add_argument("date")
    p = sub.add_parser("schedule")
    p.add_argument("days", nargs="*", type=int)
    p.add_argument("--go", action="store_true")
    p = sub.add_parser("metrics")
    p.add_argument("--dry-run", action="store_true", help="print only; don't fill tracker columns")
    p = sub.add_parser("serve")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true")
    a = ap.parse_args(argv)
    fn = {"status": cmd_status, "stage": cmd_stage, "meta": cmd_meta, "start": cmd_start,
          "schedule": cmd_schedule, "metrics": cmd_metrics, "serve": cmd_serve, "script": cmd_script,
          "due": cmd_due}[a.cmd]
    try:
        return fn(a)
    except (StudioError, youtube.YouTubeError, budget.BudgetError) as e:
        print(str(e), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
