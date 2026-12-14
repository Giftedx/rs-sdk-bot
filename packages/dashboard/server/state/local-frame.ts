// The offsets point into the existing /api/state body. Retain neither a second copy nor the builder's object graph.
type Index = { json: string; spans: Map<string, [number, number]> };

export function localFrame(state: Record<string, unknown>, previous?: Index) {
    const spans = new Map<string, [number, number]>();
    const changed: string[] = [];
    const fields: string[] = [];
    let offset = 1;
    for (const [key, value] of Object.entries(state)) {
        const encoded = JSON.stringify(value);
        if (encoded === undefined) continue;
        const prefix = JSON.stringify(key) + ':';
        const field = prefix + encoded;
        const prior = previous?.spans.get(key);
        if (previous && (!prior || prior[1] - prior[0] !== encoded.length ||
            !previous.json.startsWith(encoded, prior[0]))) changed.push(field);
        fields.push(field);
        spans.set(key, [offset + prefix.length, offset + field.length]);
        offset += field.length + 1;
    }
    const json = '{' + fields.join(',') + '}';
    const remove = previous ? [...previous.spans.keys()].filter(key => !spans.has(key)) : [];
    const patch = previous ? '{"patch":{' + changed.join(',') + '},"remove":' + JSON.stringify(remove) + '}' : '';
    return { index: { json, spans }, patch: patch.length < json.length ? patch : '' };
}
