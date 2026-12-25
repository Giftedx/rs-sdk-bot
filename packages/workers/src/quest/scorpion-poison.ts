// Scorpion Catcher's poison. Paths are under vendor/rs-sdk/server/content/scripts/. The Poison Scorpions (_unpack/225/all.npc
// poison_scorpion, poison_severity 15) and the Poison Spiders beside Scorpion A (poison_severity 27) of the Taverley dungeon
// poison on each hit that passes the accuracy roll, prayer or not (skill_combat/scripts/poison.rs2 npc_poison_player). The
// poison hits (p+4)/5 every 30 ticks and p falls by one a hit: 30 in all from a scorpion, and 87 from a spider, 6 a hit at
// first. An account at Hitpoints 90 or more takes that with its meals, so quest-scorpion.ts needs no antipoison for it. A
// step with no food after the quest can end in a death (hosted run 51779730759, seed 7).
export const SCORPION_STURDY_HP = 90;
export const antipoisonRequired = (hitpoints: number): boolean => hitpoints < SCORPION_STURDY_HP;
