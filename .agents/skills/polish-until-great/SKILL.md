---
name: polish-until-great
description: "Raise working software from competent to exceptional through three focused passes: structural comparison, subtraction and seams, and optical craft proof. Use after a slice first works, when output feels flat or generic, and before independent review. Do NOT use before the main flow works end to end."
metadata:
  keywords: "polish, refine, iterate, improve quality, craft, visual polish, simplify, remove bloat, seams, compare versions, before and after"
---

# Polish until it is great

The first working version sits near the average of everything similar. Stop-when-it-works produces forgettable software. Do **three distinct passes**—each pass attacks a different layer, and you only stop early if two consecutive passes find nothing the user in `PRODUCT.md` would notice.

> *"It compiles and looks fine to me"* is not polish. You must compare real outputs side by side and remove something that does not earn its place.

## Pass 1: Structure & signature moment

1. **Capture baseline:** run `mp.py look` (use `--serve` and `--steps` for interactive apps) and save it as `--name v1`. Open **every** image, including `-fold.png`. For a CLI, run real commands and read raw stdout/stderr. For a game, play or inspect recorded frames.
2. **Note observations before judging:** where your eye landed first, where you hesitated, what you had to read twice.
3. **Pick the single weakest structural thing** in strict order:
   1. Solves the wrong problem or the moment in `PRODUCT.md` misses.
   2. Wrong hierarchy, grouping, or too many steps.
   3. Missing state, recovery path, or clear explanation.
   4. Extra clutter or unrequested feature.
4. **Build a genuine alternative** (`v2`) of that part—not a 2px nudge. Capture `--name v2` and run:
   ```sh
   mp.py compare v1 v2
   ```
5. Open the composite PNG. Keep the better version. If you cannot tell which is better, keep the simpler one.

## Pass 2: Subtraction & real seams

Add zero new features in this pass.

- **Subtract:** remove one element, option, border, sentence, step, or dependency at a time. Put it back only if you can name what was lost for the user. Finish smaller than you started.
- **Inspect seams:** cold launch, first 300 ms, empty/error/long-text states, phone width (`390x844`), dark theme, keyboard tab flow, odd window widths, reload, Back button, second use, page title, favicon, 404, print view, and text selection color.

## Pass 3: Optical craft & proof

- Fix alignment, optical nudges (1–2px on icons/caps), spacing ratios, type tracking/leading, number alignment (`tabular-nums`), and micro-copy.
- Re-run `mp.py look --strict --a11y` (light and dark, phone/tablet/desktop) and fix every unjustified fault.
- Run `mp.py bar --run` so automated criteria prove out on the final source.

## When polish stalls

If three passes only nudge pixels and the product still feels generic, the **direction** is weak—not the polish. Return to `explore-directions` and replace the weak concept.

## Done when

You can name (1) the three highest-impact improvements from these passes, (2) at least one thing you deleted, (3) `mp.py compare` showed a real gain (or justified keeping the simpler build), and (4) `mp.py look --strict` and `mp.py bar --run` are green. Hand off to `review-work` next—mark `look` criteria honestly as `builder` until fresh reviewers judge them.
