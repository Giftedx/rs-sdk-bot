import type { QuestInputLock } from '../sustain';

// shortcuts.rs2 (_karamja_stepping_stone) moves the player onto the bank before its final delay ends.
// Read the latest result even when a second attempt starts on the previous landing tick.
const stoneFinished = /^You (?:manage to make the jump|get washed up on the side of the river)/i;
export const stoneInputLocked: QuestInputLock = ({ player, gameMessages }, tick) => {
    if (!player || player.level !== 0 || player.worldX < 2925 || player.worldX > 2931 ||
        player.worldZ < 2945 || player.worldZ > 2953 || !gameMessages) return false;
    for (let i = gameMessages.length - 1; i >= 0; i--) {
        const m = gameMessages[i]!;
        if (m.type !== 0 || m.tick > tick || tick - m.tick >= 20) continue;
        if (stoneFinished.test(m.text)) return false;
        if (/^You (?:attempt to balance on the stepping stone|slip and fall)/i.test(m.text)) return true;
    }
    return false;
};
