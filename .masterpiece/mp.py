"""Check the project, track its quality bar, and capture what the user sees.

mp.py status                        show where the work stands (now, PRODUCT, checks, bar)
mp.py check [NAME ...] [--full]     run the checks in .masterpiece/checks.json
mp.py bar [--run]                   show what this product must achieve and what is proven
mp.py prove ID --saw TEXT           record what you observed for one criterion
mp.py look URL_OR_FILE              capture a page and measure common faults
mp.py compare LEFT RIGHT            stitch two PNGs or look captures side by side
mp.py guard [--staged | --base REF] check diff for shortcuts, secrets, and weakened gates
"""

import argparse
import contextlib
import datetime
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOME = Path(__file__).resolve().parent
ROOT = HOME.parent
STATE = HOME / "state"
CHECKS = HOME / "checks.json"
BAR = HOME / "bar.json"
EVIDENCE = HOME / "evidence.json"
LAST_STOP = STATE / "last_stop.json"

# Changes here do not alter the product, so they do not make evidence stale.
NOT_PRODUCT = (".masterpiece/", ".claude/", ".agents/", ".codex/")
NOT_PRODUCT_FILES = {"AGENTS.md", "CLAUDE.md", "PRODUCT.md"}
SKIP_DIRS = {
    ".git",
    ".hg",
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".next",
    ".svelte-kit",
    ".nuxt",
    ".turbo",
    ".cache",
    ".pytest_cache",
    ".ruff_cache",
    ".mypy_cache",
}
# These names hold build output beside a project file. Elsewhere, such as src/build, they can hold source.
OUTPUT_DIRS = {"target", "dist", "build", "out", "coverage"}
PROJECT_FILES = {
    "package.json",
    "pyproject.toml",
    "setup.py",
    "Cargo.toml",
    "pom.xml",
    "build.gradle",
    "CMakeLists.txt",
}
TAIL = 60
HOOK_BUDGET = 270
MAX_BLOCKS = 3
VERIFY_LEVELS = ("builder", "reviewer", "user")


class Problem(Exception):
    """A fault that the user can repair. The message says how."""


def read_json(path, default=None):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except ValueError as exc:
        raise Problem(f"{path.name} is not valid JSON. {exc}") from exc


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    draft = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    draft.write_bytes((json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    for attempt in range(20):
        try:
            return os.replace(draft, path)
        except PermissionError:
            # On Windows, a virus scanner or another reader can hold the file for a moment.
            if attempt == 19:
                draft.unlink()
                raise
            time.sleep(0.05)


@contextlib.contextmanager
def locked():
    """Let one process at a time read and change state files. The system frees the lock if a process dies."""
    STATE.mkdir(parents=True, exist_ok=True)
    with open(STATE / "lock", "a+b") as file:
        end = time.monotonic() + 30
        while True:
            try:
                file.seek(0)
                if os.name == "nt":
                    import msvcrt

                    msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() > end:
                    raise Problem("Another mp.py command held the evidence for 30 s. Try again.") from None
                time.sleep(0.02)
        try:
            yield
        finally:
            if os.name == "nt":
                file.seek(0)
                msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)


def read_evidence():
    with locked():
        return read_json(EVIDENCE, {})


# ---------------------------------------------------------------- fingerprint


def git_names(top):
    """Names of the tracked and untracked files that Git does not ignore, or None if Git cannot tell."""

    def git(*args):
        return subprocess.run(["git", *args], cwd=top, capture_output=True, timeout=120)

    if not shutil.which("git"):
        return None
    try:
        if git("rev-parse", "--is-inside-work-tree").stdout.strip() != b"true":
            return None
        listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".")
        # An outer repository can ignore this whole folder. Then its list says nothing about the product.
        if listed.returncode or git("check-ignore", "-q", str(top)).returncode == 0:
            return None
    except (subprocess.TimeoutExpired, OSError):
        return None
    names = {os.fsdecode(name) for name in listed.stdout.split(b"\0") if name}
    # In a submodule that is not checked out, Git names only the folder itself. Following that name never ends.
    return None if "./" in names else sorted(names)


