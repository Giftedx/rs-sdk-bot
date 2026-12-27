# Colour

## Build a palette

1. **Start with tinted neutrals.** Neutrals cover ~90% of the screen. Tint them slightly toward one subject hue—pure grey looks lifeless beside colour. Build ~9 lightness steps in `oklch()`, where equal steps look perceptually equal.
2. **One accent, one job.** Give the accent a clear meaning such as "interactive" or "the current signal". If it decorates headings too, it stops guiding the eye.
3. **Status colours carry status only.** Pair every status colour with a word, icon, or distinct shape. Roughly 1 in 12 men cannot reliably distinguish red from green.
4. **Draw colour from the subject.** Ink, material, paper, instrument dial, sea chart—not the last SaaS site you saw.
5. **Name tokens by role, not shade:** `--surface`, `--surface-raised`, `--ink`, `--ink-muted`, `--line`, `--accent`, `--on-accent`, `--danger`. Components consume roles only.

```css
:root {
  color-scheme: light dark;
  --surface: light-dark(oklch(98.5% 0.004 250), oklch(17% 0.012 250));
  --surface-raised: light-dark(oklch(100% 0 0), oklch(22% 0.014 250));
  --line: light-dark(oklch(88% 0.01 250), oklch(30% 0.014 250));
  --ink: light-dark(oklch(22% 0.02 250), oklch(93% 0.008 250));
}
```

## Elevation without mud

Prefer hairline borders (`1px solid var(--line)`) and subtle lightness steps (`--surface-raised`) over heavy blurred drop shadows. Reserve shadows for elements that genuinely float above the page (menus, popovers, dialogs).

## Contrast

- **Text:** at least `4.5:1`. **Large text** (24px+, or 18.66px+ bold), control outlines, icons, and chart marks: at least `3:1`.
- **Muted text, placeholders, and focus rings** need contrast too (`4.5:1` for muted text and placeholders; `3:1` for focus outlines in **both** light and dark themes). This is the most common failure caught by `mp.py look`.
- **Text on photos or gradients** needs a solid backing or strong scrim. Verify against the brightest spot—`mp.py look` marks these as unmeasured so you must judge them in the image.

## Dark theme

Design dark mode explicitly instead of inverting light mode:

- Use a very dark tinted surface, not pure `#000`, unless made for a dark room or OLED instrument.
- Raise surfaces with lighter steps; drop shadows barely read on dark.
- Lower accent chroma and raise lightness slightly so saturated hues do not vibrate.
- Light text on dark looks optically heavier—drop weight a notch or add slight line height.
- Slightly dim large bright photographs and check logos/SVG marks on dark surfaces.

For charts, thresholds, and color encoding in data graphics, read [data-and-graphics.md](data-and-graphics.md).
