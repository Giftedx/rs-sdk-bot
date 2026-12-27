# States, mobile, access, and forms

## Nine states

The happy path is one of nine. Build and inspect every state that applies with `mp.py look --steps`.

| State | What it needs |
|---|---|
| Nothing yet | What belongs here and the single action that starts it. Sample data if it teaches faster. |
| Nothing found | What was searched and how to widen it (distinct from "nothing yet"). |
| Loading | Under 300 ms show nothing. Then keep layout stable with a shape-matched skeleton. |
| Slow | After ~5 s, explain what is happening and allow cancel or leave. |
| Partial | Show what arrived. Label what is missing. |
| Stale or offline | Show last known data with its age. Keep local edits and say so. |
| Error | What failed, whether work is safe, and the exact next action. Preserve input. |
| Overflow / too much | 10,000 rows, a 70-character name, a 9-digit total, a 40-char unbreakable token. |
| Not allowed | Explain who grants access. Do not render controls that always fail. |

Optimistic updates work well for likely reversible actions (rollback cleanly with a message on refusal). Do not use them for payments or irreversible deletes.

## Mobile-native feel

- Wrap hover styles in `@media (hover: hover)` so touch taps never get stuck on hover.
- Set `touch-action: manipulation` (removes tap delay) and `-webkit-tap-highlight-color: transparent` (replace with crisp `:active` feedback).
- Use `100dvh` instead of `100vh`, respect `env(safe-area-inset-*)` on sticky bars, and set `overscroll-behavior: contain` on scrollable sheets/drawers.
- Minimum target size is `24px` (WCAG 2.2 AA). Give primary mobile controls `44x44px` tap area (invisible padding counts).
- Keep `<input>` and `<textarea>` at `16px` or larger on phones so iOS does not zoom on focus.

## Accessibility (WCAG 2.2 AA)

- Prefer native elements (`<button>`, `<a href>`, `<dialog>`, `<input>`, `<select>`). They supply keyboard, role, focus, and semantics for free.
- Keep `:focus-visible` outlines crisp (`outline: 2px solid var(--accent); outline-offset: 2px`) in both light and dark themes and compatible with `forced-colors: active`.
- **Dialogs:** trap focus inside while open, close on `Escape`, and restore focus to the trigger on close.
- **Dynamic changes:** announce async status/errors with `aria-live="polite"` (or `role="alert"` for urgent failures). Verify every `aria-labelledby`/`aria-describedby` target ID exists.
- **Keyboards:** use roving `tabindex` inside toolbars, tabs, and dense lists (one tab stop per widget, arrows move inside).
- Inspect the real browser tree with `mp.py look --a11y`.

## Interaction and forms

- Show visible feedback within `100 ms` of every action.
- Prefer **undo** over "Are you sure?". Reserve confirmation dialogs for irreversible actions and label the button with the action (`Delete 14 files`).
- Put shareable view state (filters, tabs, selected item) in the URL so Back and reload work naturally. Preserve scroll position and drafts.
- Visible `<label>` above every field (placeholders vanish when needed). Set `type`, `inputmode`, `autocomplete`, and `name`.
- Accept messy human input (spaces in codes, pasted URLs, flexible dates) and normalize it in code.
- Validate on blur; once invalid, revalidate on every key so repair shows immediately. Tie errors to fields via `aria-describedby` and move focus to the first error on failed submit.
- Keep submit buttons enabled (disabled buttons hide why). While submitting, preserve button width, show progress, and ignore duplicate clicks.
