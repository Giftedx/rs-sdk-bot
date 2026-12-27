---
name: design-cli
description: "Design command-line tools that serve both humans in a terminal and scripts in a pipe. Use for commands, flags, help text, stdout/stderr formatting, colors, JSON mode, exit codes, and terminal UX. Do NOT use for web UIs or HTTP APIs."
metadata:
  keywords: "cli, command line, terminal, flags, help text, exit codes, json output, pipe, sigpipe, no_color, tty, ergonomics"
---

# Design a CLI

A CLI serves two users equally: a person exploring at a terminal, and a script in a pipe that must never be surprised.

## First contact

- Make the common task shortest with zero config (`tool FILE` beats `tool process --input FILE`).
- Running with no arguments executes the safe obvious action or prints short help—never hangs waiting silently on stdin.
- Open `--help` with 2–3 copy-pasteable real examples, then flags grouped by purpose with defaults shown.
- Suggest corrections on typos: `unknown command "biuld". Did you mean "build"?`

## Output and pipes

- Results go to `stdout`. Progress, warnings, and errors go to `stderr`.
- Align default human output for scanning; lead with the key value; omit noise.
- Offer `--json` with stable, documented fields—treat the JSON schema as a public contract.
- When `stdout` is not a TTY: disable color, spinners, prompts, and column truncation. Support `--color=auto|always|never` and respect `NO_COLOR`.
- Handle broken pipes (`SIGPIPE` / `BrokenPipeError`) cleanly without printing a traceback when piped to `head -1`.
- Print something within 100 ms; show a real progress count for work lasting over 1 s.
- End mutating commands with what changed and where (`Wrote 14 pages to ./site (1.2 MB)`), plus an obvious next command if helpful.

## Failure and exit codes

- Error format: what failed, where, and how to fix it (`config.toml:12: port must be 1-65535, got 99999`).
- Exit codes: `0` success, `1` runtime failure, `2` wrong usage. Document any extras. Partial results exit non-zero and state what is missing.
- Collect all validation errors in one run instead of failing one line at a time. Hide stack traces behind `--debug`.

## Trust and safety

- Support `--dry-run` on destructive actions. Prompt in a TTY; require `--yes` non-interactively.
- Write files atomically (temp file in same folder + rename) so `Ctrl-C` leaves either the old file or the complete new file.
- Make operations idempotent where possible; running in the wrong folder should be harmless.
- Precedence order: flag → env var → project config → user config → default (`--verbose` prints which won).
- Read secrets from env var, file, or stdin—never flags (shell history leaks them). Never phone home unasked.

## Test as both users

- Pipe into `head -1`, `jq`, and a file.
- Feed empty file, huge file, missing file, directory, spaces + emoji in path, UTF-8 BOM, and CRLF endings.
- Check 80-column terminals and light backgrounds.
- Keep `--help` under 200 ms via lazy imports.

## Done when

A fresh agent given only the binary and a goal succeeds using `--help` alone, and every pipe, color, error, and edge test passes.
