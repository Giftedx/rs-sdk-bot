// Headless LiteClient memory slimming via synchronous Bun.plugin transforms and post-unpack fallback trims.
// Keeps vendor/rs-sdk untouched while eliminating unused 3D rendering scratch tables, eager LruCache HashTables,
// unused config tables, IfType rope strings, and per-bot array duplication.
import { plugin } from 'bun';
import { readFileSync } from 'node:fs';
import { vendor } from './transport';

const trimmedIfLists = new WeakSet<object>();
let slimPluginInstalled = false;

function replaceOrKeep(src: string, pairs: readonly [string, string][], label = 'unknown'): string {
    let out = src;
    for (let i = 0; i < pairs.length; i++) {
        const [needle, repl] = pairs[i]!;
        if (!out.includes(needle)) {
            console.warn(`HEADLESS_SLIM_MISS ${JSON.stringify({ label, step: i, needle: needle.slice(0, 80) })}`);
            return src;
        }
        out = out.replace(needle, repl);
    }
    return out;
}

export function slimLruCacheSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    readonly table: HashTable<T> = new HashTable(1024);',
            '    table: HashTable<T> | null = null;',
        ],
        [
            '    find(key: bigint): T | null {\n        const node = this.table.find(key);',
            '    find(key: bigint): T | null {\n        if (!this.table) return null;\n        const node = this.table.find(key);',
        ],
        [
            '        this.table.put(node, key);',
            '        (this.table ??= new HashTable(1024)).put(node, key);',
        ],
        [
            '    clear(): void {\n        while (true) {',
            '    clear(): void {\n        if (!this.table) return;\n        while (true) {',
        ],
    ], 'LruCache.ts');
}

export function slimModelSource(src: string): string {
    return replaceOrKeep(src, [
        ['    static tmpVertexX: Int32Array = new Int32Array(2000);', '    static tmpVertexX: Int32Array = new Int32Array(0);'],
        ['    static tmpVertexY: Int32Array = new Int32Array(2000);', '    static tmpVertexY: Int32Array = new Int32Array(0);'],
        ['    static tmpVertexZ: Int32Array = new Int32Array(2000);', '    static tmpVertexZ: Int32Array = new Int32Array(0);'],
        ['    static tempFTran: Int32Array = new Int32Array(2000);', '    static tempFTran: Int32Array = new Int32Array(0);'],
        ['    static faceClippedX: boolean[] = new TypedArray1d(4096, false);', '    static faceClippedX: boolean[] = [];'],
        ['    static faceNearClipped: boolean[] = new TypedArray1d(4096, false);', '    static faceNearClipped: boolean[] = [];'],
        ['    static vertexScreenX: Int32Array = new Int32Array(4096);', '    static vertexScreenX: Int32Array = new Int32Array(0);'],
        ['    static vertexScreenY: Int32Array = new Int32Array(4096);', '    static vertexScreenY: Int32Array = new Int32Array(0);'],
        ['    static vertexScreenZ: Int32Array = new Int32Array(4096);', '    static vertexScreenZ: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceX: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceX: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceY: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceY: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceZ: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceZ: Int32Array = new Int32Array(0);'],
        ['    static tmpDepthFaceCount: Int32Array = new Int32Array(1500);', '    static tmpDepthFaceCount: Int32Array = new Int32Array(0);'],
        ['    static tmpDepthFaces: Int32Array[] = new Int32Array2d(1500, 512);', '    static tmpDepthFaces: Int32Array[] = [];'],
        ['    static tmpPriorityFaceCount: Int32Array = new Int32Array(12);', '    static tmpPriorityFaceCount: Int32Array = new Int32Array(0);'],
        ['    static tmpPriorityFaces: Int32Array[] = new Int32Array2d(12, 2000);', '    static tmpPriorityFaces: Int32Array[] = [];'],
        ['    static tmpPriority10FaceDepth: Int32Array = new Int32Array(2000);', '    static tmpPriority10FaceDepth: Int32Array = new Int32Array(0);'],
        ['    static tmpPriority11FaceDepth: Int32Array = new Int32Array(2000);', '    static tmpPriority11FaceDepth: Int32Array = new Int32Array(0);'],
        ['    static tmpPriorityDepthSum: Int32Array = new Int32Array(12);', '    static tmpPriorityDepthSum: Int32Array = new Int32Array(0);'],
    ], 'Model.ts');
}

export function slimPix3dSource(src: string): string {
    return replaceOrKeep(src, [
        ['    static divTable: Int32Array = new Int32Array(512);', '    static divTable: Int32Array = new Int32Array(0);'],
        ['    static divTable2: Int32Array = new Int32Array(2048);', '    static divTable2: Int32Array = new Int32Array(0);'],
        ['    static sinTable: Int32Array = new Int32Array(2048);', '    static sinTable: Int32Array = new Int32Array(0);'],
        ['    static cosTable: Int32Array = new Int32Array(2048);', '    static cosTable: Int32Array = new Int32Array(0);'],
        ['    static colourTable: Int32Array = new Int32Array(65536);', '    static colourTable: Int32Array = new Int32Array(0);'],
        [
            '    static {\n        for (let i: number = 1; i < 512; i++) {',
            '    static {\n        for (let i: number = 1; i < this.divTable.length; i++) {',
        ],
        [
            '        for (let i: number = 1; i < 2048; i++) {',
            '        for (let i: number = 1; i < this.divTable2.length; i++) {',
        ],
        [
            '        for (let i: number = 0; i < 2048; i++) {',
            '        for (let i: number = 0; i < this.sinTable.length; i++) {',
        ],
    ], 'Pix3D.ts');
}

export function slimCacheSource(src: string): string {
    return replaceOrKeep(src, [
        ['    FloType.init(config);', '    // headless: FloType unused'],
        ['    IdkType.init(config);', '    // headless: IdkType unused'],
        ['    VarpType.init(config);', '    // headless: VarpType unused'],
    ], 'cache.ts');
}

