// The melee style for a fight: XP into a skill whose hiscore board is complete (level 99) moves no board, so a fight
// trains an open board when the weapon has a style for one. Every melee style also trains Hitpoints, so Hitpoints
// alone never decides the style.
export type StyleTab = {
    known?: boolean;
    currentStyle: number;
    styles: readonly { index: number; trainsSkills: readonly string[] }[];
};
const MELEE = ['Attack', 'Strength', 'Defence'];
const BOARD_DONE = 99;

// The style index to switch to, or undefined to keep the current style. The current style stays when it trains an open
// melee board, or when no style does. Otherwise the style that trains the open melee skill with the lowest level wins,
// and of those the style that trains the fewest skills, so all its XP goes to that board.
export function openBoardStyle(tab: StyleTab | null | undefined, level: (skill: string) => number): number | undefined {
    if (!tab?.known) return undefined;
    const open = (skill: string) => MELEE.includes(skill) && level(skill) < BOARD_DONE;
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
