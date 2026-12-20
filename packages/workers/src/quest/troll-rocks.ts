type Loc = { id: number; x: number; z: number };

// Both doors send the same message. Only the matching key is consumed when
// quest_troll.rs2 sets the prisoner's flag. The guard cannot give a second copy.
export async function unlockTrollCell(op: ReturnType<typeof trollLocationStep>, q: { has(id: number): boolean }, label: string, door: Loc, key: number) {
    if (!q.has(key)) throw new Error(`Missing key ${key} for ${label}`);
    await op(label, door, () => !q.has(key));
}
type Quest = {
    T(): number;
    step(label: string, send: () => unknown, done: () => boolean, ticks: number, tries: number): Promise<void>;
    opLoc(l: Loc, option: number): unknown;
    waitTicks(n: number): Promise<void>;
};

// rockslide_obstacle, quest_troll.rs2 (top and bottom) and quest_death.rs2 (descent)
// expose the far tile before movement unlocks. In engine traces the first accepted click
// is five ticks from the adjacent interaction, including the time spent observing the landing.
export function trollLocationStep(q: Quest, locate: (l: Loc) => Loc, closeDialog: () => Promise<void>) {
    return async (label: string, l: Loc, done: () => boolean, ticks = 15, tries = 5, option = 1) => {
        let ready = 0;
        await q.step(label, async () => {
            await closeDialog();
            const target = locate(l);
            const rocks = target.id === 3748 || target.id === 3790 || target.id === 3791 || target.id === 3722;
            ready = rocks && option === 1 ? q.T() + 5 : 0;
            return q.opLoc(target, option);
        }, done, ticks, tries);
        const remaining = ready - q.T();
        if (remaining > 0) await q.waitTicks(remaining);
    };
}
