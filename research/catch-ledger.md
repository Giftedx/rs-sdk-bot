# Catch ledger

Each fault that a fix repairs, who found it, and the check that holds it now. A fault with no check can come back without a red test.

`bun tools/fail-loops.ts --fixes` reads both tables. It adds the state of each fix from the live stage logs and from the release that each stage played on: `confirmed live`, `pending`, `not live yet` or `back again`. It also names each merged change of worker code that has no row here.

- **Live failure:** the text by which the stage log names the failure. `none` when no live stage failed: the fault cost ticks only, or it showed in practice. Such a fault stays `pending`.
- **Found by:** `live` (a live run lost ticks or stopped), `practice` (a hosted or local run) or `review`.
- **Check:** a unit test runs in CI. `bench <case>` is a practice case that runs only on demand, so it is a weaker hold. `none` means that nothing holds the fault.

| PR | Fault | Found by | Live failure | Check that holds it now |
|---|---|---|---|---|
| #3866 | A hellhound task with no antipoison and an empty purse stops the Slayer row. | practice | none | `combat-slayer-training.test.ts` |
| #3866 | The planner refuses the way out of the troll camp to an account that is hurt and has no food. | practice | none | `combat-slayer-training.test.ts` |
| #3866 | The laws of the Slayer row end, and the account walks to each camp. | practice | none | `plan-stages.test.ts` |
| #3853 | The server drops the click on the combat style in the delay of a scroll, and the fight goes on with the wrong style. | live | `retreat during wait` | `quest-favour.test.ts` |
| #3853 | The fight with the Slagilith starts with no prayer points and no meal. | live | `retreat during wait` | `quest-favour.test.ts` |
| #3852 | Druids that give a herb trip nothing keep their price, so the account chooses them again. | review | none | `druid-herb-places.test.ts` |
| #3851 | The citizens of Yanille have a price of 45 ticks a herb, and the measured rate is about 125. | live | `failed to acquire clean guam at Yanille citizens` | `druid-herb-places.test.ts` |
| #3850 | Rantz offers an ogre bow on a page that the quest script does not answer. | practice | none | `quest-favour.test.ts` |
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
| #3831 | The quests at the middle of the route start with no laws after an empty shelf at Lundail. | live | none | `plan-stages.test.ts` |
| #3829 | A short bank of laws gives a hold below zero, and the row stops. | live | `lumbridge_kit ok=false` | `order-cuts.test.ts` |
| #3827 | An NPC that steps away does not talk, and the talk is not clicked again. | practice | none | `gather-unreachable.test.ts` |
| #3827 | The wait for an action effect counts wall time in practice, so the stall stop comes first. | practice | none | `inprocess-lockstep-wait.test.ts` |
| #3827 | The arena fight takes General Khazard for the foe that holds the fight. | practice | none | `arena-progress.test.ts` |
| #3827 | 300 guard kills miss the body talisman in 1 of 1,200 runs. | practice | none | `plan-stages.test.ts` |
| #3827 | A fighter with enough Hitpoints ends at a bank with no food. | practice | none | `combat-admission-guard.test.ts` |
| #3827 | The quests eat all meals before the Slayer row. | practice | none | `order-cuts.test.ts` |
| #3823 | The bank has no meal at Horror from the Deep. | practice | none | `passing-stops.test.ts` |
| #3823 | Eats that the server drops in a knockout start an escape with meals in the pack. | practice | none | `hp-floor.test.ts` |
| #3823 | A skull blocks the line to Elvarg, so she breathes fire until the food is gone. | practice | none | `quest-dragon.test.ts` |
| #3823 | The sweep banks new meals and keeps used keys in the pack. | practice | none | `quest-sweep.test.ts` |
| #3822 | The bank window is open while Superheat casts. | practice | none | `smith-unlock.test.ts` |
| #3822 | A full pack gets no rock sample at The Dig Site. | practice | none | `quest-sweep.test.ts` |
| #3822 | One eat that the server drops ends all eating of a sweep. | practice | none | `sweep-order-fixes.test.ts` |

## Not merged

Each fault has its repair on an open pull request or a branch, so its state is `pending`. The check comes with the merge.

