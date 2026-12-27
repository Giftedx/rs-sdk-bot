"""Check a Git diff for bar-lowering shortcuts, secrets, hidden characters, and weakened gates.

mp.py guard [--staged | --base REF]

Default checks uncommitted changes against HEAD plus untracked non-ignored files.
--staged checks staged changes only.
--base REF compares the working tree against the merge base with REF.

Reports rule names and locations only — never prints matched secret or line contents.
Needs no packages and runs on Python 3.9 or later.
Some floor-guard rule designs are adapted from addyosmani/agent-skills (MIT).
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HOME = Path(__file__).resolve().parent
MAX_UNTRACKED_BYTES = 1024 * 1024

SUPPRESSIONS_RE = re.compile(
    r"@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable|biome-ignore|"
    r"# *noqa|# *type: *ignore|# *pyright: *ignore|# *pylint: *disable|# *pragma: *no cover|"
    r"rubocop:disable|// *nolint|#!?\[allow\(|@SuppressWarnings|"
    r"(?:istanbul|v8|c8) ignore|nosemgrep|gitleaks:allow|Stryker disable"
)
STUBS_RE = re.compile(
    r"throw new (?:Error|NotImplemented).*[Nn]ot implemented|raise NotImplementedError|"
    r"\b(?:todo|unimplemented)!\(|\bpass\s*# *stub"
)
# Matches consecutive added lines; commented catches and narrow `except KeyError: pass` are allowed.
EMPTY_CATCH_RE = re.compile(
    r"\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|"
    r"\bexcept(?:\s+(?:Base)?Exception(?:\s+as\s+\w+)?)?\s*:\s*(?:pass|\.\.\.)[ \t]*(?:\n|$)"
)
SKIPS_RE = re.compile(
    r"\b(?:it|test|describe|context|suite|bench|pytest|unittest)(?:\.\w+)*\."
    r"(?:skip|skipif|skipIf|skipUnless|only|todo|fixme|xfail)\b|"
    r"(?<!\.)(?<!\bdef )(?<!\bfunction )\b(?:(?:xit|xtest|xdescribe|fdescribe)\(|fit\(\s*(?:[\"'`]|$))|"
    r"\bskipTest\(|\bt\.Skip(?:f|Now)?\(|@(?:Disabled|Ignore)\b|#\[ignore\b"
)
RUBY_SKIPS_RE = re.compile(
    r"^\s*[xf](?:it|specify|example|describe|context)\b(?!\s*=)|"
    r"^\s*(?:skip|pending)(?:\s*$|\s*\(|\s+(?:[\"']|if\b|unless\b))|"
    r"^\s*(?:RSpec\.)?(?:it|specify|example|describe|context)\b.*,\s*"
    r"(?::(?:skip|pending|focus)\b|(?:skip|pending|focus):\s*(?!false|nil))"
)
GATE_FILE_RE = re.compile(
    r"(^|/)(?:\.github/workflows/[^/]+|\.gitlab-ci[^/]*|Makefile|Jenkinsfile|package\.json|"
    r"pyproject\.toml|pytest\.ini|tox\.ini|setup\.cfg|\.coveragerc|\.?codecov\.ya?ml|"
    r"\.pre-commit-config\.yaml|\.?ruff\.toml|\.flake8|mypy\.ini|\.eslintrc[^/]*|"
    r"(?:eslint|jest|vitest|vite|playwright)\.config\.[^/]+|[^/]+\.(?:sh|ps1))$|(^|/)\.husky/"
)
GATE_BYPASS_RE = re.compile(
    r"continue-on-error:\s*true|allow_failure:\s*true|--exit-zero\b|"
    r"passWithNoTests(?![\"']?\s*[:=]\s*(?:false|0)\b)|--no-verify\b|--deselect\b|"
    r"\s-k[\s=]*\\?[\"']?not\s"
)
OR_TRUE_RE = re.compile(r"\|\|\s*(?:true|:|exit\s+0)(?:\s|$|[\"'])")
SCRIPT_RE = re.compile(r"\.(?:sh|ps1)$")
CHECK_SCRIPT_RE = re.compile(
    r"(?:^|[/_.-])(?:ci|tests?|lint|checks?|verify|validate|gates?|hooks?|pre-commit|pre-push|\.husky)(?=[/_.-])",
    re.IGNORECASE,
)
CHECK_COMMAND_RE = re.compile(
    r"\b(?:tests?(?!\s+-)|pytest|tox|nox|lint|eslint|ruff|mypy|pyright|tsc|flake8|black|prettier|biome|"
    r"jest|vitest|playwright|cypress|clippy|vet|check|verify|validate|audit|coverage|typecheck|"
    r"shellcheck|rspec|rubocop|semgrep|gitleaks|build(?!\s*\|\|))\b",
    re.IGNORECASE,
)
COVERAGE_MIN_RE = re.compile(
    r"\b(fail[_-]under|branches|functions|lines|statements|min[_-]?coverage)\b[\"']?\s*[=: ]\s*(\d+(?:\.\d+)?)",
    re.IGNORECASE,
)
MAX_WARNINGS_RE = re.compile(r"(max-warnings)[\s=]+(\d+)", re.IGNORECASE)
TEST_TOLERANCE_RE = re.compile(r"\b(abs|rel|delta|atol|rtol|tolerance|epsilon)\s*[=:]\s*(\d+(?:\.\d+)?(?:e-?\d+)?)", re.IGNORECASE)
LIMIT_KEY_RE = re.compile(r"^(?:fail[_-]under|min[_-]?coverage|max-warnings)$", re.IGNORECASE)
JS_COVERAGE_FILE_RE = re.compile(r"(?:^|/)(?:package\.json|(?:jest|vitest|vite)\.config\.[^/]+)$")
LINT_SELECT_RE = re.compile(r"\b(?:extend-)?select\s*=\s*\[([^\]]*)\]")
ASSERTION_RE = re.compile(
    r"\b(?:expect|should|assert(?:[A-Z_]\w*)?|pytest\.(?:raises|warns))\b|\bt\.(?:Errorf?|Fatalf?|Fail(?:Now)?)\("
)
COMMENT_ONLY_RE = re.compile(r"^\s*(?://|/\*|\*/|\*|#(?!\s*(?:include|define|if|pragma))|--|<!--)")
DOC_RE = re.compile(r"\.(?:md|mdx|rst|txt)$", re.IGNORECASE)
SELF_RE = re.compile(r"(?:^|/)(?:guard\.py|test_guard\.py|floor-guard\.mjs)$")
TEST_RE = re.compile(
    r"\.(?:test|spec)\.[^/]+$|_(?:test|spec)\.[^/]+$|(^|/)test_[^/]+$|(^|/)__tests__/|"
    r"(^|/)tests/[^/]+\.rs$|(?:Test|Tests|IT)\.(?:java|kt|cs|scala|swift)$",
    re.IGNORECASE,
)
JS_TEST_DIR_RE = re.compile(
    r"(^|/)tests?/(?!(?:[^/]+/)*(?:fixtures?|helpers?|support|utils?|mocks?|data)/)(?:[^/]+/)*[^/]+\.[cm]?[jt]sx?$",
    re.IGNORECASE,
)

# Secret filenames and well-formed provider keys (exported for reuse in tests).
_COPY = r"(?:\.(?:bak|backup|old|orig|save|copy|\d+))?"
_DATA = r"(?:\.(?:json|ya?ml|toml|ini|txt|cfg|conf|csv))?"
KEY_FILE_RE = re.compile(
    r".+\.(?:pem|key|p12|pfx|ppk|jks|keystore|kdbx)(?:\.(?:example|sample|template))?"
    + _COPY
    + r"|id_(?:rsa|dsa|ecdsa|ed25519).*",
    re.IGNORECASE,
)
SECRET_NAME_RE = re.compile(
    r"\.env(?:rc)?(?:[._-].+)?|(?:.+\.env(?:rc)?(?:\.(?:local|dev|prod|stag|test)\w*)?|.+\.(?:tfvars|tfstate)"
    r"|(?:.*[._-])?(?:client[-_]?secret|service[-_]?account).*\.json"
    r"|(?:.*[._-])?(?:o?auth|credentials?|token|secrets?|cookies?|passwords?|passwd|passphrase|"
    r"storage[-_]?state|(?:api|private)[-_]?keys?)"
    + _DATA
    + r"|\.(?:npmrc|netrc|pypirc|pgpass|my\.cnf|boto|s3cfg|dockercfg|git-credentials|htpasswd)|"
    r"_netrc|kubeconfig(?:\.ya?ml)?)"
    + _COPY,
    re.IGNORECASE,
)
SAMPLE_NAME_RE = re.compile(r"(?:.*[._-])?(?:example|sample|template)(?:\.env)?" + _DATA, re.IGNORECASE)
SECRET_FOLDER_RE = re.compile(r"(?:.*/)?(?:\.(?:aws|ssh|gnupg|docker|kube|azure)|\.config/gcloud)/.*", re.IGNORECASE)

KEY_RE = re.compile(
    r"(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{50}|glpat-[\w-]{20}|"
    r"sk-(?:ant|proj|svcacct|admin)-[\w-]{20,}|sk-[A-Za-z0-9]{32,}|"
    r"[rs]k_live_[A-Za-z0-9]{20,}|A[KS]IA[0-9A-Z]{16}|AIza[\w-]{35}|"
    r"xox[abeprs]-[\w-]{20,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|"
    r"pypi-AgE[\w-]{50,}|-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----)"
)
PLACEHOLDER_RE = re.compile(r"example|your|x{4}|0{6}|1234567|abcdefg", re.IGNORECASE)
HIDDEN_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\U000e0000-\U000e007f]")

SKIP_UNTRACKED_PARTS = {"node_modules", ".venv", "venv", "__pycache__", ".git"}
VERIFY_RANK = {"builder": 0, "reviewer": 1, "user": 2}


class GuardError(Exception):
    pass


def is_secret_filename(rel):
    norm = rel.replace("\\", "/")
    name = norm.rsplit("/", 1)[-1]
    if SECRET_FOLDER_RE.fullmatch(norm) or KEY_FILE_RE.fullmatch(name):
        return True
    return bool(SECRET_NAME_RE.fullmatch(name) and not SAMPLE_NAME_RE.fullmatch(name))


def is_test(path):
    return bool(TEST_RE.search(path) or (not GATE_FILE_RE.search(path) and JS_TEST_DIR_RE.search(path)))


def is_doc(path):
    return bool(DOC_RE.search(path))


def is_self(path):
    return bool(SELF_RE.search(path))


def parse_diff(diff_text):
    """Parse unified git diff (-U0 -M) into added, removed, deleted, and renamed records."""
    added = []
    removed = []
    deleted = []
    renamed = []

    def strip_prefix(text):
        text = text.rstrip("\t")
        if text.startswith(("a/", "b/")):
            return text[2:]
        return text

    cur_file = ""
    old_file = ""
    in_header = False
    old_line = 0
    new_line = 0
    for raw in diff_text.split("\n"):
        line = raw[:-1] if raw.endswith("\r") else raw
        if line.startswith("diff "):
            in_header = True
        elif line.startswith("@@"):
            in_header = False
            match = re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)", line)
            if match:
                old_line = int(match.group(1))
                new_line = int(match.group(2))
        elif in_header:
            if line.startswith("rename from "):
                renamed.append({"from": line[12:], "to": ""})
            elif line.startswith("rename to ") and renamed:
                renamed[-1]["to"] = line[10:]
            elif line.startswith("--- "):
                old_file = strip_prefix(line[4:])
            elif line.startswith("+++ "):
                new_file = strip_prefix(line[4:])
                if new_file == "/dev/null":
                    cur_file = old_file
                    deleted.append(cur_file)
                else:
                    cur_file = new_file
        elif line.startswith("+"):
            added.append({"file": cur_file, "line": new_line, "text": line[1:]})
            new_line += 1
        elif line.startswith("-"):
            removed.append({"file": cur_file, "old_path": old_file, "line": old_line, "text": line[1:]})
            old_line += 1
        elif line.startswith(" "):
            old_line += 1
            new_line += 1
    return {"added": added, "removed": removed, "deleted": deleted, "renamed": renamed}


def _empty_catches(added):
    hits = []
    idx = 0
    total = len(added)
    while idx < total:
        end = idx + 1
        while (
            end < total
            and added[end]["file"] == added[idx]["file"]
            and added[end]["line"] == added[end - 1]["line"] + 1
        ):
            end += 1
        block = "\n".join(item["text"] for item in added[idx:end])
        for match in EMPTY_CATCH_RE.finditer(block):
            line_offset = block.count("\n", 0, match.start())
            hits.append(added[idx + line_offset])
        idx = end
    return hits


def _compare_numeric_limits(added, removed, pattern, file_pred, direction, flag):
    def collect(lines, is_removed):
        found = {}
        for item in lines:
            path = item["old_path"] if is_removed else item["file"]
            if not file_pred(path) or COMMENT_ONLY_RE.match(item["text"]):
                continue
            for match in pattern.finditer(item["text"]):
                key = (path, match.group(1).lower())
                found.setdefault(key, []).append((float(match.group(2)), item))
        return found

    was_map = collect(removed, True)
    now_map = collect(added, False)
    now_names = {name for _, name in now_map}
    for (path, name), was_vals in was_map.items():
        first_item = was_vals[0][1]
        is_limit_file = bool(LIMIT_KEY_RE.fullmatch(name) or JS_COVERAGE_FILE_RE.search(path))
        if (
            (path, name) not in now_map
            and not is_test(path)
            and not SCRIPT_RE.search(path)
            and is_limit_file
            and (direction == "max" or any(v > 0 for v, _ in was_vals))
            and name not in now_names
        ):
            flag("threshold-weakened", f"{path}:{first_item['line']} (removed {name})")
        now_vals = now_map.get((path, name), [])
        for (old_n, _), (new_n, new_item) in zip(was_vals, now_vals):
            loosened = new_n < old_n if direction == "min" else new_n > old_n
            if loosened:
                rule = "test-made-easier" if is_test(path) else "threshold-weakened"
                flag(rule, f"{path}:{new_item['line']}")


def check_json_gates(base_checks, cur_checks, base_bar, cur_bar):
    """Compare base vs current checks.json and bar.json to catch silent weakening.

    A current file that is deleted or not a JSON object holds no gates, so each gate of the base counts as removed.
    """
    findings = []
    cur_checks = cur_checks if isinstance(cur_checks, dict) else {}
    cur_bar = cur_bar if isinstance(cur_bar, dict) else {}

    if isinstance(base_checks, dict):
        if base_checks.get("stop_hook", True) and not cur_checks.get("stop_hook", True):
            findings.append(("checks-weakened", ".masterpiece/checks.json (stop_hook disabled)"))
        old_items = {
            c["name"]: c for c in base_checks.get("checks", []) if isinstance(c, dict) and isinstance(c.get("name"), str)
        }
        new_items = {
            c["name"]: c for c in cur_checks.get("checks", []) if isinstance(c, dict) and isinstance(c.get("name"), str)
        }
        for name, old_c in old_items.items():
            if name not in new_items:
                findings.append(("checks-weakened", f".masterpiece/checks.json (removed check {name})"))
            elif not old_c.get("full_only") and new_items[name].get("full_only"):
                findings.append(("checks-weakened", f".masterpiece/checks.json ({name} moved to full_only)"))

    if isinstance(base_bar, dict):
        old_crit = {
            c["id"]: c for c in base_bar.get("criteria", []) if isinstance(c, dict) and isinstance(c.get("id"), str)
        }
        new_crit = {
            c["id"]: c for c in cur_bar.get("criteria", []) if isinstance(c, dict) and isinstance(c.get("id"), str)
        }
        for ident, old_c in old_crit.items():
            if ident not in new_crit:
                findings.append(("bar-weakened", f".masterpiece/bar.json (removed criterion {ident})"))
                continue
            new_c = new_crit[ident]
            if old_c.get("run") and not new_c.get("run") and new_c.get("look"):
                findings.append(("bar-weakened", f".masterpiece/bar.json ({ident} changed from run to look)"))
            old_v = VERIFY_RANK.get(old_c.get("verify", "builder"), 0)
            new_v = VERIFY_RANK.get(new_c.get("verify", "builder"), 0)
            if new_v < old_v:
                findings.append(("bar-weakened", f".masterpiece/bar.json ({ident} verify level lowered)"))

    return findings


def analyze_diff(diff_text, extra_added=None, extra_files=None):
    """Analyze a unified diff and optional untracked added lines. Returns list of (rule, where)."""
    parsed = parse_diff(diff_text)
    added = list(parsed["added"]) + list(extra_added or [])
    removed = parsed["removed"]
    deleted = set(parsed["deleted"])
    renamed = parsed["renamed"]
    findings = []
    seen = set()

    def flag(rule, where):
        pair = (rule, where)
        if pair not in seen:
            seen.add(pair)
            findings.append(pair)

    touched_files = sorted({item["file"] for item in added if item["file"]} | set(extra_files or []))
    for path in touched_files:
        if not is_self(path) and is_secret_filename(path):
            flag("secret-detected", f"{path} (secret file name)")

    for item in added:
        path = item["file"]
        line = item["line"]
        text = item["text"]
        if is_self(path):
            continue
        # Secrets and hidden Unicode are checked in every text file, including docs and configs.
        for match in KEY_RE.finditer(text):
            if not PLACEHOLDER_RE.search(match.group(0)):
                flag("secret-detected", f"{path}:{line}")
                break
        if HIDDEN_RE.search(text):
            if not (line == 1 and text.startswith("\ufeff") and not HIDDEN_RE.search(text[1:])):
                flag("hidden-unicode", f"{path}:{line}")
        if is_doc(path):
            continue
        if SUPPRESSIONS_RE.search(text):
            flag("silenced-checker", f"{path}:{line}")
        if STUBS_RE.search(text):
            flag("unfinished-work", f"{path}:{line}")
        if is_test(path) and (SKIPS_RE.search(text) or (path.lower().endswith(".rb") and RUBY_SKIPS_RE.search(text))):
            flag("test-made-easier", f"{path}:{line}")
        if GATE_FILE_RE.search(path) and not COMMENT_ONLY_RE.match(text):
            or_true = bool(
                OR_TRUE_RE.search(text)
                and (not SCRIPT_RE.search(path) or CHECK_SCRIPT_RE.search(path) or CHECK_COMMAND_RE.search(text))
            )
            if or_true or GATE_BYPASS_RE.search(text):
                flag("gate-bypassed", f"{path}:{line}")

    for item in _empty_catches(added):
        if not is_doc(item["file"]) and not is_self(item["file"]):
            flag("unfinished-work", f"{item['file']}:{item['line']}")

    for path in parsed["deleted"]:
        if is_test(path):
            flag("test-deleted", f"{path} (file deleted)")
    for entry in renamed:
        src, dst = entry["from"], entry["to"]
        if is_test(src) and dst and not is_test(dst):
            flag("test-deleted", f"{src} -> {dst} (no longer a test file name)")

    _compare_numeric_limits(added, removed, COVERAGE_MIN_RE, lambda f: bool(GATE_FILE_RE.search(f)), "min", flag)
    _compare_numeric_limits(added, removed, MAX_WARNINGS_RE, lambda f: bool(GATE_FILE_RE.search(f)), "max", flag)
    _compare_numeric_limits(added, removed, TEST_TOLERANCE_RE, is_test, "max", flag)

    # Dropped ruff/flake8/linter select codes in gate files.
    def select_codes(lines, path):
        codes = set()
        for item in lines:
            item_path = item.get("old_path", item["file"])
            if item_path == path:
                match = LINT_SELECT_RE.search(item["text"])
                if match:
                    codes.update(re.findall(r"[A-Z]+\d*", match.group(1)))
        return codes

    removed_select_files = {
        item["old_path"] for item in removed if GATE_FILE_RE.search(item["old_path"]) and LINT_SELECT_RE.search(item["text"])
    }
    for path in sorted(removed_select_files):
        was = select_codes(removed, path)
        now = select_codes(added, path)
        if any(not any(code.startswith(n) for n in now) for code in was):
            flag("rule-removed", f"{path} (lint select)")

    # Net assertion removal per non-deleted test file.
    rem_assert = {}
    add_assert = {}
    for item in removed:
        path = item["old_path"]
        if is_test(path) and path not in deleted and not COMMENT_ONLY_RE.match(item["text"]) and ASSERTION_RE.search(item["text"]):
            rem_assert[path] = rem_assert.get(path, 0) + 1
    for item in added:
        path = item["file"]
        if is_test(path) and path not in deleted and not COMMENT_ONLY_RE.match(item["text"]) and ASSERTION_RE.search(item["text"]):
            add_assert[path] = add_assert.get(path, 0) + 1
    for path, rem_count in sorted(rem_assert.items()):
        add_count = add_assert.get(path, 0)
        if rem_count > add_count:
            flag("assertion-removed", f"{path} ({rem_count} removed, {add_count} added)")

    return findings


def _git(repo, *args):
    return subprocess.run(
        ["git", *args],
        cwd=repo,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
    )


def _git_bytes(repo, *args):
    return subprocess.run(["git", *args], cwd=repo, capture_output=True, timeout=60)


def _read_json_or_none(text):
    if not text:
        return None
    try:
        return json.loads(text.lstrip("\ufeff"))
    except ValueError:
        return None


def _untracked_added(repo):
    proc = _git_bytes(repo, "ls-files", "-z", "--others", "--exclude-standard")
    if proc.returncode != 0:
        return [], []
    added = []
    files = []
    for raw in proc.stdout.split(b"\0"):
        if not raw:
            continue
        rel = os.fsdecode(raw).replace("\\", "/")
        parts = set(rel.split("/"))
        if parts & SKIP_UNTRACKED_PARTS or rel.startswith(".masterpiece/state/"):
            continue
        files.append(rel)
        path = repo / rel
        if not path.is_file() or path.is_symlink():
            continue
        try:
            if path.stat().st_size > MAX_UNTRACKED_BYTES:
                continue
            data = path.read_bytes()
        except OSError:
            continue
        if b"\x00" in data:
            continue
        text = data.decode("utf-8", errors="replace")
        for idx, line in enumerate(text.splitlines(), 1):
            added.append({"file": rel, "line": idx, "text": line})
    return added, files


def _git_repo_root(start):
    if not shutil.which("git"):
        raise GuardError("git is not installed or not on PATH.")
    proc = _git(start, "rev-parse", "--show-toplevel")
    if proc.returncode != 0:
        raise GuardError("Not inside a Git repository. Run mp.py guard inside a Git repo.")
    return Path(proc.stdout.strip())


def run(args):
    cwd = Path.cwd()
    repo = _git_repo_root(cwd)
    base_ref = None
    extra_added = []
    extra_files = []

    if args.staged:
        diff = _git(repo, "diff", "--no-ext-diff", "-U0", "-M", "--cached")
        if diff.returncode != 0:
            raise GuardError(diff.stderr.strip() or "git diff --cached failed.")
        diff_text = diff.stdout
        has_head = _git(repo, "rev-parse", "--verify", "HEAD").returncode == 0
        base_ref = "HEAD" if has_head else None
    elif args.base:
        mb = _git(repo, "merge-base", args.base, "HEAD")
        if mb.returncode != 0:
            raise GuardError(f"Cannot resolve merge base with {args.base!r}. Check the ref name.")
        base_ref = mb.stdout.strip()
        diff = _git(repo, "diff", "--no-ext-diff", "-U0", "-M", base_ref)
        if diff.returncode != 0:
            raise GuardError(diff.stderr.strip() or "git diff failed.")
        diff_text = diff.stdout
        extra_added, extra_files = _untracked_added(repo)
    else:
        has_head = _git(repo, "rev-parse", "--verify", "HEAD").returncode == 0
        if has_head:
            base_ref = "HEAD"
            diff = _git(repo, "diff", "--no-ext-diff", "-U0", "-M", "HEAD")
            if diff.returncode != 0:
                raise GuardError(diff.stderr.strip() or "git diff HEAD failed.")
            diff_text = diff.stdout
        else:
            diff = _git(repo, "diff", "--no-ext-diff", "-U0", "-M", "--cached")
            diff_text = diff.stdout if diff.returncode == 0 else ""
        extra_added, extra_files = _untracked_added(repo)

    findings = analyze_diff(diff_text, extra_added=extra_added, extra_files=extra_files)

    if base_ref:
        def load_base(rel):
            p = _git(repo, "show", f"{base_ref}:{rel}")
            return _read_json_or_none(p.stdout) if p.returncode == 0 else None

        def load_cur(rel):
            if args.staged:
                p = _git(repo, "show", f":{rel}")
                return _read_json_or_none(p.stdout) if p.returncode == 0 else None
            path = repo / rel
            if not path.is_file():
                return None
            return _read_json_or_none(path.read_text(encoding="utf-8", errors="replace"))

        findings.extend(
            check_json_gates(
                load_base(".masterpiece/checks.json"),
                load_cur(".masterpiece/checks.json"),
                load_base(".masterpiece/bar.json"),
                load_cur(".masterpiece/bar.json"),
            )
        )

    if not findings:
        print("Clean. No shortcuts, secrets, or weakened gates found.")
        return 0
    for rule, where in findings:
        print(f"  {rule:<18} {where}")
    print(
        f"\n{len(findings)} finding(s). "
        "A hit is a question, not a verdict: fix shortcuts, or justify intentional removals to the user."
    )
    return 1


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="mp.py guard", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--staged", action="store_true", help="check staged changes only")
    mode.add_argument("--base", metavar="REF", help="compare working tree against merge base with REF")
    try:
        return run(parser.parse_args(argv))
    except GuardError as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
