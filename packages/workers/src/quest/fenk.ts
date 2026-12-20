type Castle = {
    openDoor(label: string, x: number, z: number): Promise<void>;
    climb(loc: { id: number; x: number; z: number }, level: number): Promise<void>;
};

// m55_55.jm2: the ground-floor stairwells open onto the garden hall. Upstairs they face the bookcases.
export async function castleStairs(io: Castle, up: boolean, east: boolean) {
    const wing = east ? 'east' : 'west';
    const passage = () => io.openDoor('garden passage', 3548, 3551);
    const hall = () => io.openDoor(`${wing} hall`, east ? 3552 : 3545, 3555);
    const stairs = () => io.openDoor(`${wing} stairwell`, east ? 3557 : 3540, 3555);
    const landing = () => io.openDoor(`${wing} landing`, east ? 3558 : 3539, 3554);
    const x = east ? 3559 : 3537;
    if (up) {
        await passage();
        await hall();
        await stairs();
        await io.climb({ id: 5206, x, z: 3551 }, 1);
        await landing();
    } else {
        await landing();
        await io.climb({ id: 5207, x, z: 3552 }, 0);
        await stairs();
        await hall();
        await passage();
    }
}
