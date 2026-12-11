// The chance in 256 that stat_random(stat, low, high) passes at a level (engine PlayerOps STAT_RANDOM).
export function statRandomChance(level: number, low: number, high: number): number {
    const l = Math.min(Math.max(level, 1), 99);
    return Math.min(256, Math.floor((low * (99 - l)) / 98) + Math.floor((high * (l - 1)) / 98) + 1);
}

// Tai Bwo Wannai Trio cooks one raw karambwan poorly for the poisoned spear; the cook rolls successchance 70,255
// (cooking_generic.dbrow tbwt_raw_karambwan). The raw karambwan to fish: enough that every one burns in under 1 run in
// 100, at most 4. Cooking 99 never burns, so 1.
export function tbwtRawKarambwanWant(cooking: number): number {
    const pass = statRandomChance(cooking, 70, 255) / 256;
    let want = 1;
    while (want < 4 && (1 - pass) ** want >= 0.01) want++;
    return want;
}