export function slimIfTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            `    animFrame: number = 0;
    animCycle: number = 0;
    id: number = -1;
    layerId: number = -1;
    type: number = -1;
    buttonType: number = -1;
    clientCode: number = 0;
    width: number = 0;
    height: number = 0;
    trans: number = 0;
    overLayerId: number = -1;
    x: number = 0;
    y: number = 0;
    scripts: (Uint16Array | null)[] | null = null;
    scriptComparator: Uint8Array | null = null;
    scriptOperand: Uint16Array | null = null;
    scrollHeight: number = 0;
    scrollPos: number = 0;
    hide: boolean = false;
    children: number[] | null = null;
    childX: number[] | null = null;
    childY: number[] | null = null;
    linkObjType: Int32Array | null = null;
    linkObjNumber: Int32Array | null = null;
    objSwap: boolean = false;
    objOps: boolean = false;
    objUse: boolean = false;
    objReplace: boolean = false;
    marginX: number = 0;
    marginY: number = 0;
    invBackgroundX: Int16Array | null = null;
    invBackgroundY: Int16Array | null = null;
    invBackground: (Pix32 | null)[] | null = null;
    iop: (string | null)[] | null = null;
    fill: boolean = false;
    centre: boolean = false;
    font: PixFont | null = null;
    shadow: boolean = false;
    text: string | null = null;
    text2: string | null = null;
    colour: number = 0;
    colour2: number = 0;
    colourOver: number = 0;
    colour2Over: number = 0;
    graphic: Pix32 | null = null;
    graphic2: Pix32 | null = null;
    model1Type: number = 0;
    model1Id: number = 0;
    model2Id: number = 0;
    model2Type: number = 0;
    modelAnim: number = -1;
    modelAnim2: number = -1;
    modelZoom: number = 0;
    modelXAn: number = 0;
    modelYAn: number = 0;
    targetVerb: string | null = null;
    targetBase: string | null = null;
    targetMask: number = -1;
    buttonText: string | null = null;`,
            `    declare animFrame: number;
    declare animCycle: number;
    declare id: number;
    declare layerId: number;
    declare type: number;
    declare buttonType: number;
    declare clientCode: number;
    declare width: number;
    declare height: number;
    declare trans: number;
    declare overLayerId: number;
    declare x: number;
    declare y: number;
    declare scripts: (Uint16Array | null)[] | null;
    declare scriptComparator: Uint8Array | null;
    declare scriptOperand: Uint16Array | null;
    declare scrollHeight: number;
    declare scrollPos: number;
    declare hide: boolean;
    declare children: number[] | null;
    declare childX: number[] | null;
    declare childY: number[] | null;
    declare linkObjType: Int32Array | null;
    declare linkObjNumber: Int32Array | null;
    declare objSwap: boolean;
    declare objOps: boolean;
    declare objUse: boolean;
    declare objReplace: boolean;
    declare marginX: number;
    declare marginY: number;
    declare invBackgroundX: Int16Array | null;
    declare invBackgroundY: Int16Array | null;
    declare invBackground: (Pix32 | null)[] | null;
    declare iop: (string | null)[] | null;
    declare fill: boolean;
    declare centre: boolean;
    declare font: PixFont | null;
    declare shadow: boolean;
    declare text: string | null;
    declare text2: string | null;
    declare colour: number;
    declare colour2: number;
    declare colourOver: number;
    declare colour2Over: number;
    declare graphic: Pix32 | null;
    declare graphic2: Pix32 | null;
    declare model1Type: number;
    declare model1Id: number;
    declare model2Id: number;
    declare model2Type: number;
    declare modelAnim: number;
    declare modelAnim2: number;
    declare modelZoom: number;
    declare modelXAn: number;
    declare modelYAn: number;
    declare targetVerb: string | null;
    declare targetBase: string | null;
    declare targetMask: number;
    declare buttonText: string | null;

    static {
        Object.assign(IfType.prototype, {
            animFrame: 0, animCycle: 0, id: -1, layerId: -1, type: -1, buttonType: -1,
            clientCode: 0, width: 0, height: 0, trans: 0, overLayerId: -1, x: 0, y: 0,
            scripts: null, scriptComparator: null, scriptOperand: null, scrollHeight: 0, scrollPos: 0,
            hide: false, children: null, childX: null, childY: null, linkObjType: null, linkObjNumber: null,
            objSwap: false, objOps: false, objUse: false, objReplace: false, marginX: 0, marginY: 0,
            invBackgroundX: null, invBackgroundY: null, invBackground: null, iop: null,
            fill: false, centre: false, font: null, shadow: false, text: null, text2: null,
            colour: 0, colour2: 0, colourOver: 0, colour2Over: 0, graphic: null, graphic2: null,
            model1Type: 0, model1Id: 0, model2Id: 0, model2Type: 0, modelAnim: -1, modelAnim2: -1,
            modelZoom: 0, modelXAn: 0, modelYAn: 0, targetVerb: null, targetBase: null, targetMask: -1, buttonText: null,
        });
    }`,
        ],
        [
            '        this.spriteCache = new LruCache(50000);',
            '        this.spriteCache = null;\n        const internMap = new Map<string, string>();\n        const internStr = (s: string): string => { if (s.length === 0) return ""; let hit = internMap.get(s); if (hit === undefined) { internMap.set(s, s); hit = s; } return hit; };',
        ],
        [
            `            com.type = data.g1();
            com.buttonType = data.g1();
            com.clientCode = data.g2();
            com.width = data.g2();
            com.height = data.g2();
            com.trans = data.g1();

            com.overLayerId = data.g1();
            if (com.overLayerId === 0) {
                com.overLayerId = -1;
            } else {
                com.overLayerId = ((com.overLayerId - 1) << 8) + data.g1();
            }`,
            `            com.type = data.g1();
            const bt = data.g1();
            if (bt !== -1) com.buttonType = bt;
            const cc = data.g2();
            if (cc !== 0) com.clientCode = cc;
            const w = data.g2();
            if (w !== 0) com.width = w;
            const h = data.g2();
            if (h !== 0) com.height = h;
            data.pos += 1;
            if (data.g1() !== 0) data.pos += 1;`,
        ],
        [
            `            if (com.type === ComponentType.TYPE_LAYER) {
                com.scrollHeight = data.g2();
                com.hide = data.g1() === 1;

                const childCount: number = data.g2();
                com.children = new Array(childCount);
                com.childX = new Array(childCount);
                com.childY = new Array(childCount);

                for (let i: number = 0; i < childCount; i++) {
                    com.children[i] = data.g2();
                    com.childX[i] = data.g2b();
                    com.childY[i] = data.g2b();
                }
            }`,
            `            if (com.type === ComponentType.TYPE_LAYER) {
                const sh = data.g2();
                if (sh !== 0) com.scrollHeight = sh;
                if (data.g1() === 1) com.hide = true;

                const childCount: number = data.g2();
                com.children = new Array(childCount);
                for (let i: number = 0; i < childCount; i++) {
                    com.children[i] = data.g2();
                    data.pos += 4;
                }
            }`,
        ],
        [
            `                com.objSwap = data.g1() === 1;
                com.objOps = data.g1() === 1;
                com.objUse = data.g1() === 1;
                com.objReplace = data.g1() === 1;

                com.marginX = data.g1();
                com.marginY = data.g1();

                com.invBackgroundX = new Int16Array(20);
                com.invBackgroundY = new Int16Array(20);
                com.invBackground = new TypedArray1d(20, null);

                for (let i: number = 0; i < 20; i++) {
                    if (data.g1() === 1) {
                        com.invBackgroundX[i] = data.g2b();
                        com.invBackgroundY[i] = data.g2b();

                        const graphic: string = data.gjstr();
                        if (media && graphic.length > 0) {
                            const spriteIndex: number = graphic.lastIndexOf(',');
                            com.invBackground[i] = this.getSprite(media, graphic.substring(0, spriteIndex), parseInt(graphic.substring(spriteIndex + 1)));
                        }
                    }
                }`,
            `                data.pos += 6;
                for (let i: number = 0; i < 20; i++) {
                    if (data.g1() === 1) {
                        data.pos += 4;
                        data.gjstr();
                    }
                }`,
        ],
        [
            '                for (let i: number = 0; i < 5; i++) {\n                    com.iop[i] = data.gjstr();\n                    if (com.iop[i]!.length === 0) {\n                        com.iop[i] = null;\n                    }\n                }',
            '                for (let i: number = 0; i < 5; i++) {\n                    const op = data.gjstr();\n                    com.iop[i] = op.length === 0 ? null : internStr(op);\n                }',
        ],
        [
            `            if (com.type === ComponentType.TYPE_RECT) {
                com.fill = data.g1() === 1;
            }

            if (com.type === ComponentType.TYPE_TEXT || com.type === ComponentType.TYPE_UNUSED) {
                com.centre = data.g1() === 1;

                const font: number = data.g1();
                if (fonts) {
                    com.font = fonts[font];
                }

                com.shadow = data.g1() === 1;
            }

            if (com.type === ComponentType.TYPE_TEXT) {
                com.text = data.gjstr();
                com.text2 = data.gjstr();
            }

            if (com.type === ComponentType.TYPE_UNUSED || com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                com.colour = data.g4();
            }

            if (com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                com.colour2 = data.g4();
                com.colourOver = data.g4();
                com.colour2Over = data.g4();
            }

            if (com.type === ComponentType.TYPE_GRAPHIC) {
                const graphic: string = data.gjstr();
                if (media && graphic.length > 0) {
                    const index: number = graphic.lastIndexOf(',');
                    com.graphic = this.getSprite(media, graphic.substring(0, index), parseInt(graphic.substring(index + 1), 10));
                }

                const activeGraphic: string = data.gjstr();
                if (media && activeGraphic.length > 0) {
                    const index: number = activeGraphic.lastIndexOf(',');
                    com.graphic2 = this.getSprite(media, activeGraphic.substring(0, index), parseInt(activeGraphic.substring(index + 1), 10));
                }
            }

            if (com.type === ComponentType.TYPE_MODEL) {
                const model: number = data.g1();
                if (model !== 0) {
                    com.model1Type = 1;
                    com.model1Id = ((model - 1) << 8) + data.g1();
                }

                const activeModel: number = data.g1();
                if (activeModel !== 0) {
                    com.model2Type = 1;
                    com.model2Id = ((activeModel - 1) << 8) + data.g1();
                }

                com.modelAnim = data.g1();
                if (com.modelAnim === 0) {
                    com.modelAnim = -1;
                } else {
                    com.modelAnim = ((com.modelAnim - 1) << 8) + data.g1();
                }

                com.modelAnim2 = data.g1();
                if (com.modelAnim2 === 0) {
                    com.modelAnim2 = -1;
                } else {
                    com.modelAnim2 = ((com.modelAnim2 - 1) << 8) + data.g1();
                }

                com.modelZoom = data.g2();
                com.modelXAn = data.g2();
                com.modelYAn = data.g2();
            }

            if (com.type === ComponentType.TYPE_INV_TEXT) {
                com.linkObjType = new Int32Array(com.width * com.height);
                com.linkObjNumber = new Int32Array(com.width * com.height);

                com.centre = data.g1() === 1;

                const font: number = data.g1();
                if (fonts) {
                    com.font = fonts[font];
                }

                com.shadow = data.g1() === 1;
                com.colour = data.g4();
                com.marginX = data.g2b();
                com.marginY = data.g2b();

                com.objOps = data.g1() === 1;

                com.iop = new TypedArray1d(5, null);
                for (let i: number = 0; i < 5; i++) {
                    com.iop[i] = data.gjstr();
                    if (com.iop[i]!.length === 0) {
                        com.iop[i] = null;
                    }
                }
            }`,
            `            if (com.type === ComponentType.TYPE_RECT) {
                data.pos += 1;
            }

            if (com.type === ComponentType.TYPE_TEXT || com.type === ComponentType.TYPE_UNUSED) {
                data.pos += 3;
            }

            if (com.type === ComponentType.TYPE_TEXT) {
                com.text = internStr(data.gjstr());
                data.gjstr();
            }

            if (com.type === ComponentType.TYPE_UNUSED || com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                const col = data.g4();
                if (col !== 0) com.colour = col;
            }

            if (com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                data.pos += 12;
            }

            if (com.type === ComponentType.TYPE_GRAPHIC) {
                data.gjstr();
                data.gjstr();
            }

            if (com.type === ComponentType.TYPE_MODEL) {
                const model: number = data.g1();
                if (model !== 0) {
                    com.model1Type = 1;
                    com.model1Id = ((model - 1) << 8) + data.g1();
                }
                if (data.g1() !== 0) data.pos += 1;
                const anim: number = data.g1();
                if (anim !== 0) com.modelAnim = ((anim - 1) << 8) + data.g1();
                if (data.g1() !== 0) data.pos += 1;
                data.pos += 6;
            }

            if (com.type === ComponentType.TYPE_INV_TEXT) {
                com.linkObjType = new Int32Array(com.width * com.height);
                com.linkObjNumber = new Int32Array(com.width * com.height);
                data.pos += 3;
                const col = data.g4();
                if (col !== 0) com.colour = col;
                data.pos += 5;
                com.iop = new TypedArray1d(5, null);
                for (let i: number = 0; i < 5; i++) {
                    const op = data.gjstr();
                    com.iop[i] = op.length === 0 ? null : internStr(op);
                }
            }`,
        ],
        [
            '            if (com.buttonType === ButtonType.BUTTON_TARGET || com.type === ComponentType.TYPE_INV) {\n                com.targetVerb = data.gjstr();\n                com.targetBase = data.gjstr();\n                com.targetMask = data.g2();\n            }',
            '            if (com.buttonType === ButtonType.BUTTON_TARGET || com.type === ComponentType.TYPE_INV) {\n                data.gjstr();\n                data.gjstr();\n                com.targetMask = data.g2();\n            }',
        ],
        [
            '                com.buttonText = data.gjstr();',
            '                com.buttonText = internStr(data.gjstr());',
        ],
        [
            '        this.spriteCache = null;\n    }',
            '        internMap.clear();\n        this.spriteCache = null;\n    }',
        ],
    ], 'IfType.ts');
}

