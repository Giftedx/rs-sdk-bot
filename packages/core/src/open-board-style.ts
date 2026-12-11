// The combat style for a fight: XP into a skill whose hiscore board is complete (level 99) moves no board, so a fight
// trains an open board when the weapon has a style for one. Every combat style also trains Hitpoints, so Hitpoints
// alone never decides the style.
export type StyleTab = {
    known?: boolean;
    currentStyle: number;
    styles: readonly { index: number; trainsSkills: readonly string[] }[];
};
export type OpenFocus = 'melee' | 'ranged' | 'magic';
const MELEE = ['Attack', 'Strength', 'Defence'];
const STYLE_SKILLS = [...MELEE, 'Ranged', 'Magic'];
const BOARD_DONE = 99;

// The weapon kind for a fight. Melee while a melee board is open. When every melee board is complete, the open Ranged
// or Magic board whose kit the account holds; of the two, the board with the less XP, which finishes last at equal
// rates (with no XP reader, the lower level). Ranged wins a tie: an arrow costs less than a cast. Melee when neither
// board is open or no kit is held.
export function openBoardFocus(
    level: (skill: string) => number,
    kit: { ranged?: boolean; magic?: boolean },
    xp?: (skill: string) => number | undefined,
): OpenFocus {
    if (MELEE.some((skill) => level(skill) < BOARD_DONE)) return 'melee';
    const behind = (skill: string) => xp?.(skill) ?? level(skill);
    const open: [OpenFocus, string][] = [];
    if (kit.ranged && level('Ranged') < BOARD_DONE) open.push(['ranged', 'Ranged']);
    if (kit.magic && level('Magic') < BOARD_DONE) open.push(['magic', 'Magic']);
    open.sort((a, b) => behind(a[1]) - behind(b[1]));
    return open[0]?.[0] ?? 'melee';
}

// The style index to switch to, or undefined to keep the current style. The current style stays when it trains an open
// board (Attack, Strength, Defence, Ranged or Magic), or when no style does. Otherwise the style that trains the open
// skill with the lowest level wins, and of those the style that trains the fewest skills, so all its XP goes to that
// board. A bow's tab therefore keeps Accurate or Rapid while Ranged is open, and takes Longrange when only Defence is.
export function openBoardStyle(tab: StyleTab | null | undefined, level: (skill: string) => number): number | undefined {
    if (!tab?.known) return undefined;
    const open = (skill: string) => STYLE_SKILLS.includes(skill) && level(skill) < BOARD_DONE;
    const trainsOpen = (s: StyleTab['styles'][number]) => s.trainsSkills.some(open);
    const current = tab.styles.find((s) => s.index === tab.currentStyle);
    if (current && trainsOpen(current)) return undefined;
    const lowest = (s: StyleTab['styles'][number]) => Math.min(...s.trainsSkills.filter(open).map(level));
    const pick = tab.styles.filter(trainsOpen).sort((a, b) => lowest(a) - lowest(b) || a.trainsSkills.length - b.trainsSkills.length || a.index - b.index)[0];
    return pick?.index;
}

type StyleSdk = {
    getState(): { combatStyle?: StyleTab | null } | null | undefined;
    getSkill(name: string): { baseLevel?: number } | null | undefined;
    sendSetCombatStyle(style: number): Promise<unknown>;
};

// Sets the open-board style on the account's current weapon. Returns the index set, or undefined when it kept the style.
export async function applyOpenBoardStyle(sdk: StyleSdk, reason: string): Promise<number | undefined> {
    const style = openBoardStyle(sdk.getState()?.combatStyle, (skill) => sdk.getSkill(skill)?.baseLevel ?? 1);
    if (style === undefined) return undefined;
    await sdk.sendSetCombatStyle(style).catch(() => undefined);
    console.log(`OPEN_BOARD_STYLE ${JSON.stringify({ style, reason })}`);
    return style;
}
