---
name: shape-product
description: "Turn a request into a sharp product brief and a testable quality bar in PRODUCT.md and .masterpiece/bar.json. Use for a new product, large feature, vague brief, or empty PRODUCT.md before writing code. Do NOT use for small fixes, refactors with unchanged goals (use architect-system), or bugs (use debug-failure)."
metadata:
  keywords: "product brief, discovery, requirements, scope, acceptance criteria, quality bar, PRODUCT.md, bar.json, mvp, user research, planning"
---

# Shape the product

A request often names a solution. Find the real situation behind it before writing code. "A dashboard for our servers" may mean "I get paged at 3am and cannot tell which alert caused the outage."

## 0. Right-size the effort

- **Small tool or single screen:** five crisp lines in `PRODUCT.md` and 3 to 5 criteria in `.masterpiece/bar.json`.
- **Full product or major feature:** one full page in `PRODUCT.md` and 5 to 9 criteria.
- **Brownfield feature:** read and extend the existing `PRODUCT.md`; do not rewrite settled product decisions.

## 1. Find the person, environment, and stakes

Check existing files, data, and tools first. Then establish:

- **Who & situation:** one real person, holding what, doing what?
- **Current workaround:** the spreadsheet, script, or habit you are competing against.
- **Environment & stakes:** sun glare, phone on one thumb, 3am terminal, offline—and what a wrong answer costs. If a mistake is dangerous, put the safe value in large type with its margin stated right beside it.

Ask the user at most three questions at once, only where the answer changes what you build, offering your best guess for each. If the user is away, commit to your guess and mark it as an assumption in `PRODUCT.md`.

Collect real awkward material now: the 70-character name, empty field, duplicate entry, missing timestamp, or malformed row.

## 2. Study references

Inspect two or three strong products or physical instruments that solve the nearest job. For each, write one concrete mechanism you can actually build ("typing starts search immediately without focusing a box"), never vague adjectives. Spot the shared habit all competitors repeat—often the best improvement hides there.

## 3. Commit—and refuse scope creep

Use `explore-directions` if the first idea feels obvious. Commit in `PRODUCT.md` to:

- **One promise** a stranger can repeat without "and".
- **One moment** (the few seconds that must feel remarkable).
- **Three refusals**—tempting features you will NOT build, and what leaving them out buys.

**Do not invent unrequested controls or modes.** Extra pickers, optional safety toggles, and speculative settings clutter the primary decision and introduce risky edge states.

## 4. Write the bar

Write testable criteria in `.masterpiece/bar.json` before you are tired and eager to finish:

```json
{
  "criteria": [
    {
      "id": "first-answer",
      "claim": "A new user drops a file and sees the exact verdict in under 2 seconds for 50 MB",
      "run": ["npx", "playwright", "test", "first-answer"]
    },
    {
      "id": "calm-at-3am",
      "claim": "The failing service is the first thing noticed at 390px dark without scrolling",
      "look": "Capture the alert view at 390px dark (-fold.png). Ask a fresh reviewer what they saw first.",
      "verify": "reviewer",
      "files": ["src/alerts/**", "src/theme.css"]
    }
  ]
}
```

- Prefer `run` commands that exit `0` only when the claim holds.
- Use `look` for visual, usability, and craft claims. Add `"verify": "reviewer"` (or `"verify": "user"`) so self-checks cannot falsely mark it `MET`.
- Use `"files"` to scope which changes make evidence `STALE`.
- **Anti-mediocrity test:** describe a mediocre product that would pass each criterion. If that is easy, sharpen the criterion until it fails.

## Done when

`PRODUCT.md` matches the project's scale, says nothing another product could copy unchanged, and `mp.py bar` lists criteria a mediocre build would fail. Show the user the promise, moment, and refusals (or record assumptions if away), then move to `build-slice`.
