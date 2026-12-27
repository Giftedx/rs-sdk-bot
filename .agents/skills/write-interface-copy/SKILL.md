---
name: write-interface-copy
description: "Write clear, specific product copy covering headlines, buttons, labels, errors, empty states, onboarding, help, and README openings. Use when authoring or editing any text read by a user. Do NOT use for internal architecture notes or pure source comments."
metadata:
  keywords: "copywriting, ux writing, microcopy, error messages, empty states, button labels, headlines, onboarding, help text, tone, localization"
---

# Write the words

The words *are* the interface. Users read them mid-task, impatiently, and usually once.

## Say the specific thing

Paste your sentence into a competitor's product. If it still fits unchanged, it says nothing—add the fact only this product knows.

| Generic | Specific |
|---|---|
| Streamline your workflow with powerful insights | See which of these 214 deploys broke checkout |
| Something went wrong. Please try again. | Upload stopped at 61%. Your file is saved. **Resume** |
| No data available | No overdue invoices. Next due: Hartmann, Friday. |
| Are you sure? OK / Cancel | Delete "Q3 plan" and 14 comments? **Delete plan** / **Keep it** |
| Submit | Send to 3 reviewers |
| Get started | Drop in a log file |

## Core rules

- **Lead with the user's goal**, not your announcement. "Export as CSV" beats "You can now export to CSV".
- **Buttons name the action:** verb + object. Match the confirmation word ("Publish" → "Published").
- **One name per concept** across UI, CLI, API, docs, and emails—use the user's word.
- **Facts beat adjectives:** replace marketing adjectives with exact numbers, names, dates, or consequences. If you lack the fact, cut the line instead of inventing it.
- **Stop when the information stops.** Delete subtitles that repeat the title and closing lines that summarize the previous sentence.
- **Sentence case**, one idea per sentence, natural contractions when the voice is relaxed.
- **One coherent voice:** calm colleague, careful clerk, or dry expert. Never joke inside an error message.

Replace throat-clearing patterns wholesale instead of swapping synonyms: decorative triads ("fast, simple, reliable"), "not just X, but Y", self-answered rhetorical questions, dramatic em dashes, and empty words (`seamless`, `effortless`, `unlock`, `elevate`, `empower`).

## Errors

State three facts in order: what happened, what it means for the user's work, and what to do next. Skip apologies, blame, and internal jargon (put a short support code last only if needed).

"Card declined by your bank. You were not charged. Try another card or call the number on the back."

## Dates, numbers, and localization

- Relative time for recent events ("4 min ago") with exact timestamp on focus/hover; absolute dates with named months for planning.
- Handle 0, 1, and many properly ("1 files" breaks trust). Format numbers, dates, and currencies with `Intl` or the platform's locale helpers.
- Expect names of any length, script, or single word—and German/French UI strings roughly 30% longer than English.

## Done when

Every visible string has been read together in one list, terminology is consistent, zero lines fit an unrelated product unchanged, and every line fits its real viewport without clipping.
