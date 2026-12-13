// JString.toSafeName round-trips interior underscores. Leading and trailing separators
// disappear in base 37, so they cannot identify distinct owners, vault files or runs.
export function isFleetAccountName(name: unknown): name is string {
    return typeof name === 'string' && name.length <= 12 && /^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/.test(name);
}