export function slimSeqTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    decode(dat: Packet): void {\n        while (true) {',
            '    decode(dat: Packet): void {\n        let hadWalkmerge = false;\n        while (true) {',
        ],
        [
            '                this.frames = new Int16Array(this.numFrames);\n                this.iframes = new Int16Array(this.numFrames);\n                this.delay = new Int16Array(this.numFrames);\n\n                for (let i: number = 0; i < this.numFrames; i++) {\n                    this.frames[i] = dat.g2();\n\n                    this.iframes[i] = dat.g2();\n                    if (this.iframes[i] === 65535) {\n                        this.iframes[i] = -1;\n                    }\n\n                    this.delay[i] = dat.g2();\n                }',
            '                this.delay = new Int16Array(this.numFrames);\n\n                for (let i: number = 0; i < this.numFrames; i++) {\n                    dat.pos += 4;\n                    this.delay[i] = dat.g2();\n                }',
        ],
        [
            '            } else if (code === 3) {\n                const count: number = dat.g1();\n                this.walkmerge = new Int32Array(count + 1);\n\n                for (let i: number = 0; i < count; i++) {\n                    this.walkmerge[i] = dat.g1();\n                }\n\n                this.walkmerge[count] = 9999999;',
            '            } else if (code === 3) {\n                const count: number = dat.g1();\n                dat.pos += count;\n                hadWalkmerge = true;',
        ],
        [
            '            this.iframes = new Int16Array(1);\n            this.iframes[0] = -1;',
            '            this.iframes = null;',
        ],
        [
            `        if (this.preanim_move === -1) {
            if (this.walkmerge === null) {
                this.preanim_move = PreanimMove.DELAYMOVE;
            } else {
                this.preanim_move = PreanimMove.MERGE;
            }
        }

        if (this.postanim_move === -1) {
            if (this.walkmerge === null) {
                this.postanim_move = PostanimMove.DELAYMOVE;
            } else {
                this.postanim_move = PostanimMove.MERGE;
            }
        }`,
            `        if (this.preanim_move === -1) {
            this.preanim_move = hadWalkmerge ? PreanimMove.MERGE : PreanimMove.DELAYMOVE;
        }

        if (this.postanim_move === -1) {
            this.postanim_move = hadWalkmerge ? PostanimMove.MERGE : PostanimMove.DELAYMOVE;
        }`,
        ],
    ], 'SeqType.ts');
}

export function slimSpotTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    recol_s: Uint16Array = new Uint16Array(6);\n    recol_d: Uint16Array = new Uint16Array(6);',
            '    recol_s: Uint16Array | null = null;\n    recol_d: Uint16Array | null = null;',
        ],
        [
            '            } else if (code >= 40 && code < 50) {\n                this.recol_s[code - 40] = dat.g2();\n            } else if (code >= 50 && code < 60) {\n                this.recol_d[code - 50] = dat.g2();',
            '            } else if (code >= 40 && code < 50) {\n                dat.pos += 2;\n            } else if (code >= 50 && code < 60) {\n                dat.pos += 2;',
        ],
    ], 'SpotType.ts');
}

export function slimInterfacesSource(src: string): string {
    if (!src.includes('this.list = base.slice();') || !src.includes('export function captureBaseInterfaces()')) {
        console.warn(`HEADLESS_SLIM_MISS ${JSON.stringify({ label: 'interfaces.ts', step: 0, needle: 'captureBaseInterfaces/base.slice' })}`);
        return src;
    }
    return `import IfType from '#/config/IfType.js';

let liveList: IfType[] | null = null;
const savedBase = new Map<number, IfType>();
let activeTable: InterfaceTable | null = null;

export function captureBaseInterfaces(): void {
    if (!liveList) {
        liveList = IfType.list;
        savedBase.clear();
        activeTable = null;
    }
}

export function resetBaseInterfaces(): void {
    if (liveList && activeTable) {
        for (const id of activeTable.overrideKeys()) {
            const orig = savedBase.get(id);
            if (orig !== undefined) liveList[id] = orig;
        }
    }
    liveList = null;
    savedBase.clear();
    activeTable = null;
}

export class InterfaceTable {
    private readonly overrides = new Map<number, IfType>();

    constructor() {
        if (!liveList) {
            throw new Error('lite: InterfaceTable created before the interface archive was loaded (call loadCache first)');
        }
    }

    overrideKeys(): IterableIterator<number> {
        return this.overrides.keys();
    }

    get list(): IfType[] {
        this.activate();
        return liveList!;
    }

    activate(): void {
        if (!liveList) return;
        if (activeTable === this && IfType.list === liveList) return;
        if (activeTable) {
            for (const id of activeTable.overrides.keys()) {
                const orig = savedBase.get(id);
                if (orig !== undefined) liveList[id] = orig;
            }
        }
        for (const [id, com] of this.overrides) {
            liveList[id] = com;
        }
        activeTable = this;
        IfType.list = liveList;
    }

    mutable(id: number): IfType | undefined {
        const existing = this.overrides.get(id);
        if (existing) return existing;
        const shared = savedBase.get(id) ?? liveList?.[id];
        if (!shared) return undefined;
        if (!savedBase.has(id)) savedBase.set(id, shared);
        const copy: IfType = Object.assign(Object.create(IfType.prototype) as IfType, shared);
        if (shared.linkObjType) copy.linkObjType = shared.linkObjType.slice();
        if (shared.linkObjNumber) copy.linkObjNumber = shared.linkObjNumber.slice();
        this.overrides.set(id, copy);
        if (activeTable === this && liveList) liveList[id] = copy;
        return copy;
    }

    release(): void {
        if (activeTable === this && liveList) {
            for (const id of this.overrides.keys()) {
                const orig = savedBase.get(id);
                if (orig !== undefined) liveList[id] = orig;
            }
            activeTable = null;
        }
        this.overrides.clear();
    }

    get clonedCount(): number {
        return this.overrides.size;
    }

    owns(id: number): boolean {
        return this.overrides.has(id);
    }
}
`;
}

