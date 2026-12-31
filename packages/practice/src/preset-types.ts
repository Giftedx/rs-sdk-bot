// Mirrors SaveConfig in vendor/rs-sdk/sdk/test/utils/save-generator.ts. createSaveData sets tutorial varp 281 = 1000 itself.
export interface SaveConfig {
    position?: { x: number; z: number; level?: number };
    skills?: Record<string, number>;
    inventory?: Array<{ id: number; count: number }>;
    equipment?: Array<{ id: number; count: number; slot: number }>;
    bank?: Array<{ id: number; count: number }>;
    coins?: number;
    varps?: Record<number, number>;
    // Current levels below the base levels of `skills`, by skill name: a fixture that starts with drained prayer or lost
    // Hitpoints (presets/apply.ts presetCurrentLevels). createSaveData writes each current level equal to its base.
    current?: Record<string, number>;
    // The centres of the two squares of 21 tiles in which the player stood for the last 1,000 ticks, newest first. No monster hunts a
    // player inside them (Player.ts zonesAfk). presets/apply.ts presetQuietSquares writes them.
    quiet?: readonly [{ x: number; z: number }, { x: number; z: number }];
}
