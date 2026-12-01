"""Herdr's compact view of Tokei's accounting. Run by the installed mod."""
import importlib.util
import json
import os
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

PERIODS = ("today", "yesterday", "week", "last_week", "month", "year")


def local_rows(u):
    bounds = u.range_bounds()
    cache = u._load_scan_cache(scan_summary=True)
    scanners = {
        "codex": lambda: u.scan_codex(bounds, cache, local_only=True),
        "agy": lambda: u.scan_gemini(bounds, cache, antigravity_only=True),
        "opencode": lambda: u.scan_opencode(bounds, cache),
        "pi": lambda: u.scan_pi(bounds, cache),
    }
    rows = {}
    for agent, scan in scanners.items():
        try:
            stats = scan()
            counts = {}
            for period in PERIODS:
                bucket = stats["ranges"][period]
                if agent == "codex":
                    reserve = stats.get("reserve_ranges", {}).get(period, {})
                    # Codex input includes cached reads and output includes reasoning.
                    counts[period] = sum(b.get(k, 0) for b in (bucket, reserve) for k in ("in", "out"))
                elif agent == "agy":
                    counts[period] = sum(bucket.get(k, 0) for k in ("in", "out", "thoughts"))
                else:
                    counts[period] = u.token_total(bucket)
            rows[agent] = {"counts": counts}
        except Exception:
            rows[agent] = {"status": "unavailable"}
    u._finish_local_scan(cache)
    return rows


def cursor_row(u, state):
    session = u._cursor_session()
    if not session:
        return {"status": "login"}
    bounds = u.range_bounds()
    now = datetime.now().astimezone()
    first = min(bounds["year"], bounds["last_week"], bounds["yesterday"])
    path = str(state / "cursor-days.json")
    saved = u._load_json(path, {})
    owner = u._provider_credential_marker("herdr-cursor", session.get("subject") or session["marker"])
    zone = u._local_timezone_name()
    if (not isinstance(saved, dict) or saved.get("owner") != owner or saved.get("zone") != zone
            or not isinstance(saved.get("days"), dict) or not saved.get("since")
            or saved["since"] > first.date().isoformat()):
        saved = {}
    days = saved.get("days", {})
    last = saved.get("updated", 0)
    status = "ready"
    if not (0 <= now.timestamp() - last < 300):
        start = first
        if last:
            # Replay the last complete day as well as everything since the last success.
            previous = datetime.fromtimestamp(last).astimezone().date() - timedelta(days=1)
            start = max(first, datetime.combine(previous, datetime.min.time()).astimezone())
        try:
            events = u._fetch_cursor_usage_events(session, now, start=start)
            recent = u._normalize_cursor_usage_events(events, bounds=bounds)["days"]
            days = {day: total for day, total in days.items()
                    if first.date().isoformat() <= day < start.date().isoformat()}
            days.update({day: row["tokens"] for day, row in recent.items()})
            last = int(now.timestamp())
            u._atomic_write_json(path, {"owner": owner, "zone": zone, "since": first.date().isoformat(),
                                        "updated": last, "days": days})
        except Exception:
            if not last:
                return {"status": "unavailable"}
            status = "stale"
    usage = u._provider_usage_from_days({day: {"tokens": n} for day, n in days.items()}, bounds=bounds)
    return {"counts": {p: usage["ranges"][p]["tokens"] for p in PERIODS}, "status": status, "at": last}


def main():
    mode, state_path = sys.argv[1:]
    if mode not in ("local", "cursor"):
        raise ValueError("expected local or cursor")
    state = Path(state_path).resolve()
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    sys.dont_write_bytecode = True
    os.environ["TOKEI_STATE_DIR"] = str(state)
    os.environ["TOKEI_CACHE_DIR"] = str(state / (mode + "-cache"))
    spec = importlib.util.spec_from_file_location("tokei_usage", Path(__file__).with_name("usage.30s.py"))
    usage = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(usage)

    @usage._with_scan_cache_lock
    def read():
        if mode == "cursor":
            return {"cursor": cursor_row(usage, state)}
        return local_rows(usage)

    print(json.dumps({"at": int(time.time()), "rows": read()}, separators=(",", ":")))


if __name__ == "__main__":
    main()