export function slimLocTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    static recent: (LocType | null)[] | null = null;\n    static recentPos: number = 0;',
            '    static recent: (LocType | null)[] | null = null;\n    static recentPos: number = 0;\n    static all: (LocType | undefined)[] | null = null;',
        ],
        [
            '        this.recent = new TypedArray1d(10, null);\n        for (let id: number = 0; id < 10; id++) {\n            this.recent[id] = new LocType();\n        }\n    }',
            '        this.recent = new TypedArray1d(10, null);\n        for (let id: number = 0; id < 10; id++) {\n            this.recent[id] = new LocType();\n        }\n        this.all = new Array(this.numDefinitions);\n    }',
        ],
        [
            '    static list(id: number): LocType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        for (let i: number = 0; i < 10; i++) {\n            const type: LocType | null = this.recent[i];\n            if (type && type.id === id) {\n                return type;\n            }\n        }\n\n        this.recentPos = (this.recentPos + 1) % 10;\n\n        const loc: LocType = this.recent[this.recentPos]!;\n        this.dat.pos = this.idx[id];\n        loc.id = id;\n        loc.reset();\n        loc.decode(this.dat);\n\n        return loc;\n    }',
            '    static list(id: number): LocType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        const inRange = id >= 0 && id < this.numDefinitions;\n        if (inRange && this.all) {\n            const cached = this.all[id];\n            if (cached) return cached;\n        }\n\n        const loc: LocType = new LocType();\n        this.dat.pos = this.idx[id];\n        loc.id = id;\n        loc.decode(this.dat);\n        if (inRange) {\n            if (!this.all) this.all = new Array(this.numDefinitions);\n            this.all[id] = loc;\n        }\n\n        return loc;\n    }',
        ],
    ], 'LocType.ts');
}

export function slimNpcTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    static recent: (NpcType | null)[] | null = null;\n    static recentPos: number = 0;',
            '    static recent: (NpcType | null)[] | null = null;\n    static recentPos: number = 0;\n    static all: (NpcType | undefined)[] | null = null;',
        ],
        [
            '        this.recent = new TypedArray1d(20, null);\n        for (let id: number = 0; id < 20; id++) {\n            this.recent[id] = new NpcType();\n        }\n    }',
            '        this.recent = new TypedArray1d(20, null);\n        for (let id: number = 0; id < 20; id++) {\n            this.recent[id] = new NpcType();\n        }\n        this.all = new Array(this.numDefinitions);\n    }',
        ],
        [
            '    static list(id: number): NpcType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        for (let i: number = 0; i < 20; i++) {\n            const type: NpcType | null = this.recent[i];\n            if (type && type.id === id) {\n                return type;\n            }\n        }\n\n        this.recentPos = (this.recentPos + 1) % 20;\n\n        const npc: NpcType = (this.recent[this.recentPos] = new NpcType());\n        this.dat.pos = this.idx[id];\n        npc.id = id;\n        npc.decode(this.dat);\n\n        return npc;\n    }',
            '    static list(id: number): NpcType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        const inRange = id >= 0 && id < this.numDefinitions;\n        if (inRange && this.all) {\n            const cached = this.all[id];\n            if (cached) return cached;\n        }\n\n        const npc: NpcType = new NpcType();\n        this.dat.pos = this.idx[id];\n        npc.id = id;\n        npc.decode(this.dat);\n        if (inRange) {\n            if (!this.all) this.all = new Array(this.numDefinitions);\n            this.all[id] = npc;\n        }\n\n        return npc;\n    }',
        ],
    ], 'NpcType.ts');
}

export function slimObjTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    static recent: (ObjType | null)[] | null = null;\n    static recentPos: number = 0;\n    static memServer: boolean = true;',
            '    static recent: (ObjType | null)[] | null = null;\n    static recentPos: number = 0;\n    static memServer: boolean = true;\n    static all: (ObjType | undefined)[] | null = null;\n    static allMembers: boolean = true;',
        ],
        [
            '        this.recent = new TypedArray1d(10, null);\n        for (let id: number = 0; id < 10; id++) {\n            this.recent[id] = new ObjType();\n        }\n    }',
            '        this.recent = new TypedArray1d(10, null);\n        for (let id: number = 0; id < 10; id++) {\n            this.recent[id] = new ObjType();\n        }\n        this.all = new Array(this.numDefinitions);\n        this.allMembers = members;\n    }',
        ],
        [
            '    static list(id: number): ObjType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        for (let i: number = 0; i < 10; i++) {\n            const type: ObjType | null = this.recent[i];\n            if (type && type.id === id) {\n                return type;\n            }\n        }\n\n        this.recentPos = (this.recentPos + 1) % 10;\n\n        const obj: ObjType = this.recent[this.recentPos]!;\n        this.dat.pos = this.idx[id];\n        obj.id = id;\n        obj.reset();\n        obj.decode(this.dat);\n\n        if (obj.certtemplate !== -1) {\n            obj.genCert();\n        }\n\n        if (!this.memServer && obj.members) {\n            obj.name = \'Members Object\';\n            obj.desc = "Login to a members\' server to use this object.";\n            obj.op = null;\n            obj.iop = null;\n        }\n\n        return obj;\n    }',
            '    static list(id: number): ObjType {\n        if (!this.recent || !this.idx || !this.dat) {\n            throw new Error();\n        }\n\n        if (this.allMembers !== this.memServer) {\n            this.all = new Array(this.numDefinitions);\n            this.allMembers = this.memServer;\n        }\n\n        const inRange = id >= 0 && id < this.numDefinitions;\n        if (inRange && this.all) {\n            const cached = this.all[id];\n            if (cached) return cached;\n        }\n\n        const obj: ObjType = new ObjType();\n        this.dat.pos = this.idx[id];\n        obj.id = id;\n        obj.decode(this.dat);\n\n        if (obj.certtemplate !== -1) {\n            obj.genCert();\n        }\n\n        if (!this.memServer && obj.members) {\n            obj.name = \'Members Object\';\n            obj.desc = "Login to a members\' server to use this object.";\n            obj.op = null;\n            obj.iop = null;\n        }\n\n        if (inRange) {\n            if (!this.all) this.all = new Array(this.numDefinitions);\n            this.all[id] = obj;\n        }\n\n        return obj;\n    }',
        ],
    ], 'ObjType.ts');
}

export function slimSceneLiteSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'const DELETED = -1;',
            'const DELETED = -1;\nconst ALL_LAYERS = [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR] as const;',
        ],
        [
            '        for (const layer of [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR]) {\n            const value = this.valueAt(layer, level, x, z);',
            '        for (let i = 0; i < ALL_LAYERS.length; i++) {\n            const value = this.valueAt(ALL_LAYERS[i]!, level, x, z);',
        ],
        [
            '        for (const layer of [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR]) {\n            for (let x = worldX;',
            '        for (let i = 0; i < ALL_LAYERS.length; i++) {\n            const layer = ALL_LAYERS[i]!;\n            for (let x = worldX;',
        ],
        [
            '        const override = this.overlay.get(overlayKey(layer, level, worldX, worldZ));\n        if (override !== undefined) {\n            return override === DELETED ? 0 : override;\n        }',
            '        if (this.overlay.size > 0) {\n            const override = this.overlay.get(overlayKey(layer, level, worldX, worldZ));\n            if (override !== undefined) {\n                return override === DELETED ? 0 : override;\n            }\n        }',
        ],
    ], 'SceneLite.ts');
}

export function slimCollisionMapSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    readonly flags: Int32Array;',
            '    readonly flags: Int32Array;\n    version: number = 0;',
        ],
        [
            '        for (let x: number = 0; x < this.sizeX; x++) {\n            for (let z: number = 0; z < this.sizeZ; z++) {\n                const index: number = CollisionMap.index(x, z);\n                if (x === 0 || z === 0 || x === this.sizeX - 1 || z === this.sizeZ - 1) {\n                    this.flags[index] = CollisionFlag._BOUNDS;\n                } else {\n                    this.flags[index] = CollisionFlag._OPEN;\n                }\n            }\n        }\n    }',
            '        for (let x: number = 0; x < this.sizeX; x++) {\n            for (let z: number = 0; z < this.sizeZ; z++) {\n                const index: number = CollisionMap.index(x, z);\n                if (x === 0 || z === 0 || x === this.sizeX - 1 || z === this.sizeZ - 1) {\n                    this.flags[index] = CollisionFlag._BOUNDS;\n                } else {\n                    this.flags[index] = CollisionFlag._OPEN;\n                }\n            }\n        }\n        this.version = (this.version + 1) | 0;\n    }',
        ],
        [
            '    blockGround(tileX: number, tileZ: number): void {\n        this.flags[CollisionMap.index(tileX - this.startX, tileZ - this.startZ)] |= CollisionFlag.WR_GRND;\n    }\n\n    unblockGround(tileX: number, tileZ: number): void {\n        this.flags[CollisionMap.index(tileX - this.startX, tileZ - this.startZ)] &= ~CollisionFlag.WR_GRND;\n    }',
            '    blockGround(tileX: number, tileZ: number): void {\n        this.flags[CollisionMap.index(tileX - this.startX, tileZ - this.startZ)] |= CollisionFlag.WR_GRND;\n        this.version = (this.version + 1) | 0;\n    }\n\n    unblockGround(tileX: number, tileZ: number): void {\n        this.flags[CollisionMap.index(tileX - this.startX, tileZ - this.startZ)] &= ~CollisionFlag.WR_GRND;\n        this.version = (this.version + 1) | 0;\n    }',
        ],
        [
            '    private addCMap(x: number, z: number, flags: number): void {\n        this.flags[CollisionMap.index(x, z)] |= flags;\n    }\n\n    private remCMap(x: number, z: number, flags: number): void {\n        this.flags[CollisionMap.index(x, z)] &= CollisionFlag._BOUNDS - flags;\n    }',
            '    private addCMap(x: number, z: number, flags: number): void {\n        this.flags[CollisionMap.index(x, z)] |= flags;\n        this.version = (this.version + 1) | 0;\n    }\n\n    private remCMap(x: number, z: number, flags: number): void {\n        this.flags[CollisionMap.index(x, z)] &= CollisionFlag._BOUNDS - flags;\n        this.version = (this.version + 1) | 0;\n    }',
        ],
    ], 'CollisionMap.ts');
}

