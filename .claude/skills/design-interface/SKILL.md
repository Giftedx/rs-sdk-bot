---
name: design-interface
description: "Design and build a distinctive, usable interface covering layout, type, colour, spacing, motion, states, forms, and data graphics. Use for any page, screen, component, chart, or visual asset, new or existing. Do NOT use for headless APIs, CLIs, or pure backend code."
metadata:
  keywords: "ui, ux, web design, css, layout, typography, dark mode, responsive, accessibility, chart, svg, form, component, dashboard, landing page, mobile"
---

# Design the interface

Read only the reference file for what you touch:
- [type-and-layout.md](type-and-layout.md) — type scale, spacing rhythm, grids, responsive layout
- [color.md](color.md) — OKLCH neutrals, accent roles, contrast, dark theme
- [motion.md](motion.md) — timing, curves, interruption, reduced motion
- [states-and-forms.md](states-and-forms.md) — 9 states, mobile-native feel, WCAG 2.2 AA, forms
- [data-and-graphics.md](data-and-graphics.md) — curves, charts, timelines, custom SVG instruments

If the project already has a design system, use it and push its craft higher rather than inventing a parallel one.

## 1. Decide what the screen is for

Write one sentence: "On this screen, [person] decides or does [thing]." Rank what is on it: first, second, everything else. The eye must land on the first thing within a second, inside the initial viewport (`390x844` phone and `1440x900` desktop).

Design with real content—real names, awkward numbers, realistic gaps, and long titles. Placeholder text hides layout failures.

## 2. Commit to a concrete visual position

Find the look in the subject's world. A tide instrument, a flight deck, a print timetable, and an accounting ledger each carry distinct density, notation, and materials. Write five CSS-constraining commitments before writing styles:

1. **Archetype & density:** pick one—field instrument, dense workbench, editorial page, spatial canvas, or focused flow. Do not blend two into mush.
2. **Environment & fold budget:** physical conditions (sun glare, thumb, 3am, 40 rows at once) and exactly what sits above the fold at `390x844` and `1440x900`.
3. **Type pairing & scale ratio:** exact faces, why they fit the subject, display-to-body ratio (e.g. `4:1+` for a single verdict or instrument; `1.6:1` tight for a dense workbench), and `tabular-nums` for changing figures.
4. **Surface, ink & single accent job:** light and dark base roles, hairline/elevation rule, and the one meaning assigned to the accent color.
5. **Domain visual instrument:** the direct visual element (curve with threshold, timeline, gauge, map, matrix, live diff) that replaces prose or generic stat cards.

**Default check:** ask what a generic AI template for this brief looks like (centered hero + cards, glowing gradients, cream-serif-terracotta, equal icon grids, or decorative pill badges). If your five commitments read like any of those without a subject-specific reason, run `explore-directions` and compare two distinct builds with `mp.py compare`.

## 3. Build in this order

1. **Structure in one colour.** Semantic HTML, real content, grey only. Fix order and grouping until it reads clearly with zero decoration.
2. **Type, tokens, and space.** Define CSS variables (`--surface`, `--ink`, `--line`, `--accent`, type/space scale, radii, durations) first and use only those.
3. **Colour and dark theme.** Assign every hue a job; design dark mode explicitly.
4. **States and mobile.** Cover empty, loading, partial, stale, error, overflow, and permission states plus touch targets and 16px mobile inputs.
5. **Motion**, only where it explains a change.

## 4. Look at it

```sh
mp.py look --serve ./dist index.html --name home --a11y
mp.py look --serve ./dist index.html --name flows --steps '[{"snap":"initial"},{"click":"#new"},{"snap":"dialog"}]'
```

Open every image, including `-fold.png` when the page is tall. Fix measured faults, then check with your own eyes:

- **Squint.** What jumps out when blurred? Is it the #1 decision?
- **Fold.** Does the main answer or action land completely in the first viewport on phone and desktop?
- **Cover test.** Hide each element. If nothing is lost, delete it.
- **Alignment & rhythm.** Count left edges (3 feels calm, 7 feels chaotic). Related items sit closer than unrelated ones.
- **Beside the reference.** Put it next to your `PRODUCT.md` reference; name one concrete gap and close it.

## Done when

`mp.py look` reports no unjustified fault, `-fold.png` and every interactive state have been opened and inspected, your five commitments are visibly present, and `polish-until-great` has run on the main screen.
