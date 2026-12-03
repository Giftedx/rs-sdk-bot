// The owner's rules for named players on the live server:
// - `gang`: the accounts of the Goondelf gang. Always a target, never with a first hit: we fight a gang account after it
//   attacks one of ours, so we take no PK skull (the gang attacks our accounts by itself).
// - `peace`: the Bennett accounts (one owner who does not attack us) and the anti-gang accounts (names against the gang).
//   Never a first hit; one that attacks us is fought and killed like anyone else.
// - `other`: everyone else, under the worker's own rules.
// A player who attacks one of ours is fought whatever the rule (`fightPlayer` answers an attack).
export type PlayerPolicy = 'gang' | 'peace' | 'other';

// The 49 accounts of the gang, as the owner listed them.
export const GANG_ACCOUNTS: readonly string[] = [
    '4', '7', '8', '9', '99 m a g e', 'aetq96y3vv', 'billy123', 'brmbows', 'brmcraft', 'brmfish', 'brmherb', 'brmsmith',
    'em0n7ictgc', 'foqaveli', 'goondalt', 'goondelf', 'j', 'juxarevi', 'k', 'kivroxen', 'ligma', 'mythos', 'neruxoji',
    'nuvaxori', 'ok i pk', 'pevqonir', 'q', 'qevrulko', 'r', 'ritxfnypv', 's', 'sparc mac', 'sugma', 't', 'ty7di6tf', 'u',
    'uqemzofi', 'v', 'v0ifdbar', 'vezmukra', 'w', 'woqenula', 'x', 'xulvexi', 'y', 'z', 'zamvulqe', 'zanofepi', 'zivqatep',
];
// The Bennett accounts: `bennettsw01` to `bennettsw49` and the owner's specialists (`bennettmax`, `bennettfish`, ...).
export const PEACE_PREFIXES: readonly string[] = ['bennett', 'pkrevenge'];
// An anti-gang account carries a gang name in its own (Killgoondelf, Ripligma, Sugmaslayer); a gang account is matched first.
const ANTI_GANG = /goon|ligma|sugma/;

// A display name in one form: lower case, an underscore or a non-breaking space as a space, one space between words.
export const normName = (name: string): string => name.toLowerCase().replace(/[_ ]/g, ' ').replace(/\s+/g, ' ').trim();
const gangSet = new Set(GANG_ACCOUNTS.map(normName));

export function playerPolicy(name: string): PlayerPolicy {
    const n = normName(name);
    if (!n) return 'other';
    if (gangSet.has(n)) return 'gang';
    if (PEACE_PREFIXES.some(p => n.startsWith(p)) || ANTI_GANG.test(n)) return 'peace';
    return 'other';
}
// True when the rules bar the first hit on this player: a gang or a peace account.
export const noFirstHit = (name: string): boolean => playerPolicy(name) !== 'other';