export function slimStateCollectorSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export class BotStateCollector implements ScanProvider {\n    private client: Client;',
            'const LOC_META_BY_DAT = new WeakMap<object, Map<number, { name: string; optionsWithIndex: LocOption[]; options: string[] } | null>>();\nconst NPC_OPT_BY_DAT = new WeakMap<object, Map<number, { optionsWithIndex: NpcOption[]; options: string[] }>>();\nfunction cachedLocMeta(id: number, applyOre: boolean): { name: string; optionsWithIndex: LocOption[]; options: string[] } | null {\n    const dat = (LocType.dat as unknown as object | null) ?? LocType;\n    let byId = LOC_META_BY_DAT.get(dat);\n    if (!byId) { byId = new Map(); LOC_META_BY_DAT.set(dat, byId); }\n    const cacheKey = applyOre ? id : id + 65536;\n    let hit = byId.get(cacheKey);\n    if (hit !== undefined) return hit;\n    const locType = LocType.list(id);\n    if (!locType.name) {\n        byId.set(cacheKey, null);\n        return null;\n    }\n    const base = applyOre ? byId.get(id + 65536) : byId.get(id);\n    let optionsWithIndex: LocOption[];\n    let options: string[];\n    if (base) {\n        optionsWithIndex = base.optionsWithIndex;\n        options = base.options;\n    } else {\n        optionsWithIndex = [];\n        options = [];\n        if (locType.op) {\n            for (let i = 0; i < locType.op.length; i++) {\n                const op = locType.op[i];\n                if (op) { optionsWithIndex.push({ text: op, opIndex: i + 1 }); options.push(op); }\n            }\n        }\n    }\n    const oreType = applyOre ? ROCK_ID_TO_ORE[id] : undefined;\n    const name = oreType ? `Rocks ${oreType} ore` : locType.name;\n    hit = { name, optionsWithIndex, options };\n    byId.set(cacheKey, hit);\n    return hit;\n}\nfunction cachedNpcOpts(npcType: NpcType): { optionsWithIndex: NpcOption[]; options: string[] } {\n    const dat = (NpcType.dat as unknown as object | null) ?? NpcType;\n    let byId = NPC_OPT_BY_DAT.get(dat);\n    if (!byId) { byId = new Map(); NPC_OPT_BY_DAT.set(dat, byId); }\n    let hit = byId.get(npcType.id);\n    if (hit) return hit;\n    const optionsWithIndex: NpcOption[] = [];\n    const options: string[] = [];\n    if (npcType.op) {\n        for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {\n            const op = npcType.op[opIdx];\n            if (op) { optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); options.push(op); }\n        }\n    }\n    hit = { optionsWithIndex, options };\n    byId.set(npcType.id, hit);\n    return hit;\n}\n\nexport class BotStateCollector implements ScanProvider {\n    private client: Client;',
        ],
        [
            '        return {\n            tick: currentTick,\n            combatTargetTelemetryVersion: 1,\n            revision: this.publicationRevision,\n            player: this.collectPlayerState(currentTick, clientCycle),\n            skills: this.collectSkills(),\n            inventory: this.collectInventory(INVENTORY_INTERFACE_ID),\n            equipment: this.collectInventory(EQUIPMENT_INTERFACE_ID),\n            combatStyle: this.collectCombatStyle(),',
            '        const equipment = this.collectInventory(EQUIPMENT_INTERFACE_ID);\n        return {\n            tick: currentTick,\n            combatTargetTelemetryVersion: 1,\n            revision: this.publicationRevision,\n            player: this.collectPlayerState(currentTick, clientCycle),\n            skills: this.collectSkills(),\n            inventory: this.collectInventory(INVENTORY_INTERFACE_ID),\n            equipment,\n            combatStyle: this.collectCombatStyle(equipment),',
        ],
        [
            '    private collectCombatStyle(): CombatStyleState {',
            '    private collectCombatStyle(precollectedEquipment?: InventoryItem[]): CombatStyleState {',
        ],
        [
            '            const equipment = this.collectInventory(EQUIPMENT_INTERFACE_ID);',
            '            const equipment = precollectedEquipment ?? this.collectInventory(EQUIPMENT_INTERFACE_ID);',
        ],
        [
            '            const optionsWithIndex: NpcOption[] = [];\n            if (npcType.op) {\n                for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {\n                    const op = npcType.op[opIdx];\n                    if (op) {\n                        optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); // opIndex is 1-based\n                    }\n                }\n            }',
            '            const { optionsWithIndex, options } = cachedNpcOpts(npcType);',
        ],
        [
            '                optionsWithIndex,\n                options: optionsWithIndex.map(o => o.text),',
            '                optionsWithIndex,\n                options,',
        ],
        [
            '        // Also an on-demand ScanProvider entry point, so refresh the fill here\n        // too - a door may have opened since the last snapshot.\n        this.reachProbe.invalidate();\n        const locReachable = (tileX: number, tileZ: number, id: number): boolean | undefined => {\n            if (!this.reachProbeReady()) return undefined;\n            return this.reachProbe.canReachLoc(tileX, tileZ, id) ?? undefined;\n        };',
            '        this.reachProbe.invalidate();\n        let probeReady: boolean | undefined;\n        const locReachable = (tileX: number, tileZ: number, id: number): boolean | undefined => {\n            probeReady ??= this.reachProbeReady();\n            if (!probeReady) return undefined;\n            return this.reachProbe.canReachLoc(tileX, tileZ, id) ?? undefined;\n        };',
        ],
        [
            '        // Track seen locations to avoid duplicates (key = `${id}_${x}_${z}`)\n        const seen = new Set<string>();',
            '        const seen = new Set<number>();\n        const tilePart = (x: number, z: number) => (x << 7) | z;',
        ],
        [
            '                    const key = `${locId}_${tileX}_${tileZ}`;\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const locType = LocType.list(locId);\n                            // Include locations that have a name (skip unnamed scenery)\n                            if (locType.name) {\n                                const optionsWithIndex: LocOption[] = [];\n                                if (locType.op) {\n                                    for (let i = 0; i < locType.op.length; i++) {\n                                        const op = locType.op[i];\n                                        if (op) {\n                                            optionsWithIndex.push({ text: op, opIndex: i + 1 }); // opIndex is 1-based\n                                        }\n                                    }\n                                }\n                                const oreType = ROCK_ID_TO_ORE[locId];\n                                const name = oreType ? `Rocks ${oreType} ore` : locType.name;\n                                locs.push({\n                                    id: locId,\n                                    name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex,\n                                    options: optionsWithIndex.map(o => o.text),\n                                    reachable: locReachable(tileX, tileZ, locId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
            '                    const key = locId * 16384 + tilePart(tileX, tileZ);\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const meta = cachedLocMeta(locId, true);\n                            if (meta) {\n                                locs.push({\n                                    id: locId,\n                                    name: meta.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex: meta.optionsWithIndex,\n                                    options: meta.options,\n                                    reachable: locReachable(tileX, tileZ, locId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
        ],
        [
            '                    const key = `wall_${wallId}_${tileX}_${tileZ}`;\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const locType = LocType.list(wallId);\n                            if (locType.name) {\n                                const optionsWithIndex: LocOption[] = [];\n                                if (locType.op) {\n                                    for (let i = 0; i < locType.op.length; i++) {\n                                        const op = locType.op[i];\n                                        if (op) {\n                                            optionsWithIndex.push({ text: op, opIndex: i + 1 });\n                                        }\n                                    }\n                                }\n                                locs.push({\n                                    id: wallId,\n                                    name: locType.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex,\n                                    options: optionsWithIndex.map(o => o.text),\n                                    reachable: locReachable(tileX, tileZ, wallId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
            '                    const key = (32768 + wallId) * 16384 + tilePart(tileX, tileZ);\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const meta = cachedLocMeta(wallId, false);\n                            if (meta) {\n                                locs.push({\n                                    id: wallId,\n                                    name: meta.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex: meta.optionsWithIndex,\n                                    options: meta.options,\n                                    reachable: locReachable(tileX, tileZ, wallId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
        ],
        [
            '                    const key = `decor_${decorId}_${tileX}_${tileZ}`;\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const locType = LocType.list(decorId);\n                            if (locType.name) {\n                                const optionsWithIndex: LocOption[] = [];\n                                if (locType.op) {\n                                    for (let i = 0; i < locType.op.length; i++) {\n                                        const op = locType.op[i];\n                                        if (op) {\n                                            optionsWithIndex.push({ text: op, opIndex: i + 1 });\n                                        }\n                                    }\n                                }\n                                locs.push({\n                                    id: decorId,\n                                    name: locType.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex,\n                                    options: optionsWithIndex.map(o => o.text),\n                                    reachable: locReachable(tileX, tileZ, decorId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
            '                    const key = (65536 + decorId) * 16384 + tilePart(tileX, tileZ);\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const meta = cachedLocMeta(decorId, false);\n                            if (meta) {\n                                locs.push({\n                                    id: decorId,\n                                    name: meta.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex: meta.optionsWithIndex,\n                                    options: meta.options,\n                                    reachable: locReachable(tileX, tileZ, decorId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
        ],
        [
            '                    const key = `gdecor_${groundDecorId}_${tileX}_${tileZ}`;\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const locType = LocType.list(groundDecorId);\n                            if (locType.name) {\n                                const optionsWithIndex: LocOption[] = [];\n                                if (locType.op) {\n                                    for (let i = 0; i < locType.op.length; i++) {\n                                        const op = locType.op[i];\n                                        if (op) {\n                                            optionsWithIndex.push({ text: op, opIndex: i + 1 });\n                                        }\n                                    }\n                                }\n                                locs.push({\n                                    id: groundDecorId,\n                                    name: locType.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex,\n                                    options: optionsWithIndex.map(o => o.text),\n                                    reachable: locReachable(tileX, tileZ, groundDecorId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
            '                    const key = (98304 + groundDecorId) * 16384 + tilePart(tileX, tileZ);\n                    if (!seen.has(key)) {\n                        seen.add(key);\n                        try {\n                            const meta = cachedLocMeta(groundDecorId, false);\n                            if (meta) {\n                                locs.push({\n                                    id: groundDecorId,\n                                    name: meta.name,\n                                    x: baseX + tileX,\n                                    z: baseZ + tileZ,\n                                    level: currentLevel,\n                                    distance,\n                                    optionsWithIndex: meta.optionsWithIndex,\n                                    options: meta.options,\n                                    reachable: locReachable(tileX, tileZ, groundDecorId)\n                                });\n                            }\n                        } catch { /* ignore errors */ }\n                    }',
        ],
    ], 'StateCollector.ts');
}

