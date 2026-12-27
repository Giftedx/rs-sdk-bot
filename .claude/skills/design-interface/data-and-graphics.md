# Data and graphics

When a screen communicates numbers, time, space, thresholds, or state over time, a domain-native visual instrument almost always beats prose or a grid of stat cards.

## Choose the right instrument

- **Change over time or approaching a limit:** line/area curve with an explicit threshold band and a "now" marker.
- **Sequence or schedule:** horizontal timeline where position encodes duration and gaps are visible.
- **Comparison across categories:** horizontal bar chart (zero baseline, sorted by value, readable labels).
- **Many exact values people look up or sort:** a dense table with aligned tabular numerals—do not turn lookup data into a chart.
- **Single decision with context:** large verdict numeral paired with a compact inline curve or sparkline that explains *why*.

## Honest encoding

- **Label directly.** Put the series name, unit, and key value right on the line or bar. Legends force the eye to bounce back and forth.
- **One signal, muted context.** Color the series or point that drives the decision with `--accent` (or status color + label). Keep baselines, gridlines, and secondary series in quiet neutral ink.
- **Honest baselines and units.** Start bar axes at zero. State the unit near the axis or title. Never stretch or truncate an axis without marking the break clearly.
- **Show missing data explicitly.** Leave a gap or dashed segment when readings are missing. Never smoothly interpolate across an outage and pretend the value was measured.
- **State the finding in the heading.** "Refunds doubled in March" beats "Refunds over time".

## Custom SVG craft

- Always set an explicit `viewBox` and preserve aspect ratio (`width: 100%; height: auto`).
- Use `currentColor` and CSS variables (`var(--ink)`, `var(--line)`, `var(--accent)`) so the graphic adapts cleanly to both light and dark themes.
- Keep stroke weights consistent across sibling icons and diagrams; nudge optical alignment by 1–2px inside circles and buttons.
- Crisp hairlines: align horizontal/vertical rules to pixel boundaries and use `vector-effect="non-scaling-stroke"` when scaling charts responsively.
- **Accessible by default:** include `<title>` (or `aria-label` on `role="img"`) describing the takeaway, and pair critical data graphics with a concise text or table summary for screen readers.
- **Interactive readouts work everywhere:** tapping, clicking, and arrow-key focus must reveal the same detail as hover. Never hide essential values behind hover alone.

## Check it in place

Open both light and dark `mp.py look` captures at `390px` and `1440px`. Confirm labels never overlap or clip, thresholds stay readable without color alone (add a label or dashed line style), and small text inside SVGs stays legible.