def walk_names(top):
    names = []
    for folder, dirs, files in os.walk(top):
        output = OUTPUT_DIRS if PROJECT_FILES & set(files) else set()
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS | output)
        names += [(Path(folder) / name).relative_to(top).as_posix() for name in files]
    return names


def content(path):
    """Hash what the file holds now. Line ends do not count, because Git can change them at checkout."""
    try:
        if path.is_symlink():
            return "link " + os.readlink(path)
        return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    except FileNotFoundError:
        return None
    except OSError:
        return "unreadable"


def product_entries(top=ROOT, prefix=""):
    """Map each product file to a hash of its content. Staging or committing changes nothing here."""
    names = git_names(top)
    names = walk_names(top) if names is None else names
    if not prefix:
        names = [n for n in names if not n.startswith(NOT_PRODUCT) and n not in NOT_PRODUCT_FILES]
    entries, files = {}, []
    for name in names:
        path = top / name
        if path.is_dir() and not path.is_symlink():
            # Git lists a repository inside this one as a single name.
            entries.update(product_entries(path, f"{prefix}{name.rstrip('/')}/"))
        else:
            files.append(name)
    with ThreadPoolExecutor(8) as pool:
        hashes = pool.map(content, [top / name for name in files])
        entries.update({prefix + name: digest for name, digest in zip(files, hashes) if digest})
    return entries


def pattern(glob):
    """A * also crosses folders, so a pattern covers too much before it covers too little."""
    glob = re.sub(r"^\./", "", glob.replace("\\", "/"))
    if glob.endswith("/"):
        glob += "*"
    parts = re.split(r"(\*\*/|\*+|\?)", glob)
    # Brackets are literal, because file names such as app/[id]/page.tsx are common.
    known = {"**/": "(?:.*/)?", "?": "."}
    return re.compile("".join(known.get(p) or (".*" if p.startswith("*") else re.escape(p)) for p in parts))


def fingerprint(entries, globs=None):
    patterns = [pattern(g) for g in globs or []]
    chosen = sorted(
        (name, digest) for name, digest in entries.items() if not patterns or any(p.fullmatch(name) for p in patterns)
    )
    return hashlib.sha256(repr(chosen).encode("utf-8", "surrogateescape")).hexdigest()[:16]


def stop_state(entries=None):
    entries = product_entries() if entries is None else entries
    checks_hash = hashlib.sha256(CHECKS.read_bytes()).hexdigest()[:8] if CHECKS.exists() else "00000000"
    return fingerprint(entries) + checks_hash


# --------------------------------------------------------------------- checks


def command(argv):
    if not isinstance(argv, list) or not all(isinstance(a, str) for a in argv) or not argv or not argv[0]:
        raise Problem('Write each command as a list, for example ["npm", "test"].')
    if argv[0] == "@python":
        return [sys.executable, *argv[1:]]
    found = None
    if "/" not in argv[0] and "\\" not in argv[0]:
        bin_dir = "Scripts" if os.name == "nt" else "bin"
        local_bins = [
            str(p)
            for p in (ROOT / ".venv" / bin_dir, ROOT / "venv" / bin_dir, ROOT / "node_modules" / ".bin")
            if p.is_dir()
        ]
        if local_bins:
            found = shutil.which(argv[0], path=os.pathsep.join(local_bins))
    # On Windows, npm and similar tools are .cmd files that a bare name does not start.
    if not found:
        found = shutil.which(argv[0])
    if not found and (ROOT / argv[0]).exists():
        found = str(ROOT / argv[0])
    if not found:
        raise Problem(f"{argv[0]} is not installed or not on PATH.")
    return [found, *argv[1:]]


def stop_tree(process):
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    process.wait()


def format_tail(output):
    lines = output.rstrip().splitlines()
    tail = "\n".join(lines[-TAIL:]) or "The command printed nothing."
    if len(lines) > TAIL:
        tail = f"[{len(lines) - TAIL} earlier lines not shown]\n{tail}"
    return tail


