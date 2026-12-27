"""Tests of the guard and compare tools. Run: python .masterpiece/test_tools.py"""

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import compare
import guard

CHECKS = {"stop_hook": False, "checks": [{"name": "links", "run": ["true"]}]}
BAR = {"criteria": [{"id": "fast", "run": ["true"]}]}


def quiet(call, *args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = call(*args)
    return code, out.getvalue()


class GuardTest(unittest.TestCase):
    def run_guard(self, change, *args):
        """Commit both gate files in a new repository, apply the change and run guard there."""
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / ".masterpiece"
            home.mkdir()
            (home / "checks.json").write_text(json.dumps(CHECKS), encoding="utf-8")
            (home / "bar.json").write_text(json.dumps(BAR), encoding="utf-8")

            def git(*cmd):
                subprocess.run(
                    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", *cmd],
                    cwd=tmp, check=True, capture_output=True,
                )

            git("init", "-q")
            git("add", ".masterpiece")
            git("commit", "-q", "-m", "gates")
            change(home, git)
            before = os.getcwd()
            os.chdir(tmp)
            try:
                return quiet(guard.main, list(args))
            finally:
                os.chdir(before)

    def test_unchanged_gates_are_clean(self):
        code, out = self.run_guard(lambda home, git: None)
        self.assertEqual(code, 0, out)

    def test_deleted_gate_files_are_reported(self):
        def delete(home, git):
            (home / "checks.json").unlink()
            (home / "bar.json").unlink()

        code, out = self.run_guard(delete)
        self.assertEqual(code, 1, out)
        self.assertIn("removed check links", out)
        self.assertIn("removed criterion fast", out)

    def test_staged_deletion_is_reported(self):
        code, out = self.run_guard(lambda home, git: git("rm", "-q", ".masterpiece/checks.json"), "--staged")
        self.assertEqual(code, 1, out)
        self.assertIn("removed check links", out)

    def test_unreadable_gate_file_is_reported(self):
        code, out = self.run_guard(lambda home, git: (home / "checks.json").write_text("{", encoding="utf-8"))
        self.assertEqual(code, 1, out)
        self.assertIn("removed check links", out)


class CompareTest(unittest.TestCase):
    def compare(self, left, right, label_a="v1", label_b="v2"):
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / "shot.png"
            compare.write_png(image, 1, 1, b"\x00\x00\x00\xff")
            fill = [[{"width": 390, "scheme": "light", "image": str(image), **e} for e in side] for side in (left, right)]
            _, out = quiet(compare.compare_reports, fill[0], fill[1], Path(tmp) / "out", label_a, label_b)
            return out, sorted(p.name for p in (Path(tmp) / "out").iterdir())

    def test_each_step_is_its_own_pair(self):
        broken = [{"kind": "broken-image", "where": "img"}]
        out, files = self.compare(
            [{"state": "v1-menu", "snap": "menu"}, {"state": "v1-done", "snap": "done"}],
            [{"state": "v2-menu", "snap": "menu", "faults": broken}, {"state": "v2-done", "snap": "done"}],
        )
        self.assertIn("Compared 2 pair(s). Resolved 0, added 1.", out)
        self.assertEqual(files, ["v1-vs-v2-done-390-light.png", "v1-vs-v2-menu-390-light.png"])

    def test_a_report_without_the_step_name_uses_the_capture_name(self):
        out, _ = self.compare([{"state": "v1-menu"}, {"state": "v1-done"}], [{"state": "v2-menu"}, {"state": "v2-done"}])
        self.assertIn("Compared 2 pair(s).", out)

    def test_a_step_on_one_side_only_is_named(self):
        out, _ = self.compare(
            [{"state": "v1-menu", "snap": "menu"}, {"state": "v1-done", "snap": "done"}],
            [{"state": "v2-menu", "snap": "menu"}, {"state": "v2-end", "snap": "end"}],
        )
        self.assertIn("Compared 1 pair(s).", out)
        self.assertIn("Only in v1: done 390 light", out)
        self.assertIn("Only in v2: end 390 light", out)

    def test_two_plain_captures_match(self):
        out, files = self.compare([{"state": "old", "snap": ""}], [{"state": "new", "snap": ""}], "copy", "new")
        self.assertIn("Compared 1 pair(s).", out)
        self.assertEqual(files, ["copy-vs-new-390-light.png"])


if __name__ == "__main__":
    unittest.main()
