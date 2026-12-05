---
name: ironman-hill-climb
description: One hill-climb pass on the strict Ironman end-to-end plan, to beat the last finished Ironman run on all 21 boards.
disable-model-invocation: true
---

# Ironman hill climb

<context>
The goal is the best rank on all 21 hiscore boards (19 skills, Overall, Quest Points) for a strict solo Ironman, and a finish ahead of the last finished Ironman run on every board. A board ranks by level, then by the logged-in playtime of the last level-up, so only logged-in ticks count.

The **score** of a plan is its rank sum first and its board-tick sum second: `bun packages/planner/src/ironman-cli.ts --mode=realistic --order` and `--mode=floor`. Every change is judged by the score on the newest hiscore snapshot, because rivals keep getting faster.

**Strict** means items come only from shops, spawns, kills and the account's own skills. The co-op partner of Shield of Arrav and Heroes' Quest is the only second account.
</context>

<instructions>
A **pass** is the 8 steps below, in order. Run passes until a full pass finds no gain in the score.

1. **Score.** Run the planner in both modes. Done when you have recorded the rank sum, Overall, and each board's rank with its tick margin to the next rank.
2. **Audit the rows** in `packages/planner/src/ironman-boards.json`. Done when every row has a verdict on each of these:
   - Evidence: a strict chain, a kit bench (a lower bound) or an estimate.
   - Items: no item is counted by two rows, for example dropped in one row and used in another.
   - Gates: the row's `minLevel`, `minQp` and `requires` cover the quest worker's gates (`packages/planner/test/ironman-quest-gates.test.ts`).
   - Supplies: each rune, teleport and shop item has a source that a strict account gets, checked against the live shop-open records.
3. **Waste.** Sum the LEDGER tick kinds and `idleBy` reasons of the latest live or route run. Done when the 3 largest waste counters are named with their tick counts.
4. **Methods.** Search the web for tick tricks and faster methods in every skill, combat, movement, banking and quest step that the waste counters or the slowest rows touch. Check each in the server code (`vendor/rs-sdk/server/content/scripts`, `vendor/rs-sdk/server/engine/src`). Done when every candidate has a code verdict with file:line, recorded in `research/tick-tricks-web.md`.
5. **Measure.** Bench each candidate that passed the code check on GitHub, 3 seeds. Price its supplies from strict sources. Done when each candidate has raw ticks for 3 seeds and either a changed row or a measured reject in the row's source. When the best order moves, write the seeds (`--write-seed`).
6. **Prove.** Extend the strict route chain (`scripts/measure/route-cases.ts`, route `ironman-board-order`) over the next batch of rows, from a new account. On a failed seed, read the first failed step, fix its cause, and run again. Done when the batch passes on seeds 7, 8 and 9.
7. **Live.** Check that the live runner logs every shop open, looks in a shop only when (chance of stock × ticks saved) > (detour + open ticks), and waits logged out for restocks and respawns. Done when each of the three has a code path or an owner.
8. **Ship** each change by AGENTS.md: one worktree, one PR, full CI, `bun tools/route-impact.ts --run`, merge, `bun packages/fleet/src/live-update.ts`. Done when the main checkout holds the change.

Steps 5 and 6 can take hours of hosted runs. Give each independent candidate or batch its own session, and continue the pass while they run.
</instructions>

<constraints>
- A speed-up pays when it lowers the rank sum, or the tick sum at the same rank sum. Count every board that it delays.
- Plan every shop item as if the shop is empty. Treat live stock as a bonus.
- Stop each skill at 99, unless the extra XP buys an item the plan needs, such as coins.
- Treat agent and web findings as leads: check the file:line before you act on one.
</constraints>

<output>
Report: the score before and after the pass, each change with its proof level (code, unit, practice, live), each measured reject with its reason, and the next pass's first target.
</output>
