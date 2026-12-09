// The food Shilo Village (quest-zombiequeen.ts) eats. The sweep stages the food the bank holds, not only the preset's
// sharks: route run 48219508467 seed 8 withdrew 2 swordfish, 10 cakes and 2 bread. With sharks and lobsters as the only
// food, the quest ate none (eats=0) and retreated at 25 of 99 HP. Any plain fish, cake or bread heals here, and no
// Shilo step uses one as a quest item.
import { PLAIN_FOOD } from '../../packages/core/src/eat-guard';

export const ZQ_FOOD: readonly number[] = [
    ...PLAIN_FOOD,
    1891, // cake
    1893, // 2/3 cake
    1895, // slice of cake
    2309, // bread
];
