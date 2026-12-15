// Revision 289 content/pack/idk.pack and scripts/player/configs/{man,woman}.idk.
// Enabled inclusive ranges in hair, jaw, torso, arms, hands, legs, feet order.
const KITS = [
    [[0, 8], [10, 17], [18, 25], [26, 31], [33, 34], [36, 40], [42, 43]],
    [[45, 54], [-1, -1], [56, 60], [61, 65], [67, 68], [70, 77], [79, 80]],
] as const;
// engine/src/engine/entity/Player.ts DESIGN_BODY_COLORS lengths.
const COLOURS = [12, 16, 16, 6, 8] as const;

// LiteClient initializes every body part to kit 0, valid only for a male head.
// Keep every choice that IdkSaveDesignHandler accepts, including the encoded female jaw.
export function prepareCharacterDesign(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const client = value as { designGender?: boolean; designKits?: number[]; designColours?: number[] };
    if (typeof client.designGender !== 'boolean') client.designGender = true;
    const ranges = KITS[client.designGender ? 0 : 1];
    const kits = client.designKits;
    const validKit = (id: number | undefined, i: number) => {
        const [min, max] = ranges[i]!;
        return id !== undefined && Number.isInteger(id) && ((id >= min && id <= max) || (min === -1 && id === 255));
    };
    if (!Array.isArray(kits) || kits.length !== ranges.length || ranges.some((_, i) => !validKit(kits[i], i))) {
        client.designKits = ranges.map(([first], i) => validKit(kits?.[i], i) ? kits![i]! : first);
    }
    const colours = client.designColours;
    const validColour = (id: number | undefined, i: number) =>
        id !== undefined && Number.isInteger(id) && id >= 0 && id < COLOURS[i]!;
    if (!Array.isArray(colours) || colours.length !== COLOURS.length || COLOURS.some((_, i) => !validColour(colours[i], i))) {
        client.designColours = COLOURS.map((_, i) => validColour(colours?.[i], i) ? colours![i]! : 0);
    }
}
