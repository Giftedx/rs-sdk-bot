// Fresh-clock Strength 99 specialist: Waterfall Quest (83 Attack and Strength) plus 1-tick Rune 2h relog Keep PvP.
// SWING_PLACE=duel and NEXT_BOARDS train the boards at the Duel Arena. There the run survives a lost connection.
import { runMeleeSpecialistMain } from './combat-quest-specialists';

if (import.meta.main) await runMeleeSpecialistMain({ board: 'strength', defaultCap: 6000 });
