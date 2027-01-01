// Live account names (owner rule, AGENTS.md "Accounts"). Every name is a real joke: the RuneScape meaning and the
// innuendo both work for the role, ideally a known phrase or a true double meaning (Moneyshot, Earlyshooter, Porksword,
// YewGotWood). A rude word bolted onto a skill word is not a joke (CoinCock, PickpockDick, NabTheKnob). Scottish where
// it fits. Server rule (vendor/rs-sdk/bots/create-bot.ts): 1-12 letters or digits. Names are taken in list order; a
// name someone else owns fails at login, so the caller moves on. Never remove or reorder a name an account uses:
// status.ts finds a bot's role from these lists. Each list starts with the names in use. A specialist name
// (SPECIALIST_BOARDS) is never picked for an ordinary account.

import { SPECIALIST_BOARDS } from './specialist-boards';

export const NAMES = {
    thieving: ['Pocketrocket', 'Pocketpython', 'Quickhandjob', 'TrouserSnake', 'TheFullMonty', 'UnderMyKilt', 'Fingerblastr', 'Kiltlifter', 'Knightstick', 'PocketPool', 'SporranDip', 'FullSporran', 'Fingersmith', 'Dipstick', 'KnightRider', 'DipYourWick', 'HalfInch', 'StickyFinger', 'HaggisThief', 'HaggisSwipe', 'HaggisPinch', 'HaggisFilch', 'HaggisNick', 'HaggisHeist', 'HaggisSwag', 'HaggisLoot', 'HaggisCrook'],
    runecraft: ['Wandwaver', 'Woodenstaff', 'Magicwanda', 'Rubmyrunes', 'ChaosInPants', 'Staffstiffy', 'PouchStuffed'],
    mining: ['Shaftsinker', 'HardRockCafe', 'Stonedboner', 'Mineshafted', 'HaggisMining', 'HaggisMiner', 'HaggisPick'],
    woodcutting: ['Woodpecker', 'Bigchopper', 'Morningwood', 'YewGotWood', 'WoodInMyKilt', 'HaggisWood', 'HaggisTimber'],
    fishing: ['Mightyrod', 'Masterbaiter', 'LochNessRod', 'Fishfingerer'],
    cooking: ['Porksword', 'MeatNTwoVeg', 'Spitroaster', 'Sausagefest', 'Saltysausage'],
    crafting: ['Ballspinner', 'Crownjewels', 'Familyjewel', 'Glassblower', 'CutMyJewels', 'HaggisCraft', 'HaggisGems'],
    combat: ['Swordinhand', 'BraveHardon', 'TossTheCaber', 'Swordswallow', 'Unsheathed', 'Hiltsdeep', 'BigSwinger', 'RockSolid', 'FullBlooded', 'HaggisMelee', 'HaggisStr', 'HaggisAttack', 'HaggisSlayer', 'HaggisMaxed', 'HaggisMaxxed', 'HaggisSlays', 'HaggisDef', 'HaggisRange'],
    ranged: ['Shaftshooter', 'Earlyshooter', 'Pullmybow', 'Quiverfull'],
    magic: ['Abracadickra', 'Hocuspokeus', 'Wandwanker', 'CastMyLoad', 'HaggisMagic', 'HaggisMage'],
    prayer: ['Bigboner', 'HaggisPrayer', 'HaggisBones', 'HaggisBury', 'BoneToPick', 'Bonezone'],
    agility: ['Polevaulter', 'PoleDancer', 'Tightsqueeze', 'HaggisAgile', 'HaggisRunner'],
    firemaking: ['Firecrotch', 'Lightmylog', 'Tinderballs', 'HaggisFire', 'HaggisFlame'],
    fletching: ['Shaftmaker', 'Nockitoff', 'JustTheTip', 'NockAndLoad', 'TipMyShaft'],
    smithing: ['Hammeredhard', 'Ironrod', 'Steelrod', 'HaggisSmith'],
    herblore: ['Stirmypot', 'Grindmyherb', 'Vialvirile', 'HaggisHerb'],
    bank: ['Moneyshot', 'SporranBulge', 'Fatstack', 'Deeppockets', 'Coinpurse'],
    runite: ['Runeboner', 'Hotrocks', 'Moltenrod'],
    helper: ['Bigpackage', 'Ballbag', 'Packhorse', 'Heavyload', 'DropMyLoad', 'FullLoad', 'WellHung', 'InTheSack', 'PackageDeal', 'BackdoorMan', 'RearEntry', 'TackleBox', 'UnloadMe', 'Balls', 'WeeQuickie', 'IrnBru', 'RearGuard', 'SidePiece', 'ThirdLeg'],
} as const satisfies Record<string, readonly string[]>;

export type Role = keyof typeof NAMES;

export function pickName(role: Role, used: readonly string[]): string {
    const taken = new Set([...used, ...Object.keys(SPECIALIST_BOARDS)].map(n => n.toLowerCase()));
    const name = NAMES[role].find(n => !taken.has(n.toLowerCase()));
    if (!name) throw new Error(`no names left for ${role}`);
    return name;
}
