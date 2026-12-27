---
name: debug-failure
description: "Reproduce, isolate, and fix the root cause of a bug, failing test, crash, or flaky behavior. Use when something does not work, before proposing or editing a fix. Do NOT use for new feature design (use build-slice) or pure performance tuning (use tune-performance)."
metadata:
  keywords: "bug, crash, error, failing test, flaky, regression, root cause, bisect, troubleshoot, debug, broken"
---

# Debug a failure

A fix without a verified cause is a guess, and guesses pile up. Reproduce first, isolate the earliest wrong value, then change one thing.

## 1. Reproduce on demand

Read the entire error output starting with the **first** error—later lines are often fallout.

Build the tightest possible loop: one command that demonstrates the bug in seconds. Shrink the input until every remaining piece is required. For a flaky bug, run it 50 times and record the failure rate ("passed once" means nothing at 10%).

If code behavior contradicts symptoms, check environment state first: active Python/Node version, `.venv`/`node_modules`, stale build cache, running background processes, or dirty env vars. Confirm any unfamiliar CLI/flag actually works on a scratch fixture (`PROBE_PASS`)—some tools exit 0 while ignoring unknown flags.

If you still cannot reproduce it, log at the boundary separating working and failing cases and state plainly that it is not reproduced yet.

## 2. Walk back to the first wrong value

The crash site is where a bug *surfaced*, not where it started.

- **Worked before?** Run `git bisect` to locate the exact commit with zero guessing.
- **Have a passing comparison case?** List every difference between passing and failing cases; the cause is on that list.
- **Pipeline of steps?** Print values at borders and binary-search to the first bad state.

## 3. Separate two hypotheses

Write two plausible explanations and one observation that distinguishes them. Run that observation. A single hypothesis makes confirmation bias easy.

Before editing, state: **"X happens because Y, verified by Z."** If you cannot fill in Z, keep investigating.

## 4. Fix the cause and prove the test

- Write a regression test reproducing the fault. Watch it fail for the exact reason.
- Fix the **earliest** wrong thing. A null check at the crash site hides the producer of the null.
- Revert your fix briefly (or verify before applying) to prove the regression test fails without it and passes with it.
- Run the focused test, the full suite, and the user's original steps in the real product.
- Search for sibling instances of the same mistake—bugs travel in families.
- Remove every dead experiment and temporary log.

After three failed fix attempts, stop. Your mental model is wrong. Re-read the boundaries from scratch or hand the raw evidence (without your theory) to a fresh agent.

## Done when

You can explain the verified cause, a regression test fails without the fix and passes with it, sibling spots are checked, and the original steps work.
