---
name: review-work
description: "Run independent reviews from fresh agents playing first-time user, skeptical engineer, and craft critic without the author's explanations. Use before calling a feature or product finished, after major changes, or to settle reviewer-gated bar criteria. Do NOT use for quick single-line typo edits."
metadata:
  keywords: "code review, critique, independent review, fresh eyes, qa, usability test, craft critic, skeptical engineer, audit"
---

# Review the work

Because you built it, you know what it *meant* to do—so you cannot see where it confuses, breaks, or feels ordinary. Reviewers must start with a fresh context (a new subagent or new session).

## 1. Pick the reviewers

| Brief | Question | Use for |
|---|---|---|
| [first-time-user.md](first-time-user.md) | Can someone finish the goal without help? | Anything a person uses |
| [skeptical-engineer.md](skeptical-engineer.md) | What breaks, leaks, corrupts, or lies? | Any substantial code change |
| [craft-critic.md](craft-critic.md) | Is this exceptional, or only competent? | Parts the product will be known for |

Small changes need the skeptical engineer only. Release candidates need all three—launch them in parallel.

## 2. Brief them without hints

Give each reviewer **only**:

1. The path to their brief, with instructions to read and follow it.
2. How to run or open the product (exact command, folder, or revision).
3. The user's goal in one sentence from `PRODUCT.md`.
4. A scratch directory outside the source for their notes/test files.

Omit what you changed, what worried you, your design rationale, and known bugs—every hint destroys an independent discovery. Tell them not to edit project source files.

**If no fresh agent is available:** state plainly that no independent review ran. Leave `"verify": "reviewer"` criteria as `NEEDS REVIEW`—do not fake a reviewer pass with `--by reviewer`.

## 3. Vet and act on findings

Pin the ref (`git rev-parse HEAD`) and reproduce every finding before changing code.

- Check for an asserting test or comment before "fixing" behavior—it may be deliberate.
- **Re-derive every number** (percentages, ratios, sizes, counts) from raw inputs; summaries drift.
- **Judge defect and fix separately:** a bad suggested fix does not make a real defect false.
- **Test overlapping rules and masks:** where rules overlap, combine them in one test. Check whether a default, fallback, or earlier branch hides bad input.
- Run `mp.py guard` to catch suppressions, skipped tests, dropped assertions, secrets, or weakened `checks.json`/`bar.json`.
- **Reproduces and hurts users:** fix the root cause and add a regression test when automatable.
- **Reproduces and is minor/intentional:** record why you left it in one line.
- **Does not reproduce:** drop it and note what you ran.
- **Taste call:** `PRODUCT.md` decides. Keep one coherent point of view instead of blending every suggestion.
- Report one line per finding ID with its final status and concrete evidence.

Treat a reviewer's *experience* ("I missed the save button") as fact, and their *suggested fix* ("make it red") as one idea.

**No rubber stamps:** ignore praise that cites no concrete screenshot, command, or input. Re-run with a *new* reviewer after major fixes.

**Doubt-theater stop:** if two review sweeps in a row produce zero valid actionable findings, stop looping.

## 4. Record in the bar

Record what the reviewer actually saw, citing the screenshot, log, or report artifact:

```sh
mp.py prove calm-at-3am --by reviewer --artifact .masterpiece/state/look/alert-390-dark-fold.png --saw "Named failing db-primary first on 390px dark fold capture with zero scroll."
```

Use `--not-met` when it failed. An honest gap beats a green-washed bar.

## Done when

Every finding has a recorded outcome, no critical/major fault remains open, and reviewer observations are logged in `mp.py bar` (or unreviewed items are reported honestly).