def execute(argv, timeout):
    """Return (ok, output). Output goes through a file so that a full pipe cannot block a child."""
    try:
        full = command(argv)
    except Problem as exc:
        return False, str(exc)
    with tempfile.TemporaryFile() as log:
        try:
            process = subprocess.Popen(
                full,
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=os.name != "nt",
            )
        except OSError as exc:
            return False, f"{argv[0]} did not start. {exc}"
        note = ""
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            stop_tree(process)
            note = f"\nStopped after {timeout:.0f} s. The command did not finish."
        except KeyboardInterrupt:
            stop_tree(process)
            raise
        log.seek(0)
        output = log.read().decode("utf-8", "replace") + note
    return process.returncode == 0 and not note, output


def load_checks():
    config = read_json(CHECKS, {})
    checks = config.get("checks", []) if isinstance(config, dict) else None
    if not isinstance(checks, list):
        raise Problem('checks.json needs {"checks": [{"name": ..., "run": [...]}]}.')
    names = [c.get("name") if isinstance(c, dict) else None for c in checks]
    if not all(isinstance(n, str) and n for n in names) or len(set(names)) != len(names):
        raise Problem("Give each check in checks.json its own name.")
    limit = config.setdefault("timeout_seconds", 240)
    if isinstance(limit, bool) or not isinstance(limit, (int, float)) or limit <= 0:
        raise Problem("timeout_seconds in checks.json must be a number above 0.")
    return config, checks


def run_checks(checks, limit, budget=None, out=print):
    failed = []
    end = time.monotonic() + budget if budget else None
    for check in checks:
        left = min(limit, end - time.monotonic()) if end else limit
        if left <= 0:
            failed.append((check["name"], "Not run. The time budget ended first."))
            out(f"SKIP  {check['name']}")
            continue
        start = time.monotonic()
        ok, output = execute(check.get("run"), left)
        out(f"{'PASS' if ok else 'FAIL'}  {check['name']}  {time.monotonic() - start:.1f} s")
        if not ok:
            failed.append((check["name"], format_tail(output)))
    return failed


def record_checks(state, checks, chosen, failures, hook_blocks=None):
    """Merge only checks actually run on this source. The stop hook runs just the defaults."""
    defaults = {c["name"] for c in checks if not c.get("full_only")}
    failed = {name for name, _ in failures}
    with locked():
        last = read_json(LAST_STOP, {})
        results = {}
        same = last.get("state") == state
        if same:
            # Older records stored one verdict. A pass covered at least the default checks.
            if last.get("passed"):
                results.update(dict.fromkeys(defaults, True))
            results.update(last.get("results", {}))
        results.update({c["name"]: c["name"] not in failed for c in chosen})
        defaults_passed = all(results.get(name) for name in defaults)
        # A manual run must not use a stop attempt or repeat a block. Only a pass of every default restarts the limit.
        blocked = same and last.get("blocks", 0) > 0 and last.get("stop_checked", True)
        blocks = 0 if defaults_passed else last.get("blocks", 0)
        write_json(
            LAST_STOP,
            {
                "state": state,
                "passed": bool(results) and defaults_passed and all(results.values()),
                "results": results,
                "blocks": blocks if hook_blocks is None else hook_blocks,
                "stop_checked": hook_blocks is not None or defaults_passed or blocked,
            },
        )


def cmd_check(args):
    config, checks = load_checks()
    if not checks:
        raise Problem(
            "No checks yet. Add the project's own commands to .masterpiece/checks.json, for example\n"
            '  {"checks": [{"name": "tests", "run": ["npm", "test"]}]}'
        )
    if args.names:
        unknown = set(args.names) - {c["name"] for c in checks}
        if unknown:
            raise Problem(f"No check named {', '.join(sorted(unknown))}.")
        chosen = [c for c in checks if c["name"] in args.names]
    else:
        chosen = [c for c in checks if args.full or not c.get("full_only")]
    before_state = stop_state()
    failed = run_checks(chosen, config["timeout_seconds"])
    if chosen:
        record_checks(before_state, checks, chosen, failed)
    for name, tail in failed:
        print(f"\n--- {name}\n{tail}")
    left_out = len(checks) - len(chosen)
    print(
        f"\n{len(chosen) - len(failed)} of {len(chosen)} passed."
        + (f" {left_out} not run. Use --full." if left_out and not args.names else "")
    )
    return int(bool(failed))


