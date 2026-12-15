// Rehydrated snapshots can reorder object properties. Keep array order and every
// value, including the search budget and safety inputs, in the request identity.
export function routeRequestKey(request: unknown): string {
    return JSON.stringify(request, (_, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
            : value);
}
