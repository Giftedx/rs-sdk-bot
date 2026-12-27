# Type and layout

## Type

- **Choose faces for the subject.** Two are enough: one with character for display moments, one comfortable at 16px. One strong variable family with multiple weights is often better. System fonts are honest for dense daily tools.
- **Match the scale ratio to the archetype.**
  - **Field instrument / verdict / editorial:** wide contrast (`4:1` or more between display and body—e.g. 16px body, 64–96px primary verdict) so the answer reads across a room or in sun glare.
  - **Dense workbench / data tool:** tight scale (`1.6:1` to `2:1`—e.g. 13, 15, 18, 24px) so more rows fit without shouting.
- **Use 4 to 6 sizes total.** Neighbouring sizes should differ by at least 20%, or the step reads like an accident.
- **Change one hierarchy lever at a time.** Size, or weight, or colour. Changing all three everywhere makes everything shout.
- **Set line height by size.** About 1.5 for body, 1.1 to 1.2 for headings, 0.95 to 1.05 for display sizes. Longer lines need slightly more leading.
- **Measure:** 45 to 75 characters (`max-width: 65ch`) on prose.
- **Tracking and OpenType:** tighten display type (`-0.02em` above 32px), loosen small uppercase (`0.05em`), use `font-variant-numeric: tabular-nums` wherever numbers align or update, and enable optical sizing where supported.
- **Align smartly:** numbers right, text left; units lighter or in the column header.
- **Finish the details:** curly quotes, real dashes, `text-wrap: balance` on headings, `text-wrap: pretty` on prose, `hyphens: auto` with a valid `lang` in narrow columns.
- **Zero-jump font loading:** self-host WOFF2, subset, `font-display: swap`, and size-adjusted fallback metrics. Check `loaded_fonts` in `mp.py look`.
- **Floor sizes:** body text at least 16px on phones; inputs at least 16px on phones (below 16px, iOS zooms on focus).

## Space

- **Use one spacing scale.** Example: `4, 8, 12, 16, 24, 32, 48, 72, 112`.
- **Proximity encodes grouping.** Space inside a group should be clearly smaller than space between groups (2x or more). Good spacing deletes most borders.
- **Vary density deliberately.** Pack data that people compare side by side; give the main verdict or focal moment generous breathing room.
- **Optical beats mathematical.** Icons beside text, play triangles, and uppercase labels inside buttons often need a 1–2px nudge.
- **Nested corners:** inner radius = outer radius − gap.

## Layout

- **Pick the layout from the content:** comparison → table, sequence → line, place → map, equal items → grid, single verdict → one focused composition.
- **Separate in order:** space → hairline → tint → box last. Reserve boxes for objects people can move, select, or open.
- **Break symmetry once, on purpose.** Unequal columns, a hanging label, or one full-bleed instrument gives structure without gimmickry.
- **Mobile is its own design.** Put the primary answer above the fold and the primary action within thumb reach. Collapse wide tables into key-fact rows with detail one tap away.
- **Use modern platform primitives:** `clamp()` for fluid scale, container queries (`@container`) for reusable components, `min-width: 0` on flex/grid children holding long text, `100dvh` with safe areas, and `scrollbar-gutter: stable`.
- **Decide overflow rules explicitly.** Wrap, clamp with an expand path, or scroll—test every container with a 70-character name and a 40-character unbreakable token.
- **Reserve space** for images, charts, and async data so CLS stays near `0`.
- **Dense workbenches:** 32–40px rows, sticky header, pinned first column, full-row hover highlight, and keyboard navigation.