# ------------------------------------------------------------------------ bar


def load_bar():
    data = read_json(BAR, {})
    criteria = data.get("criteria", []) if isinstance(data, dict) else None
    if not isinstance(criteria, list):
        raise Problem('bar.json needs {"criteria": [...]}.')
    seen = set()
    for item in criteria:
        ident = item.get("id") if isinstance(item, dict) else None
        if not isinstance(ident, str) or not ident or ident in seen or not item.get("claim"):
            raise Problem("Give each criterion in bar.json a claim and its own id. An id is a text in quotes.")
        if bool(item.get("run")) == bool(item.get("look")):
            raise Problem(f'Criterion {ident} needs either "run" (a command) or "look" (what to observe).')
        if "verify" in item:
            if item.get("run"):
                raise Problem(f'Criterion {ident}: "verify" applies only to "look" criteria, not "run".')
            if item["verify"] not in VERIFY_LEVELS:
                raise Problem(f'Criterion {ident}: "verify" must be one of {", ".join(VERIFY_LEVELS)}.')
        for key in ("run", "files"):
            value = item.get(key, [])
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise Problem(f'In criterion {ident}, write "{key}" as a list of texts.')
        seen.add(ident)
    return criteria


def terms(item):
    """Evidence counts only for the claim, method, and verification level that it was recorded for."""
    return {key: item[key] for key in ("claim", "run", "look", "files", "verify") if item.get(key)}


def require_files(item, entries):
    for glob in item.get("files", []):
        if not any(pattern(glob).fullmatch(name) for name in entries):
            hint = ' Add "/**" to match files inside the folder.' if (ROOT / glob).is_dir() else ""
            raise Problem(
                f'Criterion {item["id"]}: "{glob}" in files matches no product file, so its evidence '
                f"could never go stale.{hint} Correct it in bar.json."
            )


def standing(item, evidence, entries):
    record = evidence.get(item["id"])
    if not record or record.get("terms") != terms(item):
        return "UNPROVEN", None
    if record["fingerprint"] != fingerprint(entries, item.get("files")):
        return "STALE", record
    if not record["met"]:
        return "NOT MET", record
    need = item.get("verify")
    by = record.get("by", "builder")
    if need == "reviewer" and by not in ("reviewer", "user"):
        return "NEEDS REVIEW", record
    if need == "user" and by != "user":
        return "NEEDS USER", record
    return "MET", record


def record_evidence(item, entries, met, saw, by, artifact=None):
    record = {
        "terms": terms(item),
        "met": met,
        "saw": saw,
        "by": by,
        "when": datetime.datetime.now().astimezone().isoformat(timespec="minutes"),
        "fingerprint": fingerprint(entries, item.get("files")),
    }
    if artifact:
        record["artifact"] = artifact
    with locked():
        write_json(EVIDENCE, {**read_json(EVIDENCE, {}), item["id"]: record})


def cmd_bar(args):
    criteria = load_bar()
    if not criteria:
        raise Problem("No bar yet. Use the shape-product skill to write down what this product must achieve.")
    entries = product_entries()
    failures = []
    if args.run:
        for item in criteria:
            require_files(item, entries)
        limit = load_checks()[0]["timeout_seconds"]
        for item in criteria:
            if item.get("run"):
                ok, output = execute(item["run"], limit)
                last = (output.strip().splitlines() or ["no output"])[-1][:200]
                record_evidence(item, entries, ok, last, "command")
                if not ok:
                    failures.append((item["id"], format_tail(output)))
        # A command can write files. Judge the evidence against the source as it is now.
        entries = product_entries()
    evidence = read_evidence()
    unmet = 0
    for item in criteria:
        status, record = standing(item, evidence, entries)
        unmet += status != "MET"
        print(f"{status:<12} {item['id']}\n             {item['claim']}")
        if record:
            print(f"             saw ({record['by']}): {record['saw']}")
            if record.get("artifact"):
                print(f"             artifact: {record['artifact']}")
        if status == "NEEDS REVIEW":
            print(f"             next: a fresh reviewer records mp.py prove {item['id']} --by reviewer --saw \"...\"")
        elif status == "NEEDS USER":
            print(f"             next: the user confirms mp.py prove {item['id']} --by user --saw \"...\"")
        elif status != "MET":
            print("             next: " + (item.get("look") or f"mp.py bar --run   ({' '.join(item['run'])})"))
    for ident, tail in failures:
        print(f"\n--- {ident}\n{tail}")
    print(f"\n{len(criteria) - unmet} of {len(criteria)} met on the current source.")
    return int(bool(unmet))


