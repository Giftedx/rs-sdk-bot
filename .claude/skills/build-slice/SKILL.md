---
name: build-slice
description: "Build a feature as a thin, end-to-end, tested slice ordered by risk with non-theater tests and project checks wired up. Use when writing or extending product code or implementing a feature. Do NOT use for bug diagnosis (use debug-failure), deep structural refactors (use architect-system), or pure visual polish (use polish-until-great)."
metadata:
  keywords: "implement, feature, vertical slice, testing, tdd, error handling, checks.json, build, prototype, end-to-end"
---

# Build a slice

A slice runs from the person's action through real data and real storage back to a clear result—including one real failure message. Ten polished layers with no working path through them are worth less than one narrow path that works.

For data modeling, shared contracts, concurrency, migrations, or brownfield refactors, read `architect-system` first.

## 1. Order by risk

Build the part that could sink the idea first: the unfamiliar API, tricky math, parsing edge, or interaction that might feel wrong. Run it against the ugliest real input you have.

## 2. Read one real path first

Trace one existing feature end to end in this repo and match its conventions, names, helpers, and test style. Check current library documentation before using an API—memory can be a version behind.

For an unfamiliar CLI, runtime, or library, probe it on a scratch fixture before building on it using five exact rungs: `DOCUMENTED` (text only) → `FOUND` (exists on disk) → `EXECUTED` (`--version` exits 0) → `PROBE_PASS` (exact operation + one failing input verified on a fixture) → `FAILED`/`BLOCKED`. Do not treat `EXECUTED` as `PROBE_PASS`.

## 3. Treat failure explicitly

For each operation that can fail, pick one response: **retry** (only if idempotent, with timeout + backoff + cap), **repair**, **ask**, or **stop**.

- Let unexpected errors surface where they can be reported. A `catch` that returns `[]` lies and tells the user they have no data.
- A silent fallback is a second bug. If the product degrades, display the degraded state.
- Set explicit timeouts on network and subprocess calls.
- Delete code made obsolete by your change in the same change.

## 4. Write tests that actually catch bugs

- Test behavior through the public interface callers use—not private implementation details.
- **Red before green:** watch every new test fail once for the expected reason before making it pass. For a regression test written after a fix, revert the fix briefly to prove the test goes red.
- **Independent oracle:** derive expected answers outside the code under test (hand calculation, reference fixture, or round-trip property like `decode(encode(x)) == x`). Never copy output from the implementation into the assertion.
- **Boundary matrix:** empty, one, many, limit and limit+1, duplicates, wrong order, Unicode, leap day, malformed input, and concurrent/repeated calls.
- Prefer real local parts (temp directory, local HTTP server, in-memory DB). Mock only external paid/slow services you do not own.
- Include one end-to-end test that drives the slice the way a user does.

Wire the project's non-watch test, lint, type, and build commands into `.masterpiece/checks.json` on the first slice:

```json
{
  "timeout_seconds": 240,
  "stop_hook": true,
  "checks": [
    {"name": "types", "run": ["npm", "run", "typecheck"]},
    {"name": "test", "run": ["npm", "run", "test"]},
    {"name": "e2e", "run": ["npm", "run", "e2e"], "full_only": true}
  ]
}
```

## 5. Use it yourself

Run the real product and finish the task by hand on awkward data. Reload, go back, trigger a failure, do it twice. Try to break the finished change with one case your original tests missed. Then read `git diff` as a stranger and remove anything that does not earn its place.

## Done when

A user can complete the task and recover from its likeliest failure, `mp.py check` and `mp.py guard` pass, every new test was observed failing before passing, and no control is stubbed, hard-coded, or silently failing. Move to `polish-until-great` next.