| PR | Fault | Found by | Live failure | Check that holds it now |
|---|---|---|---|---|
| #3896 | The strike at a druid spends the mind rune that the rune wall of Legends' Quest needs. | practice | none | `quest-lib.test.ts` |
| #3891 | A player who sells to a shelf in the tick of a buy can end the Iron Man status. | review | none | `ironman-shop-guard.test.ts` |
| #3889 | The server rule for the name of a Slayer task can change, and the row then stops. | review | none | `combat-slayer-training.test.ts` |
| #3886 | The Slayer row buys air runes once, so its later altar trips go on foot. | practice | none | `combat-slayer-training.test.ts` |
| #3884 | The way back from Uzer casts the laws that the exit of Tirannwn needs. | practice | none | `quest-roving.test.ts` |
| #3883 | An account under Tele Block rubs its glory until it dies. | practice | none | `pk-escape.test.ts` |
| #3877 | The new map has no cooking fire beside the Lumbridge river, so the row does not start. | practice | none | `lumbridge-river.test.ts` |
| #3877 | The box of a new Woodcutting level holds the light of a fire, and the log is lost. | practice | none | `lumbridge-river.test.ts` |
| #3876 | A Slayer row with no fish and few coins stops, because nothing pays the meals. | practice | none | `combat-slayer-training.test.ts` |
| #3876 | Under attack the page of the Slayer gem stays shut, and nobody asks a master. | practice | none | `combat-slayer-training.test.ts` |
| #3876 | The trip for a new dose starts after the last dose ends, and the account walks poisoned. | practice | none | `combat-slayer-training.test.ts` |
| #3873 | The hobgoblin hunt does not read a refused attack, and stands still for about 23 ticks. | practice | none | `frem-ikov-misc-prep.test.ts` |
| #3870 | The server drops a prayer button in the delay of a door, and the guard turns the prayer the wrong way. | practice | none | `prayer-guard.test.ts` |
| #3870 | Arrg hits for up to 38 between two expected attacks, while the prayer is off. | practice | none | `prayer-guard.test.ts` |
| #3870 | The prayer is off when a dead hero of Legends' Quest starts the next summon. | practice | none | `legends-helpers.test.ts` |
| #3870 | Glass has a new menu, so each click does nothing. | practice | none | `bank-artisan-production.test.ts` |
| #3870 | The watch tower spot, the cheese of Witch's House and the Seers' wheel are one tile away on the new map. | practice | none | none |
| #3869 | The quests fight Elvarg, the four forms of Witch's House and the Mercenary Captain with bare hands. | practice | none | `quest-sweep.test.ts` |
| #3868 | The account comes back to Ape Atoll with no prayer points, and the archers deal over 50. | practice | none | `mm-helpers.test.ts` |
| #3867 | A row probe has no bank view, so it plans other steps than the run. | practice | none | `live-goods.test.ts` |
| #3864 | A new path goes through the monster that blocks the walk. | practice | none | `walkpath.test.ts` |
| #3863 | A prayer takes points in each tick, so the account has none at Waterfall. | practice | none | `prayer-guard.test.ts` |
| #3861 | The dragon camp starts with too few arrows and goes back to the shop. | live | none | `ranged-dragons.test.ts` |
| #3861 | The account stays logged in while a crowd holds the dragons. | live | none | `site-census.test.ts` |
| #3860 | The Digsite Quest needs a vial that Jatix often lacks. | live | none | `passing-stops.test.ts` |
| #3859 | A pickaxe that the Mining level cannot use comes from the bank. | practice | none | `quest-favour.test.ts` |
| #3859 | The runes that a walk casts count as a loss, and the rune batch fails. | practice | none | `teleport-loop.test.ts` |
| #3859 | The Runecraft loop drops its air talisman, and a failed quest then leaves it with no air runes. | practice | none | `teleport-loop.test.ts` |
| #3858 | The bank choice inside a rune altar reads the raw tile, and takes a bank far away. | live | none | `bank-pick-floors.test.ts` |
| #3856 | The altar with the words of Merlin's Crystal is at another place on the new map. | practice | none | `quest-merlin.test.ts` |
| #3855 | A second Lundail trip goes for natures that the shelf cannot hold yet. | live | none | `lundail-laws.test.ts` |
| #3854 | The order plans 94 laws from Lundail, and the live shelf has 19. | live | none | `order-cuts.test.ts` |
| `claude/quest-entry-check` | A poisoned account with 55 of 99 Hitpoints starts the next quest, and its last meals go into the bank. | practice | none | `entry-check.test.ts` |
| `claude/quest-entry-check` | A dose that is sent while the bank is open is lost, and the eater of the sweep stops. | practice | none | `quest-sustain.test.ts` |
| `claude/quest-entry-check` | A login with an old poison does not know of it. | practice | none | `quest-sustain.test.ts` |
| `claude/quest-entry-check` | The Black Demon fight of The Grand Tree ends with no prayer points. | practice | none | `pray-at-church.test.ts` |
| `claude/quest-entry-check` | The tunnel of Monkey Madness spends the points that the skeletons need. | practice | none | `mm-helpers.test.ts` |