def resolve_artifact(raw_path):
    candidate = Path(raw_path)
    if not candidate.is_absolute():
        candidate = ROOT / candidate
    if not candidate.exists():
        raise Problem(f"Artifact not found: {raw_path}")
    resolved = candidate.resolve()
    try:
        return resolved.relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        return str(resolved)


def cmd_prove(args):
    item = next((c for c in load_bar() if c["id"] == args.id), None)
    if not item:
        raise Problem(f"No criterion named {args.id}. Run mp.py bar to list them.")
    if item.get("run"):
        raise Problem(f"{args.id} is proven by a command. Use mp.py bar --run.")
    if len(args.saw.split()) < 6:
        raise Problem("Say what you did and what happened, in at least six words.")
    artifact = resolve_artifact(args.artifact) if args.artifact else None
    entries = product_entries()
    require_files(item, entries)
    record_evidence(item, entries, not args.not_met, args.saw, args.by, artifact=artifact)
    status, _ = standing(item, read_evidence(), entries)
    print(f"{status}  {args.id}. This record goes stale when the source changes.")
    return 0


# --------------------------------------------------------------------- status


def product_status():
    path = ROOT / "PRODUCT.md"
    if not path.exists():
        return "missing (run shape-product for a new product or feature)"
    text = path.read_text(encoding="utf-8", errors="replace").strip()
    if not text:
        return "empty (run shape-product for a new product or feature)"
    # The starter template has placeholders with empty "**They want to:**" / "**The promise:**" lines.
    if "**They want to:**\n" in text and "**The promise:** one sentence that would make them try it" in text:
        return "starter template (run shape-product for a new product or feature)"
    return "filled"


def cmd_status(args):
    now = HOME / "now.md"
    if now.exists():
        note = now.read_text(encoding="utf-8", errors="replace").strip()
        if note:
            lines = note.splitlines()[:40]
            print("now.md:")
            print("\n".join("  " + line for line in lines))
        else:
            print("now.md: empty")
    else:
        print("now.md: none")

    print(f"\nPRODUCT.md: {product_status()}")

    config, checks = load_checks()
    default_count = sum(1 for c in checks if not c.get("full_only"))
    full_only = len(checks) - default_count
    entries = product_entries()
    with locked():
        last = read_json(LAST_STOP, {})
    if not checks:
        check_state = "none configured"
    elif last.get("state") == stop_state(entries):
        failures = [name for name, ok in last.get("results", {}).items() if not ok]
        if failures:
            check_state = "failed on current source (" + ", ".join(failures) + ")"
        elif not last.get("passed") and last.get("results"):
            check_state = "partial on current source"
        else:
            check_state = "passed on current source" if last.get("passed") else "failed on current source"
    elif last.get("state"):
        check_state = "source changed since last check"
    else:
        check_state = "not run yet"
    extra = f" ({full_only} full_only)" if full_only else ""
    print(f"Checks: {default_count} default{extra} - {check_state}")

    criteria = load_bar()
    if not criteria:
        print("Bar: empty (run shape-product to write criteria)")
    else:
        evidence = read_evidence()
        statuses = [(c["id"], standing(c, evidence, entries)[0]) for c in criteria]
        met = sum(1 for _, s in statuses if s == "MET")
        print(f"Bar: {met} of {len(criteria)} met")
        for ident, status in statuses:
            if status != "MET":
                print(f"  {status:<12} {ident}")
    return 0


# ---------------------------------------------------------------------- hooks


