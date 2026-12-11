// Shared interface/window predicates so guards, sustainers, and burst primitives never close bank/shop/trade/GE interfaces unexpectedly.
export function isServiceWindowOpen(st: any): boolean {
    return Boolean(st?.bank?.isOpen || st?.shop?.isOpen || st?.trade?.isOpen || st?.ge?.isOpen);
}

export function isAnyWindowOpen(st: any): boolean {
    return Boolean(st?.modalOpen || st?.dialog?.isOpen || st?.interface?.isOpen || isServiceWindowOpen(st));
}