export function slimLiteClientSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export const MAX_PLAYER_COUNT = 2048;',
            'export const MAX_PLAYER_COUNT = 2048;\nconst SHARED_ENTITY_UPDATE_IDS = new Int32Array(MAX_PLAYER_COUNT);\nconst SHARED_ENTITY_REMOVAL_IDS = new Int32Array(MAX_PLAYER_COUNT);',
        ],
        [
            '    playerIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);',
            '    playerIds: Int32Array = new Int32Array(256);',
        ],
        [
            '    npc: (ClientNpc | null)[] = new TypedArray1d(16384, null);\n    npcIds: Int32Array = new Int32Array(16384);',
            '    npc: (ClientNpc | null)[] = [];\n    npcIds: Int32Array = new Int32Array(512);',
        ],
        [
            '    groundObj: (LinkList<ClientObj> | null)[][][] = new TypedArray3d(BuildArea.LEVELS, BuildArea.SIZE, BuildArea.SIZE, null);',
            '    groundObj: (LinkList<ClientObj> | null)[][][] = [[], [], [], []];',
        ],
        [
            '    var: number[] = [];\n    varServ: number[] = [];',
            '    var: number[] = new Int32Array(2048) as unknown as number[];\n    varServ: number[] = new Int32Array(2048) as unknown as number[];',
        ],
        [
            '    entityUpdateIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);\n    entityRemovalIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);\n    playerAppearanceBuffer: (Packet | null)[] = new TypedArray1d(MAX_PLAYER_COUNT, null);',
            '    entityUpdateIds: Int32Array = SHARED_ENTITY_UPDATE_IDS;\n    entityRemovalIds: Int32Array = SHARED_ENTITY_REMOVAL_IDS;\n    playerAppearanceBuffer: (Packet | null)[] = [];',
        ],
        [
            '        for (let i = 0; i < 5000; i++) {\n            this.var[i] = 0;\n            this.varServ[i] = 0;\n        }',
            '        // Int32Array var/varServ are zero-initialized.',
        ],
        [
            '    /** Advance the frame counter the entity/hitmark code times against. */\n    tickCycle(): void {\n        this.cycle.value++;\n        this.ageAnims();\n    }',
            `    /** Advance the frame counter the entity/hitmark code times against. */
    tickCycle(): void {
        this.cycle.value++;
        this.ageAnims();
    }

    /** Advance \`count\` client cycles in one pass over nearby entities (lockstep batching). */
    tickCycles(count: number): void {
        if (count <= 0) return;
        if (count === 1) {
            this.cycle.value++;
            this.ageAnims();
            return;
        }
        const c0 = this.cycle.value;
        this.cycle.value = c0 + count;
        const animSpeed = Math.ceil(this.tickSpeedMultiplier);
        if (this.localPlayer) this.ageEntityAnimCycles(this.localPlayer, c0, count, animSpeed);
        for (let i = 0; i < this.playerCount; i++) {
            const p = this.players[this.playerIds[i]];
            if (p) this.ageEntityAnimCycles(p, c0, count, animSpeed);
        }
        for (let i = 0; i < this.npcCount; i++) {
            const n = this.npc[this.npcIds[i]];
            if (n) this.ageEntityAnimCycles(n, c0, count, animSpeed);
        }
    }

    private ageEntityAnimCycles(e: ClientEntity, c0: number, count: number, animSpeed: number): void {
        if (e.spotanimId === -1 && e.primaryAnim === -1 && e.primaryAnimDelay <= 0) return;
        if (e.spotanimId !== -1) {
            const firstActive = c0 + 1 >= e.spotanimLastCycle ? 1 : e.spotanimLastCycle - c0;
            if (firstActive <= count) {
                const active = count - firstActive + 1;
                const seq = SpotType.list[e.spotanimId]?.seq;
                if (!seq) {
                    if (e.spotanimFrame < 0) e.spotanimFrame = 0;
                    e.spotanimId = -1;
                } else {
                    for (let k = 0; k < active && e.spotanimId !== -1; k++) {
                        if (e.spotanimFrame < 0) e.spotanimFrame = 0;
                        e.spotanimCycle += animSpeed;
                        while (e.spotanimFrame < seq.numFrames && e.spotanimCycle > seq.getDelay(e.spotanimFrame)) {
                            e.spotanimCycle -= seq.getDelay(e.spotanimFrame);
                            e.spotanimFrame++;
                        }
                        if (e.spotanimFrame >= seq.numFrames) e.spotanimId = -1;
                    }
                }
            }
        }
        if (e.primaryAnim !== -1 || e.primaryAnimDelay > 0) {
            let active = count;
            if (e.primaryAnimDelay > 0) {
                const wait = Math.ceil(e.primaryAnimDelay / animSpeed);
                if (wait >= count) {
                    e.primaryAnimDelay = Math.max(0, e.primaryAnimDelay - count * animSpeed);
                    return;
                }
                e.primaryAnimDelay = 0;
                active = count - wait;
            }
            if (e.primaryAnim !== -1 && active > 0) {
                const seq: SeqType | undefined = SeqType.list[e.primaryAnim];
                if (!seq) {
                    e.primaryAnim = -1;
                } else {
                    for (let k = 0; k < active && e.primaryAnim !== -1; k++) {
                        e.primaryAnimCycle += animSpeed;
                        while (e.primaryAnimFrame < seq.numFrames && e.primaryAnimCycle > seq.getDelay(e.primaryAnimFrame)) {
                            e.primaryAnimCycle -= seq.getDelay(e.primaryAnimFrame);
                            e.primaryAnimFrame++;
                        }
                        if (e.primaryAnimFrame >= seq.numFrames) {
                            e.primaryAnimFrame -= seq.loops;
                            e.primaryAnimLoop++;
                            if (e.primaryAnimLoop >= seq.maxloops || e.primaryAnimFrame < 0 || e.primaryAnimFrame >= seq.numFrames) {
                                e.primaryAnim = -1;
                            }
                        }
                    }
                }
            }
        }
    }`,
        ],
    ], 'LiteClient.ts');
}