def hook_start():
    """Print what a new or compacted session needs. Clients add this text to the context."""
    parts = []
    now = HOME / "now.md"
    note = now.read_text(encoding="utf-8", errors="replace").strip() if now.exists() else ""
    if note:
        parts.append("Where the work stands (.masterpiece/now.md):\n" + note[:4000])
    criteria = load_bar()
    if criteria:
        evidence, entries = read_evidence(), product_entries()
        rows = [f"  {standing(c, evidence, entries)[0]}  {c['id']}: {c['claim']}" for c in criteria]
        parts.append("Quality bar for this product:\n" + "\n".join(rows))
    if parts:
        print("\n\n".join(parts))
    return 0


def hook_stop():
    """Check each new state of the source once. Return failures to the agent, at most three times in a row."""
    raw = sys.stdin.buffer.read() if not sys.stdin.isatty() else b""
    try:
        event = json.loads(raw or b"{}")
    except ValueError:
        event = {}
    config, all_checks = load_checks()
    checks = [c for c in all_checks if not c.get("full_only")]
    if not checks or not config.get("stop_hook", True):
        return 0
    with locked():
        last = read_json(LAST_STOP, {})
    # stop_hook_active means that a hook already sent the agent back in this turn.
    blocks = last.get("blocks", 0) if event.get("stop_hook_active") else 0
    if blocks >= MAX_BLOCKS:
        return 0
    current = stop_state()
    if last.get("state") == current and last.get("stop_checked", True):
        return 0
    failed = run_checks(checks, config["timeout_seconds"], HOOK_BUDGET, out=lambda _: None)
    # Record the state from before the checks. If the source changed while they ran, the next stop checks it again.
    record_checks(current, all_checks, checks, failed, hook_blocks=blocks + 1 if failed else 0)
    if failed:
        detail = "\n\n".join(f"--- {name}\n{tail}" for name, tail in failed)
        reason = (
            "The project's checks fail on the current source. Repair the cause, or tell the user "
            "plainly that these checks fail and why.\n\n" + detail
        )
        print(json.dumps({"decision": "block", "reason": reason[:9000]}))
    return 0


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["look"]:
        import look

        return look.main(argv[1:])
    if argv[:1] == ["compare"]:
        import compare

        return compare.main(argv[1:])
    if argv[:1] == ["guard"]:
        import guard

        return guard.main(argv[1:])
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True, metavar="{status,check,bar,prove,look,compare,guard}")
    p = sub.add_parser("status", help="show now.md, PRODUCT.md state, check state, and bar summary")
    p.set_defaults(go=cmd_status)
    p = sub.add_parser("check", help="run the project's checks")
    p.add_argument("names", nargs="*")
    p.add_argument("--full", action="store_true", help="include the checks marked full_only")
    p.set_defaults(go=cmd_check)
    p = sub.add_parser("bar", help="show the quality bar. Exits 1 until every criterion is met")
    p.add_argument("--run", action="store_true", help="run the criteria that a command proves")
    p.set_defaults(go=cmd_bar)
    p = sub.add_parser("prove", help="record an observation for one criterion")
    p.add_argument("id")
    p.add_argument("--saw", required=True, help="what you did and what happened")
    p.add_argument("--by", choices=VERIFY_LEVELS, default="builder", help="who observed it")
    p.add_argument("--artifact", help="path to screenshot, log, or report supporting this observation")
    p.add_argument("--not-met", action="store_true", help="record that the criterion failed")
    p.set_defaults(go=cmd_prove)
    sub.add_parser("look", help="capture a page and measure common faults")
    sub.add_parser("compare", help="stitch two PNGs or look captures side by side")
    sub.add_parser("guard", help="check diff for shortcuts, secrets, and weakened gates")
    p = sub.add_parser("hook")
    p.add_argument("event", choices=["start", "stop"])
    p.set_defaults(go=lambda a: hook_start() if a.event == "start" else hook_stop())
    args = parser.parse_args(argv)
    try:
        return args.go(args)
    except Problem as exc:
        print(exc, file=sys.stderr)
        # Exit 2 from a stop hook would block the agent. A broken setup must not do that.
        return 1 if args.action == "hook" else 2


if __name__ == "__main__":
    sys.exit(main())
