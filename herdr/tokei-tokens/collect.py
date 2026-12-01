"""Herdr's compact view of Tokei's accounting. Run by the installed mod."""
import importlib.util
import json
import os
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

PERIODS = ("today", "yesterday", "week", "last_week", "month", "year")


def breakdown(agent, bucket):
    inp = bucket.get("in", 0)
    out = bucket.get("out", 0)
    if agent in ("codex", "agy"):
        cache = min(inp, bucket.get("cached", 0))
        return {"input": inp - cache, "cache": cache, "output": out + bucket.get("thoughts", 0)}
    return {"input": inp, "cache": bucket.get("cr", 0) + bucket.get("cw", 0),
            "output": out + bucket.get("reason", 0)}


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
            parts = {}
            for period in PERIODS:
                item = breakdown(agent, stats["ranges"][period])
                if agent == "codex":
                    reserve = breakdown(agent, stats.get("reserve_ranges", {}).get(period, {}))
                    item = {key: value + reserve[key] for key, value in item.items()}
                parts[period] = item
            rows[agent] = {"counts": {p: sum(item.values()) for p, item in parts.items()}, "parts": parts}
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
            days.update({day: {k: row[k] for k in ("tokens", "in", "out", "cr", "cw")}
                         for day, row in recent.items()})
            last = int(now.timestamp())
            u._atomic_write_json(path, {"owner": owner, "zone": zone, "since": first.date().isoformat(),
                                        "updated": last, "days": days})
        except Exception:
            if not last:
                return {"status": "unavailable"}
            status = "stale"
    # Older day caches contain just a total. Preserve it until that day is replayed.
    normalized = {day: {"tokens": row} if isinstance(row, int) else row for day, row in days.items()}
    ranges = u._provider_usage_from_days(normalized, bounds=bounds)["ranges"]
    counts = {p: ranges[p]["tokens"] for p in PERIODS}
    parts = {p: breakdown("cursor", ranges[p]) for p in PERIODS}
    return {"counts": counts, "parts": {p: item for p, item in parts.items() if sum(item.values()) == counts[p]},
            "status": status, "at": last}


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
