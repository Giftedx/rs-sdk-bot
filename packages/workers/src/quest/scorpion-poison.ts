// Scorpion Catcher's poison. Paths are under vendor/rs-sdk/server/content/scripts/. Poison Scorpions in the Taverley
// dungeon (_unpack/225/all.npc poison_scorpion, poison_severity 15) poison on each hit that passes the accuracy roll,
// prayer or not (skill_combat/scripts/poison.rs2 npc_poison_player). The poison hits ceil((p+4)/5) every 30 ticks and
// falls by one a hit: at most 3 a hit and 30 for one full poisoning. An account at Hitpoints 90 or more takes that
// with its meals, so quest-scorpion.ts needs no antipoison for it.
export const SCORPION_STURDY_HP = 90;
export const antipoisonRequired = (hitpoints: number): boolean => hitpoints < SCORPION_STURDY_HP;
