# Motion

Motion explains what changed, where an item came from, or that the product heard you. If it does none of those, delete it. In a tool people use all day, the best motion is often none.

## Gate by frequency

- **100+ times/day or keyboard-triggered:** no animation. Instant response feels sharpest.
- **Several times/day:** subtle, under 200 ms.
- **Rare (first success, major milestone):** spend memorable craft here.

## Timing and curves

| What | Duration | Curve |
|---|---|---|
| Press, hover, toggle | 80–150 ms | `ease-out` |
| Menu, popover, tooltip | 120–200 ms | `ease-out` |
| Dialog, sheet, panel | 200–300 ms | `cubic-bezier(0.2, 0, 0, 1)` |
| Exit | ~70% of entry | `ease-in` or `ease-out` |

- Entering elements decelerate into place. Built-in `ease` and `linear` look mechanical for spatial movement; reserve `linear` for continuous rotation or progress bars.
- Start near the final state (`scale(0.96)` + `opacity: 0`), never from zero.
- Origin menus and popovers from the trigger (`transform-origin`).
- Stagger related items by 20–40 ms. Total sequence over ~300 ms feels like waiting.

## Gestures and view changes

- Pointer-driven elements (sheets, sliders, drags) track the pointer 1:1 with zero lag, then hand off at the release velocity with a spring or damped decay.
- Use CSS View Transitions (or shared-element transitions) only when they clarify where an object moved between views, never to delay navigation.

## Rules

- **Update state immediately; animate the visual transition.** Never block input or delay results for an effect.
- **Keep animations interruptible.** Rapidly toggling a control 5 times must follow smoothly without restarting or queueing. Prefer CSS transitions over keyframes.
- **Animate only `transform` and `opacity`.** Animating `width`, `height`, `top`, `left`, or `box-shadow` causes layout/paint jank and CLS.
- **Respect `prefers-reduced-motion: reduce`.** Swap movement for a short fade or instant change; keep feedback legible.
- **Press feedback on `:active`**, not release (`transform: scale(0.98)`).

Inspect transitions at 10% speed in browser DevTools and verify with `mp.py look --reduced-motion`.
