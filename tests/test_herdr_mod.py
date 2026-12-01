import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from unittest import mock

from test_codex_limits import USAGE
import test_gemini_usage as gemini_fixtures
from test_opencode_sqlite import assistant

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("herdr_tokens", ROOT / "herdr/tokei-tokens/collect.py")
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


class HerdrTokenTests(unittest.TestCase):
    def test_installed_mod_reads_real_formats_in_an_independent_home(self):
        def write(path, *records):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("\n".join(map(json.dumps, records)) + "\n", encoding="utf-8")

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            env = {k: v for k, v in os.environ.items() if not k.startswith("TOKEI_")}
            env.update(HOME=tmp, USERPROFILE=tmp, APPDATA=str(home / "roaming"),
                       LOCALAPPDATA=str(home / "local"), XDG_CONFIG_HOME=str(home / ".config"),
                       XDG_DATA_HOME=str(home / ".local/share"), HERDR_APP_HOME=str(home / "Herdr App"))
            dest = Path(subprocess.check_output([sys.executable, ROOT / "herdr/install.py"],
                                                env=env, text=True).strip())
            self.assertEqual(json.loads((dest / "mod.json").read_text())["place"], "bottom")
            state = home / "Herdr App/data/tokei-tokens"
            now = datetime.now().astimezone()
            yesterday = now - timedelta(days=1)
            roll = home / ".codex/sessions/rollout-herdr.jsonl"
            counts = {"input_tokens": 70, "cached_input_tokens": 50, "output_tokens": 20,
                      "reasoning_output_tokens": 8}
            write(roll, {"type": "session_meta", "payload": {"id": "test"}},
                  {"type": "event_msg", "timestamp": now.isoformat(),
                   "payload": {"type": "token_count",
                               "info": {"total_token_usage": counts, "last_token_usage": counts}}})
            agy = gemini_fixtures.AntigravityRobustnessTests()
            path = home / ".gemini/antigravity-acp/conversations/abc.db"
            agy._write_db([agy._step(int(now.timestamp()), inp=10, cached=4, out=8, thoughts=2)],
                          path=path, cascade_id="abc")
            duplicate = home / ".gemini/antigravity-cli/conversations/copy.db"
            duplicate.parent.mkdir(parents=True)
            shutil.copyfile(path, duplicate)
            legacy = home / ".local/share/opencode/storage/message/ses_1/msg_1.json"
            write(legacy, assistant("m", "s", int(yesterday.timestamp()*1000), 40, 10))
            pi = home / ".pi/agent/sessions/test/session.jsonl"
            write(pi, {"type": "session", "id": "p"}, {"type": "message", "timestamp": now.isoformat(),
                  "message": {"role": "assistant", "provider": "openai", "model": "gpt-5",
                              "usage": {"input": 40, "output": 8, "cacheRead": 2, "cacheWrite": 1}}})
            def collect(mode):
                result = subprocess.check_output([sys.executable, dest / "collect.py", mode, state],
                                                 cwd=home, env=env, text=True)
                return json.loads(result)["rows"]

            rows = collect("local")
            self.assertEqual(rows["codex"]["counts"]["today"], 90)
            self.assertEqual(rows["agy"]["counts"]["today"], 22)
            self.assertEqual(rows["pi"]["counts"]["today"], 51)
            self.assertEqual(rows["opencode"]["counts"]["yesterday"], 62)
            self.assertEqual(rows["opencode"]["counts"]["today"], 0)
            self.assertEqual(rows["codex"]["parts"]["today"], {"input": 20, "cache": 50, "output": 20})
            self.assertEqual(rows["pi"]["parts"]["today"], {"input": 40, "cache": 3, "output": 8})
            for row in rows.values():
                for period, parts in row["parts"].items():
                    self.assertEqual(sum(parts.values()), row["counts"][period])
            self.assertEqual(rows, collect("local"))
            self.assertEqual(collect("cursor")["cursor"]["status"], "login")
            self.assertFalse((home / ".tokei").exists())
            self.assertFalse((dest / "__pycache__").exists())

    def test_cursor_keeps_account_days_and_reuses_fresh_results(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            stamp = datetime.now().timestamp()
            session = {"marker": "test-marker", "subject": "one"}
            event = {"timestamp": stamp, "tokenUsage": {"inputTokens": 15, "outputTokens": 3,
                     "cacheReadTokens": 6, "cacheWriteTokens": 1}}
            with mock.patch.object(USAGE, "_cursor_session", return_value=session), \
                 mock.patch.object(USAGE, "_fetch_cursor_usage_events", return_value=[event]) as fetch:
                first = collector.cursor_row(USAGE, state)
                self.assertEqual(first["counts"]["today"], 25)
                self.assertEqual(first["parts"]["today"], {"input": 15, "cache": 7, "output": 3})
                self.assertEqual(first, collector.cursor_row(USAGE, state))
                fetch.assert_called_once()
                path = state / "cursor-days.json"
                cache = json.loads(path.read_text())
                # Upgrading from a totals-only cache must not label missing components as zeros.
                day = datetime.now().astimezone().date().isoformat()
                cache["days"][day] = 25
                path.write_text(json.dumps(cache))
                legacy = collector.cursor_row(USAGE, state)
                self.assertEqual(legacy["counts"]["today"], 25)
                self.assertNotIn("today", legacy["parts"])
                cache["updated"] -= 600
                path.write_text(json.dumps(cache))
                fetch.side_effect = OSError("offline")
                stale = collector.cursor_row(USAGE, state)
                self.assertEqual((stale["status"], stale["counts"]["today"]), ("stale", 25))
                session["subject"] = "two"
                self.assertEqual(collector.cursor_row(USAGE, state), {"status": "unavailable"})
