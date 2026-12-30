/** The Make 1, 5, 10 and X buttons of the glass menu, which has no regular names (glass.rs2 [if_button,glass_crafting:...]). */
export const GLASS_MENU: Readonly<Record<string, readonly [number: string, five: string, ten: string, x: string]>> = {
    beer_glass: ['com_15', 'com_14', 'com_13', 'com_12'],
    candle_lantern_empty: ['com_19', 'com_18', 'com_17', 'com_16'],
    oil_lamp_empty: ['com_23', 'com_22', 'com_21', 'com_20'],
    vial_empty: ['shield', 'sword', 'legs', 'body'],
    stafforb: ['com_11', 'com_10', 'com_9', 'manual'],
    bullseye_lantern_lens: ['com_27', 'com_26', 'com_25', 'com_24'],
};
export const glassMenu = (product: string): string => `glass_crafting:${GLASS_MENU[product]![0]}`;
