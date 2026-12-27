---
name: explore-directions
description: "Generate and compare structurally different directions side by side before committing. Use for a product concept, visual direction, core interaction, name, or architecture when the first idea feels obvious or ordinary. Do NOT use for bug fixes, routine settings screens, or work governed by a fixed design system."
metadata:
  keywords: "brainstorm, alternatives, diverge, visual direction, prototype, compare designs, anti-slop, creative exploration, distinct layout, concept"
---

# Explore directions

Your first idea is the most probable one—every other team and model with the same brief gets it too. That is fine for a settings form. It is fatal for the part users remember.

## 1. Name the default, then set it aside

Write down the obvious answer specifically: layout, colors, flow, words. That is your baseline. A new direction must beat it on the real user task to win.

## 2. Push from different angles

Draft 3 to 5 genuinely distinct directions—one from each angle (variations on one layout are still one idea):

- **Remove the main thing.** No dashboard, no form, no login, no list. What remains?
- **Flip who does the work.** User configures it → product infers it; or product guesses → user steers directly.
- **Change the unit.** Files become moments. A table becomes a timeline. A report becomes one verdict with an inline explanation.
- **Borrow a mechanism from another craft.** Cockpit checklist, tide table, sound desk, transit map, lab notebook—borrow *how it works*, not costume decoration.
- **Design for the extreme user.** One hand in bright sun, ten thousand rows, the hundredth use in a day.

Describe each in two lines: what the person does, why it helps *the person in `PRODUCT.md`*, and what a cautious team would fear about it.

## 3. Build two and compare visually

Prose hides awkwardness. Pick the strongest familiar direction and the strongest unfamiliar one. Build both small on the **same real data and task** (a single HTML page, script, or grey-box scene).

For interfaces, capture both with `mp.py look` and compare side by side:

```sh
mp.py look --serve ./dir-a index.html --name dir-a --widths 390 1440 --viewport
mp.py look --serve ./dir-b index.html --name dir-b --widths 390 1440 --viewport
mp.py compare dir-a dir-b
```

Open the composite PNGs from `.masterpiece/state/compare/`. Judge:

- Which gets the person to the answer faster with less thought?
- Which has a stronger visual position that only fits this product?
- What does each make worse?

Show both to the user when the choice is theirs, with your recommendation and main tradeoff.

## 4. Commit cleanly

Take one winner all the way. Borrow at most one detail from the loser if it fits cleanly without compromising clarity. Blended designs carry the weaknesses of both. Record the choice, what it beat, and what would reopen it in `PRODUCT.md`.

## Done when

You compared two working versions on the same real task (side by side via `mp.py compare` for UI work) and can name in one sentence what the winner does that the default does not.
