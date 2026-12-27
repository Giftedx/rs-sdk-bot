---
name: design-game
description: "Design and build games or playful interactions with honest controls, responsive game feel, readable visual language, and deterministic simulation. Use for game loops, controls, physics, juice, levels, saves, and frame pacing. Do NOT use for static marketing sites or business forms."
metadata:
  keywords: "game design, game feel, juice, coyote time, input buffer, fixed timestep, game loop, hitstop, canvas, web audio, replay, playtest"
---

# Design the game

## 1. Prove the verb first

Name the single action the player performs most: jump, place, parry, bluff, sort, aim. Build it alone with grey boxes, zero art, and zero menu. If moving and acting feel dull with nothing else on screen, no content or shader will save it.

Name the core decision: at least two sensible options, visible consequences, and a reason to pick differently next time. If one move always wins, it is a chore.

## 2. Honest control

Players must believe every failure was theirs.

- Respond on the next frame; sample input in the same frame you step it.
- **Input buffer:** accept early presses for `100–150 ms` before landing/recovery ends.
- **Coyote time:** allow jumps for `80–120 ms` after leaving a ledge.
- Make player hurtboxes slightly forgiving (smaller than art) and pickups generous (larger than art).
- Separate acceleration and deceleration; crisp stops feel tight, slow starts feel weighty.
- Asymmetric jumps (fall faster than rise; cut rise on button release).
- Support remapping plus keyboard/controller/touch where relevant.

Put every feel constant in one live-tunable file; feel is discovered by playing, not guessing.

## 3. Weight, then restraint

Give major actions multi-sensory confirmation without obscuring incoming danger:

- Hit-stop (`30–80 ms`) scaled to impact strength; brief directional screen shake with a toggle.
- Anticipation before big moves, follow-through after, subtle squash/stretch (`10–20%`).
- Slight pitch variation on repeated sounds; unlock browser Web Audio on the first user gesture.

## 4. Teach through play

Introduce one mechanic in safety → test it → combine it with a known mechanic. Show threats before they strike (shape + sound + telegraph time). Restart within 2 seconds of failure so players learn fast. Alternate tension and rest in waves; offer assist settings without judgment.

Check where rules or rewards encourage the wrong action or pointless friction. Keep balance and taste calls as explicit decisions, and settle close ones with a small playable experiment.

## 5. Deterministic, testable simulation

- Fixed timestep simulation with interpolated rendering and clamped catch-up delta so slow frames never alter outcomes.
- Seeded PRNG inside the simulation so recorded inputs replay every bug exactly.
- Separate simulation rules from rendering so a **headless soak test** can play 1,000 simulated games checking for crashes, softlocks, `NaN` physics, and dominant single strategies.
- Atomic versioned saves (temp file + rename) tested against last version's save files.
- Pause cleanly on focus loss; avoid allocations inside the hot loop. Watch p99 frame time against `16.7 ms` (60 Hz).

## 6. Readable identity & access

Apply one cohesive visual rule and small palette (`explore-directions`). Player, hazard, and goal must separate cleanly at thumbnail size and in grayscale. Provide subtitles, reduced-motion toggle, separate audio sliders, and cues never relying on color or sound alone.

## Done when

A new player grasps the goal in 30 seconds without instructions, explains their last failure, and wants another round. Simulation soak tests pass; ask a real human to playtest the fun factor.
