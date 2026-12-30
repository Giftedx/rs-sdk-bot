# Catch ledger

Each fault that a merged fix repairs, who found it, and the check that holds it now. A fault with no check can come back without a red test.

`bun tools/fail-loops.ts --fixes` reads this table. It adds the state of each fix from the live stage logs and from the release that each stage played on: `confirmed live`, `pending`, `not live yet` or `back again`. It also names each merged change of worker code that has no row here.

- **Live failure:** the text by which the stage log names the failure. `none` when no live stage failed: the fault cost ticks only, or it showed in practice. Such a fault stays `pending`.
- **Found by:** `live` (a live run lost ticks or stopped), `practice` (a hosted or local run) or `review`.
- **Check:** a unit test runs in CI. `bench <case>` is a practice case that runs only on demand, so it is a weaker hold. `none` means that nothing holds the fault.

| PR | Fault | Found by | Live failure | Check that holds it now |
|---|---|---|---|---|
| #3853 | The server drops the click on the combat style in the delay of a scroll, and the fight goes on with the wrong style. | live | `retreat during wait` | `quest-favour.test.ts` |
| #3853 | The fight with the Slagilith starts with no prayer points and no meal. | live | `retreat during wait` | `quest-favour.test.ts` |
| #3852 | Druids that give a herb trip nothing keep their price, so the account chooses them again. | review | none | `druid-herb-places.test.ts` |
| #3851 | The citizens of Yanille have a price of 45 ticks a herb, and the measured rate is about 125. | live | `failed to acquire clean guam at Yanille citizens` | `druid-herb-places.test.ts` |
| #3850 | Rantz offers an ogre bow on a page that the quest script does not answer. | practice | none | bench `extra:slayer-row-favour` |
| #3849 | A Slayer run with no fish stops, because nothing buys meals. | practice | none | `combat-slayer-training.test.ts` |
| #3848 | The planner sends an account without Death Plateau through the house of Tenzing. | practice | none | `tenzing-door-route.test.ts` |
| #3847 | An answer to an old Pick Lock try counts for the new one, so 60 tries end in two ticks. | live | `failed to picklock Ardougne Chaos Druid Tower door` | `druid-herb-places.test.ts` |
| #3847 | A crowded druid tower ends the quest. | live | `failed to picklock Ardougne Chaos Druid Tower door` | `druid-herb-places.test.ts` |
| #3842 | The walk to Zanaris goes to a place that the game version of now does not use. | live | `Slayer Zanaris entry failed` | `zanaris.test.ts` |
| #3841 | A prayer click in the tick after the Slayer gem keeps its page shut, and the gem is used only once. | live | `Slayer assignment not observed` | `combat-slayer-training.test.ts` |
| #3840 | The Slayer row makes no amulet when only the wool is missing. | live | none | `combat-slayer-training.test.ts` |
| #3839 | The Runecraft loop uses its last laws and then casts a teleport with none. | live | `magic:ardougne_teleport did not land` | `teleport-loop.test.ts` |
| #3838 | A row ends at once at an empty runite rock, and the trip must be made again. | live | `site=heroes-runite` | `contested-defer.test.ts` |
| #3836 | The hobgoblin hunt leaves the guam that Watch Tower needs. | practice | none | `frem-ikov-misc-prep.test.ts` |
| #3835 | A login that the release check refuses in an outage counts as a stage fault. | live | `release peer state unknown` | `stage-receipt.test.ts` |
| #3835 | One outage uses all five retries of a dropped session. | live | none | `live-repair.test.ts` |
| #3835 | The login gate of a Wilderness site opens with a killer beside the account. | live | none | `site-census.test.ts` |
| #3833 | Two empty law shelves leave the route with no laws. | live | none | `tutab-runes.test.ts` |
| #3832 | The Heroes' Quest row starts with no laws after an empty Guild shelf. | live | none | `plan-stages.test.ts` |
| #3831 | The quests at the middle of the route start with no laws after an empty shelf at Lundail. | live | none | none |
| #3829 | A short bank of laws gives a hold below zero, and the row stops. | live | `lumbridge_kit ok=false` | `order-cuts.test.ts` |
| #3827 | An NPC that steps away does not talk, and the talk is not clicked again. | practice | none | `gather-unreachable.test.ts` |
| #3827 | The wait for an action effect counts wall time in practice, so the stall stop comes first. | practice | none | `inprocess-lockstep-wait.test.ts` |
| #3827 | The arena fight takes General Khazard for the foe that holds the fight. | practice | none | `arena-progress.test.ts` |
| #3827 | 300 guard kills miss the body talisman in 1 of 1,200 runs. | practice | none | none |
| #3827 | A fighter with enough Hitpoints ends at a bank with no food. | practice | none | `combat-admission-guard.test.ts` |
| #3827 | The quests eat all meals before the Slayer row. | practice | none | `order-cuts.test.ts` |
| #3823 | The bank has no meal at Horror from the Deep. | practice | none | `passing-stops.test.ts` |
| #3823 | Eats that the server drops in a knockout start an escape with meals in the pack. | practice | none | `hp-floor.test.ts` |
| #3823 | A skull blocks the line to Elvarg, so she breathes fire until the food is gone. | practice | none | `quest-dragon.test.ts` |
| #3823 | The sweep banks new meals and keeps used keys in the pack. | practice | none | `quest-sweep.test.ts` |
| #3822 | The bank window is open while Superheat casts. | practice | none | bench `extra:smith-15-banked-ore` |
| #3822 | A full pack gets no rock sample at The Dig Site. | practice | none | `quest-sweep.test.ts` |
| #3822 | One eat that the server drops ends all eating of a sweep. | practice | none | `sweep-order-fixes.test.ts` |
