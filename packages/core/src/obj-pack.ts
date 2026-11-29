import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
const OBJ_PACK_PATH = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content', 'pack', 'obj.pack');

type ObjPackTables = {
    names: Map<number, string>;
    ids: Map<string, number>;
    baseIds: Map<number, number>;
    certIds: Map<number, number>;
};

let tables: ObjPackTables | undefined;

function ensureObjPack(): ObjPackTables {
    if (tables) return tables;
    const text = readFileSync(OBJ_PACK_PATH, 'utf8');
    const names = new Map<number, string>();
    const ids = new Map<string, number>();
    const baseIds = new Map<number, number>();
    const certIds = new Map<number, number>();
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const eq = text.indexOf('=', pos);
        if (eq > pos && eq < lineEnd) {
            const id = Number(text.slice(pos, eq));
            if (Number.isInteger(id) && id >= 0) {
                const name = text.slice(eq + 1, lineEnd);
                names.set(id, name);
                ids.set(name, id);
            }
        }
        pos = end + 1;
    }
    for (const [id, name] of names) {
        if (!name.startsWith('cert_')) continue;
        const base = ids.get(name.slice(5));
        if (base !== undefined && base !== id) {
            baseIds.set(id, base);
            certIds.set(base, id);
        }
    }
    tables = { names, ids, baseIds, certIds };
    return tables;
}

/** Shared read-only map of rev-289 item id -> debugname from `pack/obj.pack`. */
export const objPack = (): Map<number, string> => ensureObjPack().names;

/** Shared read-only map of rev-289 debugname -> item id from `pack/obj.pack`. */
export const objPackIds = (): Map<string, number> => ensureObjPack().ids;

/** Unnoted base item id for a noted item id, or `id` when unnoted / uncertable. */
export const baseId = (id: number): number => ensureObjPack().baseIds.get(id) ?? id;

/** Noted cert item id for an unnoted item id, or `id` when non-certable. */
export const certId = (id: number): number => ensureObjPack().certIds.get(id) ?? id;
