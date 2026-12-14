import { createHash } from 'node:crypto';

// Offsets point into the existing /api/state body, avoiding a second copy or the builder's object graph.
type Span = [number, number];
type Index = { json: string; spans: Map<string, Span>; bots?: Span[]; vaultKey?: string };

// A holder's age advances each tick even when no items move. Include the entire remaining vault
// (including holder identity and order) so a price, bank or ownership change sends a replacement.
function vaultAges(value: any) {
    if (!Array.isArray(value?.holders) || !value.holders.every((h: any) => h && (h.age === null || Number.isFinite(h.age)))) return;
    const ages = value.holders.map((h: any) => h.age);
    const holders = value.holders.map((h: any) => ({...h, age: null}));
    return { ages, key: createHash('sha256').update(JSON.stringify({...value, holders})).digest('hex') };
}

export function localFrame(state: Record<string, unknown>, previous?: Index) {
    const spans = new Map<string, Span>();
    const same = (prior: Span | undefined, text: string) => prior && prior[1] - prior[0] === text.length &&
        previous?.json.startsWith(text, prior[0]);
    let bots: Span[] | undefined, vaultKey: string | undefined;
    const updates: string[] = [];
    let ages = '';
    const changed: string[] = [];
    const fields: string[] = [];
    let offset = 1;
    for (const [key, value] of Object.entries(state)) {
        const prefix = JSON.stringify(key) + ':';
        let encoded: string, handled = false;
        if (key === 'bots' && Array.isArray(value)) {
            const positions: Span[] = [];
            const rows: string[] = [];
            let at = offset + prefix.length + 1;
            handled = previous?.bots?.length === value.length;
            for (let i = 0; i < value.length; i++) {
                const row = JSON.stringify(value[i]) ?? 'null';
                rows.push(row);
                positions.push([at, at + row.length]);
                at += row.length + 1;
                if (handled && !same(previous?.bots?.[i], row)) updates.push('[' + i + ',' + row + ']');
            }
            bots = positions;
            encoded = '[' + rows.join(',') + ']';
        } else {
            encoded = JSON.stringify(value);
            if (encoded === undefined) continue;
            if (key === 'vault') {
                const info = vaultAges(value);
                vaultKey = info?.key;
                if (info && previous?.vaultKey === info.key) {
                    handled = true;
                    if (!same(previous.spans.get(key), encoded)) ages = ',"ages":' + JSON.stringify(info.ages);
                }
            }
        }
        const field = prefix + encoded;
        if (previous && !handled && !same(previous.spans.get(key), encoded)) changed.push(field);
        fields.push(field);
        spans.set(key, [offset + prefix.length, offset + field.length]);
        offset += field.length + 1;
    }
    const json = '{' + fields.join(',') + '}';
    const remove = previous ? [...previous.spans.keys()].filter(key => !spans.has(key)) : [];
    const rows = updates.length ? ',"rows":[' + updates.join(',') + ']' : '';
    const patch = previous ? '{"patch":{' + changed.join(',') + '},"remove":' + JSON.stringify(remove) + rows + ages + '}' : '';
    return { index: { json, spans, bots, vaultKey }, patch: patch.length < json.length ? patch : '' };
}
