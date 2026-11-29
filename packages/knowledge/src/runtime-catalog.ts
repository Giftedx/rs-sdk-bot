// Barrel re-export over isolated per-file runtime catalogs (catalog-*.ts) so callers importing
// narrow catalog modules only include the knowledge/*.json files they actually use in closures.
import { clearBanksCatalogCache } from './catalog-banks';
import { clearDoorsCatalogCache } from './catalog-doors';
import { clearGearCatalogCache } from './catalog-gear';
import { clearItemsCatalogCache } from './catalog-items';
import { clearNpcsCatalogCache } from './catalog-npcs';
import { clearShopsCatalogCache } from './catalog-shops';
import { clearSkillToolsCatalogCache } from './catalog-skill-tools';

export { loadBanks, openBanks } from './catalog-banks';
export { loadDoors, type CatalogDoor } from './catalog-doors';
export { gearByDebugname, gearById, loadGearCatalog } from './catalog-gear';
export { itemsByDebugname, itemsById, loadItems } from './catalog-items';
export { loadNpcs, npcsByDebugname } from './catalog-npcs';
export { loadShops, shopsByInv } from './catalog-shops';
export { loadSkillTools, type SkillToolEntry, type SkillToolsCatalog } from './catalog-skill-tools';

export function clearRuntimeCatalogCache(): void {
    clearItemsCatalogCache();
    clearGearCatalogCache();
    clearNpcsCatalogCache();
    clearShopsCatalogCache();
    clearDoorsCatalogCache();
    clearSkillToolsCatalogCache();
    clearBanksCatalogCache();
}