export function slimReachSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;',
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;\nconst SHARED_STAMP = new Int32Array(TILES);\nconst SHARED_QUEUE = new Int32Array(TILES);\nlet sharedGeneration = 0;\nlet sharedOwner: ReachProbe | null = null;',
        ],
        [
            '    private readonly stamp = new Int32Array(TILES);\n    private readonly queue = new Int32Array(TILES);\n    private generation = 0;',
            '    private generation = 0;\n    private filledVersion = -1;',
        ],
        [
            '    invalidate(): void {\n        this.valid = false;\n    }',
            '    invalidate(): void {\n        if (typeof (this.filledMap as { version?: unknown } | null)?.version !== "number") {\n            this.valid = false;\n        }\n    }',
        ],
        [
            '        if (this.valid && this.filledMap === map && this.filledX === srcX && this.filledZ === srcZ) {',
            '        const mapVersion = (map as { version?: number }).version;\n        if (this.valid && sharedOwner === this && this.filledMap === map && typeof mapVersion === "number" && this.filledVersion === mapVersion && this.filledX === srcX && this.filledZ === srcZ) {',
        ],
        [
            '        const stamp = this.stamp;\n        const queue = this.queue;\n        const flags = map.flags;\n        const gen = ++this.generation;',
            '        const stamp = SHARED_STAMP;\n        const queue = SHARED_QUEUE;\n        const flags = map.flags;\n        if (sharedGeneration >= 0x7fffffff) { stamp.fill(0); sharedGeneration = 0; }\n        const gen = ++sharedGeneration;\n        this.generation = gen;\n        sharedOwner = this;',
        ],
        [
            '        this.filledMap = map;\n        this.filledX = srcX;\n        this.filledZ = srcZ;\n        this.valid = true;',
            '        this.filledMap = map;\n        this.filledVersion = typeof mapVersion === "number" ? mapVersion : -1;\n        this.filledX = srcX;\n        this.filledZ = srcZ;\n        this.valid = true;',
        ],
        [
            '                if (this.stamp[CollisionMap.index(sx, sz)] !== gen) continue;',
            '                if (SHARED_STAMP[CollisionMap.index(sx, sz)] !== gen) continue;',
        ],
    ], 'reach.ts');
}

export function slimZoneSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '            if (inArea) {\n                if (!c.groundObj[level][x][z]) {\n                    c.groundObj[level][x][z] = new LinkList();\n                }\n                c.groundObj[level][x][z]?.push(new ClientObj(type, count));\n            }',
            '            if (inArea) {\n                const row = (c.groundObj[level][x] ??= new Array(BuildArea.SIZE).fill(null));\n                if (!row[z]) row[z] = new LinkList();\n                row[z]!.push(new ClientObj(type, count));\n            }',
        ],
        [
            '            if (inArea) {\n                const objs = c.groundObj[level][x][z];\n                if (objs) {\n                    for (let obj = objs.head(); obj !== null; obj = objs.next()) {\n                        if (obj.id === (type & 0x7fff)) {\n                            obj.unlink();\n                            break;\n                        }\n                    }\n                    if (objs.head() === null) {\n                        c.groundObj[level][x][z] = null;\n                    }\n                }\n            }',
            '            if (inArea) {\n                const row = c.groundObj[level][x];\n                const objs = row?.[z];\n                if (objs) {\n                    for (let obj = objs.head(); obj !== null; obj = objs.next()) {\n                        if (obj.id === (type & 0x7fff)) {\n                            obj.unlink();\n                            break;\n                        }\n                    }\n                    if (objs.head() === null) {\n                        row![z] = null;\n                    }\n                }\n            }',
        ],
        [
            '            if (inArea) {\n                const objs = c.groundObj[level][x][z];',
            '            if (inArea) {\n                const objs = c.groundObj[level][x]?.[z];',
        ],
        [
            '            if (inArea && pid !== c.selfSlot) {\n                if (!c.groundObj[level][x][z]) {\n                    c.groundObj[level][x][z] = new LinkList();\n                }\n                c.groundObj[level][x][z]?.push(new ClientObj(id, count));\n            }',
            '            if (inArea && pid !== c.selfSlot) {\n                const row = (c.groundObj[level][x] ??= new Array(BuildArea.SIZE).fill(null));\n                if (!row[z]) row[z] = new LinkList();\n                row[z]!.push(new ClientObj(id, count));\n            }',
        ],
    ], 'zone.ts');
}

export function slimIncomingSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '                    if (x >= 0 && z >= 0 && x < BuildArea.SIZE && z < BuildArea.SIZE) {\n                        c.groundObj[c.minusedlevel][x][z] = null;\n                    }',
            '                    if (x >= 0 && z >= 0 && x < BuildArea.SIZE && z < BuildArea.SIZE) {\n                        const row = c.groundObj[c.minusedlevel][x];\n                        if (row) row[z] = null;\n                    }',
        ],
        [
            `    for (let x = startTileX; x !== endTileX; x += dirX) {
        for (let z = startTileZ; z !== endTileZ; z += dirZ) {
            const lastX = x + dx;
            const lastZ = z + dz;
            for (let level = 0; level < BuildArea.LEVELS; level++) {
                if (lastX >= 0 && lastZ >= 0 && lastX < BuildArea.SIZE && lastZ < BuildArea.SIZE) {
                    c.groundObj[level][x][z] = c.groundObj[level][lastX][lastZ];
                } else {
                    c.groundObj[level][x][z] = null;
                }
            }
        }
    }`,
            `    const nextGround: typeof c.groundObj = [[], [], [], []];
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        const srcLevel = c.groundObj[level];
        if (!srcLevel) continue;
        for (let lastX = 0; lastX < srcLevel.length; lastX++) {
            const srcRow = srcLevel[lastX];
            if (!srcRow) continue;
            const x = lastX - dx;
            if (x < 0 || x >= BuildArea.SIZE) continue;
            for (let lastZ = 0; lastZ < srcRow.length; lastZ++) {
                const stack = srcRow[lastZ];
                if (!stack) continue;
                const z = lastZ - dz;
                if (z < 0 || z >= BuildArea.SIZE) continue;
                const dstRow = (nextGround[level][x] ??= new Array(BuildArea.SIZE).fill(null));
                dstRow[z] = stack;
            }
        }
    }
    c.groundObj = nextGround;`,
        ],
    ], 'incoming.ts');
}

export function slimCollisionBuilderSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export function buildCollision(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay?: ReadonlyMap<number, number>): void {\n    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (!maps[level]) {\n            maps[level] = new CollisionMap();\n        }\n        maps[level]!.reset();\n    }',
            `const LOC_LAYERS = [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR] as const;
const STATIC_COLLISION_CACHE = new WeakMap<object, Map<string, CollisionMap[]>>();
const STATIC_COLLISION_MAX = 6;
const ALL_LEVELS_MASK = (1 << BuildArea.LEVELS) - 1;

function getStaticCollision(index: LocIndex, baseX: number, baseZ: number): CollisionMap[] {
    let byOrigin = STATIC_COLLISION_CACHE.get(index as unknown as object);
    if (!byOrigin) {
        byOrigin = new Map();
        STATIC_COLLISION_CACHE.set(index as unknown as object, byOrigin);
    }
    const key = \`\${baseX},\${baseZ}\`;
    const hit = byOrigin.get(key);
    if (hit) {
        byOrigin.delete(key);
        byOrigin.set(key, hit);
        return hit;
    }
    const built: CollisionMap[] = [];
    buildCollisionInto(index, baseX, baseZ, built, undefined, ALL_LEVELS_MASK);
    byOrigin.set(key, built);
    if (byOrigin.size > STATIC_COLLISION_MAX) {
        const oldest = byOrigin.keys().next().value;
        if (oldest !== undefined) byOrigin.delete(oldest);
    }
    return built;
}

export function buildCollision(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay?: ReadonlyMap<number, number>): void {
    const shared = getStaticCollision(index, baseX, baseZ);
    if (!overlay || overlay.size === 0) {
        for (let level = 0; level < BuildArea.LEVELS; level++) maps[level] = shared[level]!;
        return;
    }
    let dirtyMask = 0;
    for (const key of overlay.keys()) {
        let tl = Math.floor(key / 0x10000000) & 0x3;
        const wx = Math.floor(key / 0x4000) & 0x3fff;
        const wz = key & 0x3fff;
        if (wx < baseX || wz < baseZ || wx >= baseX + BuildArea.SIZE || wz >= baseZ + BuildArea.SIZE) continue;
        if ((index.mapFlags(1, wx, wz) & MapFlag.LinkBelow) !== 0) tl--;
        if (tl >= 0) dirtyMask |= 1 << tl;
    }
    if (dirtyMask === 0) {
        for (let level = 0; level < BuildArea.LEVELS; level++) maps[level] = shared[level]!;
        return;
    }
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        if ((dirtyMask & (1 << level)) === 0) {
            maps[level] = shared[level]!;
        } else if (!maps[level] || maps[level] === shared[level]) {
            maps[level] = new CollisionMap();
        }
    }
    buildCollisionInto(index, baseX, baseZ, maps, overlay, dirtyMask);
}

function buildCollisionInto(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay: ReadonlyMap<number, number> | undefined, levelMask: number): void {
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        if ((levelMask & (1 << level)) === 0) continue;
        if (!maps[level]) {
            maps[level] = new CollisionMap();
        }
        maps[level]!.reset();
    }`,
        ],
        [
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        for (let x = 0; x < BuildArea.SIZE; x++) {',
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;\n        for (let x = 0; x < BuildArea.SIZE; x++) {',
        ],
        [
            '                if (trueLevel >= 0) {\n                    maps[trueLevel]?.blockGround(x, z);\n                }',
            '                if (trueLevel >= 0 && (levelMask & (1 << trueLevel)) !== 0) {\n                    maps[trueLevel]?.blockGround(x, z);\n                }',
        ],
        [
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        for (let x = 1; x < BuildArea.SIZE - 1; x++) {',
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;\n        for (let x = 1; x < BuildArea.SIZE - 1; x++) {',
        ],
        [
            '                    if (trueLevel < 0) {\n                        continue;\n                    }',
            '                    if (trueLevel < 0 || (levelMask & (1 << trueLevel)) === 0) {\n                        continue;\n                    }',
        ],
        [
            'for (const layer of [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR]) {',
            'for (let li = 0; li < LOC_LAYERS.length; li++) {\n                    const layer = LOC_LAYERS[li]!;',
        ],
    ], 'CollisionBuilder.ts');
}

export const SLIM_TRANSFORMS: readonly [RegExp, (src: string) => string][] = [
    [/[\\/]webclient[\\/]src[\\/]datastruct[\\/]LruCache\.ts(?:\?.*)?$/, slimLruCacheSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Model\.ts(?:\?.*)?$/, slimModelSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Pix3D\.ts(?:\?.*)?$/, slimPix3dSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]cache\.ts(?:\?.*)?$/, slimCacheSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]IfType\.ts(?:\?.*)?$/, slimIfTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]LocType\.ts(?:\?.*)?$/, slimLocTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]NpcType\.ts(?:\?.*)?$/, slimNpcTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]ObjType\.ts(?:\?.*)?$/, slimObjTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SeqType\.ts(?:\?.*)?$/, slimSeqTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SpotType\.ts(?:\?.*)?$/, slimSpotTypeSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]interfaces\.ts(?:\?.*)?$/, slimInterfacesSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]LiteClient\.ts(?:\?.*)?$/, slimLiteClientSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]SceneLite\.ts(?:\?.*)?$/, slimSceneLiteSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]CollisionMap\.ts(?:\?.*)?$/, slimCollisionMapSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]StateCollector\.ts(?:\?.*)?$/, slimStateCollectorSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]reach\.ts(?:\?.*)?$/, slimReachSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]protocol[\\/]zone\.ts(?:\?.*)?$/, slimZoneSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]protocol[\\/]incoming\.ts(?:\?.*)?$/, slimIncomingSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]CollisionBuilder\.ts(?:\?.*)?$/, slimCollisionBuilderSource],
];

// Install synchronous onLoad transforms before session.ts loads webclient modules.
// Uses readFileSync (never Bun.file().text()) so loading never wakes Bun's async IO threadpool on Windows.
export function installHeadlessClientSlim(): void {
    if (slimPluginInstalled) return;
    slimPluginInstalled = true;
    plugin({
        name: 'rs-headless-client-slim',
        setup(build) {
            for (const [filter, transform] of SLIM_TRANSFORMS) {
                build.onLoad({ filter }, args => {
                    try {
                        const file = args.path.split('?')[0]!;
                        const normalized = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
                        const contents = transform(normalized);
                        if (contents === normalized) {
                            console.warn(`HEADLESS_SLIM_NOOP ${JSON.stringify({ file })}`);
                        }
                        return { contents, loader: 'ts' };
                    } catch (err) {
                        console.warn(`HEADLESS_SLIM_ERROR ${JSON.stringify({ path: args.path, error: String(err) })}`);
                        return undefined;
                    }
                });
            }
        },
    });
}

// Fallback runtime trim for cases where vendor modules were imported before installHeadlessClientSlim ran.
export async function trimHeadlessClientCaches(): Promise<void> {
    if (typeof globalThis.document === 'undefined') return;
    try {
        const [ifMod, modelMod, pixMod, floMod, idkMod, varpMod, seqMod, spotMod] = await Promise.all([
            import(vendor('server/webclient/src/config/IfType.ts')),
            import(vendor('server/webclient/src/dash3d/Model.ts')),
            import(vendor('server/webclient/src/dash3d/Pix3D.ts')),
            import(vendor('server/webclient/src/config/FloType.ts')),
            import(vendor('server/webclient/src/config/IdkType.ts')),
            import(vendor('server/webclient/src/config/VarpType.ts')),
            import(vendor('server/webclient/src/config/SeqType.ts')),
            import(vendor('server/webclient/src/config/SpotType.ts')),
        ]);
        const IfType = ifMod.default as { list?: any[]; spriteCache?: unknown } | undefined;
        const Model = modelMod.default as Record<string, any> | undefined;
        const Pix3D = pixMod.default as Record<string, any> | undefined;
        if (Model) {
            if (Model.tmpDepthFaces?.length) Model.tmpDepthFaces = [];
            if (Model.tmpPriorityFaces?.length) Model.tmpPriorityFaces = [];
            if (Model.faceClippedX?.length) Model.faceClippedX = [];
            if (Model.faceNearClipped?.length) Model.faceNearClipped = [];
            for (const key of ['vertexScreenX', 'vertexScreenY', 'vertexScreenZ', 'vertexViewSpaceX', 'vertexViewSpaceY', 'vertexViewSpaceZ', 'tmpVertexX', 'tmpVertexY', 'tmpVertexZ', 'tmpDepthFaceCount', 'tmpPriorityFaceCount', 'tmpPriority10FaceDepth', 'tmpPriority11FaceDepth', 'tmpPriorityDepthSum', 'tempFTran']) {
                if (Model[key]?.length) Model[key] = new Int32Array(0);
            }
        }
        if (Pix3D) {
            for (const key of ['colourTable', 'divTable', 'divTable2', 'sinTable', 'cosTable']) {
                if (Pix3D[key]?.length) Pix3D[key] = new Int32Array(0);
            }
        }
        const FloType = floMod.default as { list?: unknown[] } | undefined;
        const IdkType = idkMod.default as { list?: unknown[] } | undefined;
        const VarpType = varpMod.default as { list?: unknown[] } | undefined;
        if (FloType?.list?.length) FloType.list = [];
        if (IdkType?.list?.length) IdkType.list = [];
        if (VarpType?.list?.length) VarpType.list = [];
        const SeqType = seqMod.default as { list?: any[] } | undefined;
        if (Array.isArray(SeqType?.list)) {
            for (let i = 0; i < SeqType.list.length; i++) {
                const seq = SeqType.list[i];
                if (!seq) continue;
                seq.frames = null;
                seq.iframes = null;
                seq.walkmerge = null;
            }
        }
        const SpotType = spotMod.default as { list?: any[] } | undefined;
        if (Array.isArray(SpotType?.list)) {
            for (let i = 0; i < SpotType.list.length; i++) {
                const sp = SpotType.list[i];
                if (!sp) continue;
                sp.recol_s = null;
                sp.recol_d = null;
            }
        }
        if (IfType) {
            IfType.spriteCache = null;
            const list = IfType.list;
            if (Array.isArray(list) && !trimmedIfLists.has(list)) {
                trimmedIfLists.add(list);
                const internMap = new Map<string, string>();
                const internStr = (s: unknown): unknown => {
                    if (typeof s !== 'string') return s;
                    if (s.length === 0) return '';
                    let hit = internMap.get(s);
                    if (hit === undefined) { internMap.set(s, s); hit = s; }
                    return hit;
                };
                for (let i = 0; i < list.length; i++) {
                    const com = list[i];
                    if (!com) continue;
                    com.childX = null;
                    com.childY = null;
                    com.invBackgroundX = null;
                    com.invBackgroundY = null;
                    com.invBackground = null;
                    if ('text2' in com) com.text2 = null;
                    if ('targetBase' in com) com.targetBase = null;
                    if ('targetVerb' in com) com.targetVerb = null;
                    if (typeof com.text === 'string') com.text = internStr(com.text);
                    if (typeof com.buttonText === 'string') com.buttonText = internStr(com.buttonText);
                    if (Array.isArray(com.iop)) {
                        for (let j = 0; j < com.iop.length; j++) com.iop[j] = internStr(com.iop[j]);
                    }
                }
                internMap.clear();
            }
        }
    } catch { /* optional memory trim when vendor modules are absent in unit doubles */ }
}

// Release heavy per-session LiteClient arrays after session stop while preserving fields status/settle still read
// (`ingame`, `varServ`, `membersAccount`, `mainOverlayId`, `interfaces`).
export function releaseSessionClient(client: unknown): void {
    const c = client as Record<string, any> | null | undefined;
    if (!c || typeof c !== 'object') return;
    if (Array.isArray(c.groundObj)) c.groundObj = [[], [], [], []];
    if (Array.isArray(c.collision)) c.collision.fill(null);
    if (Array.isArray(c.npc)) c.npc.length = 0;
    if (Array.isArray(c.players)) c.players.length = 0;
    if (Array.isArray(c.playerAppearanceBuffer)) c.playerAppearanceBuffer.length = 0;
    if (Array.isArray(c.dialogHistory)) c.dialogHistory.length = 0;
    if ('collector' in c) c.collector = null;
    if ('executor' in c) c.executor = null;
}
