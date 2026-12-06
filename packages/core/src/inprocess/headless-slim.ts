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
            `        return {
            ...baseState,
            dialog: {
                ...baseState.dialog,
                isOpen: this.isDialogOpen(),
                options: dialogOptions,
                isWaiting: this.isWaitingForDialog(),
                allComponents: allDialogComponents
            },
            interface: {
                isOpen: this.isViewportInterfaceOpen(),
                interfaceId: this.getViewportInterface(),
                options: interfaceOptions,
                debugInfo: this.isViewportInterfaceOpen() ? this.getInterfaceDebugInfo(this.getViewportInterface()) : []
            },
            modalOpen: this.isModalOpen(),
            modalInterface: this.getModalInterface()
        };`,
            `        const out = baseState as BotWorldState;
        out.dialog = {
            ...baseState.dialog,
            isOpen: this.isDialogOpen(),
            options: dialogOptions,
            isWaiting: this.isWaitingForDialog(),
            allComponents: allDialogComponents
        };
        out.interface = {
            isOpen: this.isViewportInterfaceOpen(),
            interfaceId: this.getViewportInterface(),
            options: interfaceOptions,
            debugInfo: this.isViewportInterfaceOpen() ? this.getInterfaceDebugInfo(this.getViewportInterface()) : []
        };
        out.modalOpen = this.isModalOpen();
        out.modalInterface = this.getModalInterface();
        return out;`,
        ],
    ], 'LiteClient.ts');
}

export function slimReachSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;',
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;\nconst SHARED_QUEUE = new Int32Array(TILES);',
        ],
        [
            '    private readonly stamp = new Int32Array(TILES);\n    private readonly queue = new Int32Array(TILES);\n    private generation = 0;',
            '    private stamp: Int32Array | null = null;\n    private generation = 0;',
        ],
        [
            `    canReachEntity(routeX: number, routeZ: number, size: number): boolean {
        return this.canReach(entityRule(routeX, routeZ, size));
    }

    canReachTile(sceneX: number, sceneZ: number): boolean {
        return this.canReach(tileRule(sceneX, sceneZ));
    }

    /** Returns null when the loc's (shape, angle) can't be recovered from the scene. */
    canReachLoc(sceneX: number, sceneZ: number, locId: number): boolean | null {
        const info = this.client.locSceneInfo?.(sceneX, sceneZ, locId);
        if (!info) {
            return null;
        }
        return this.canReach(locRule(sceneX, sceneZ, locId, info.shape, info.angle));
    }`,
            `    canReachEntity(routeX: number, routeZ: number, size: number): boolean {
        const map = this.fill();
        if (!map) return false;
        const n = size > 0 ? size : 1;
        return this.testCoords(map, routeX, routeZ, n, n, 0, 0, 0);
    }

    canReachTile(sceneX: number, sceneZ: number): boolean {
        const map = this.fill();
        if (!map) return false;
        return this.testCoords(map, sceneX, sceneZ, 0, 0, 0, 0, 0);
    }

    /** Returns null when the loc's (shape, angle) can't be recovered from the scene. */
    canReachLoc(sceneX: number, sceneZ: number, locId: number): boolean | null {
        const info = this.client.locSceneInfo?.(sceneX, sceneZ, locId);
        if (!info) {
            return null;
        }
        return this.canReachLocShape(sceneX, sceneZ, locId, info.shape, info.angle);
    }

    canReachLocShape(sceneX: number, sceneZ: number, locId: number, shape: number, angle: number): boolean {
        const map = this.fill();
        if (!map) return false;
        if (shape === LocShape.CENTREPIECE_STRAIGHT || shape === LocShape.CENTREPIECE_DIAGONAL || shape === LocShape.GROUND_DECOR) {
            const loc = LocType.list(locId);
            const flat = angle === LocAngle.WEST || angle === LocAngle.EAST;
            const width = flat ? loc.width : loc.length;
            const length = flat ? loc.length : loc.width;
            let forceapproach = loc.forceapproach;
            if (angle !== 0) {
                forceapproach = ((forceapproach << angle) & 0xf) + (forceapproach >> (4 - angle));
            }
            return this.testCoords(map, sceneX, sceneZ, width, length, 0, 0, forceapproach);
        }
        return this.testCoords(map, sceneX, sceneZ, 0, 0, angle, shape + 1, 0);
    }`,
        ],
        [
            '        if (this.valid && version !== undefined && this.filledMap === map && this.filledVersion === version && this.filledX === srcX && this.filledZ === srcZ) {\n            return map;\n        }',
            '        if (this.valid && this.stamp !== null && version !== undefined && this.filledMap === map && this.filledVersion === version) {\n            if (this.filledX === srcX && this.filledZ === srcZ) {\n                return map;\n            }\n            const flags = map.flags;\n            if ((flags[this.filledX * SIZE + this.filledZ] & CollisionFlag.SQ_BLOCKED) === 0\n                && (flags[srcX * SIZE + srcZ] & CollisionFlag.SQ_BLOCKED) === 0\n                && this.stamp[srcX * SIZE + srcZ] === this.generation) {\n                this.filledX = srcX;\n                this.filledZ = srcZ;\n                return map;\n            }\n        }',
        ],
        [
            '        const stamp = this.stamp;\n        const queue = this.queue;\n        const flags = map.flags;\n        const gen = ++this.generation;',
            '        const stamp = (this.stamp ??= new Int32Array(TILES));\n        const queue = SHARED_QUEUE;\n        const flags = map.flags;\n        if (this.generation >= 0x7fffffff) { stamp.fill(0); this.generation = 0; }\n        const gen = ++this.generation;',
        ],
        [
            `    private test(map: CollisionMap, rule: ReachRule): boolean {
        const { dx, dz, locWidth, locLength, locAngle, locShape, forceapproach } = rule;
        const gen = this.generation;

        // A 0x0 footprint (ground items) still needs the destination tile itself
        // considered, which is what the \`sx === dx && sz === dz\` arm below does.
        const spanX = locWidth > 0 ? locWidth : 1;
        const spanZ = locLength > 0 ? locLength : 1;

        for (let sx = dx - 1; sx <= dx + spanX; sx++) {
            if (sx < 0 || sx >= SIZE) continue;

            for (let sz = dz - 1; sz <= dz + spanZ; sz++) {
                if (sz < 0 || sz >= SIZE) continue;
                if (this.stamp[CollisionMap.index(sx, sz)] !== gen) continue;`,
            `    private test(map: CollisionMap, rule: ReachRule): boolean {
        return this.testCoords(map, rule.dx, rule.dz, rule.locWidth, rule.locLength, rule.locAngle, rule.locShape, rule.forceapproach);
    }

    private testCoords(map: CollisionMap, dx: number, dz: number, locWidth: number, locLength: number, locAngle: number, locShape: number, forceapproach: number): boolean {
        const stamp = this.stamp;
        if (!stamp) return false;
        const gen = this.generation;
        const spanX = locWidth > 0 ? locWidth : 1;
        const spanZ = locLength > 0 ? locLength : 1;

        for (let sx = dx - 1; sx <= dx + spanX; sx++) {
            if (sx < 0 || sx >= SIZE) continue;
            const rowBase = sx * SIZE;

            for (let sz = dz - 1; sz <= dz + spanZ; sz++) {
                if (sz < 0 || sz >= SIZE) continue;
                if (stamp[rowBase + sz] !== gen) continue;`,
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

export function slimLocIndexSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    lookup(layer: LocLayer, level: number, worldX: number, worldZ: number): number {\n        return this.lookupSection(layer, level, worldX, worldZ);\n    }',
            `    lookup(layer: LocLayer, level: number, worldX: number, worldZ: number): number {
        return this.lookupSection(layer, level, worldX, worldZ);
    }

    getChunk(layer: LocLayer, level: number, cx: number, cz: number): Int32Array | null | undefined {
        if (!this.lastChunkKey) return undefined;
        const l = level & 0x3;
        const cxi = cx & 0xff;
        const czi = cz & 0xff;
        const ck = (layer << 18) | (l << 16) | (cxi << 8) | czi;
        if (this.lastChunkKey[layer] === ck) {
            return this.lastChunk[layer]!;
        }
        const chunk = this.loadChunk(layer, l, cxi, czi, ck);
        this.lastChunkKey[layer] = ck;
        this.lastChunk[layer] = chunk;
        return chunk;
    }`,
        ],
    ], 'LocIndex.ts');
}

export function slimSceneLiteSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    collisionDirty = false;',
            '    collisionDirty = false;\n    version = 0;',
        ],
        [
            '    setBase(baseX: number, baseZ: number): void {\n        this.baseX = baseX;\n        this.baseZ = baseZ;',
            '    setBase(baseX: number, baseZ: number): void {\n        this.baseX = baseX;\n        this.baseZ = baseZ;\n        this.version = (this.version + 1) | 0;',
        ],
        [
            '        return null;\n    }\n\n    // --------------------------------------------------------- zone mutations',
            `        return null;
    }

    rawAt(layer: LocLayer, level: number, sceneX: number, sceneZ: number): number {
        return this.valueAt(layer, level, sceneX, sceneZ);
    }

    hasChunks(): boolean {
        return Boolean(((this.index as any).lastChunkKey || (this.index as any)._hasChunks) && typeof (this.index as any).getChunk === 'function');
    }

    chunkAt(layer: LocLayer, level: number, cx: number, cz: number): Int32Array | null {
        return (this.index as any).getChunk(layer, level, cx, cz);
    }

    hasOverlay(): boolean {
        return this.overlay.size > 0;
    }

    overlayRawAt(layer: LocLayer, level: number, worldX: number, worldZ: number): number | undefined {
        return this.overlay.get(overlayKey(layer, level, worldX, worldZ));
    }

    // --------------------------------------------------------- zone mutations`,
        ],
        [
            '        this.overlay.set(overlayKey(layer, level, worldX, worldZ), (locId << 7) | ((shape & 0x1f) << 2) | (angle & 0x3));\n        this.collisionDirty = true;',
            '        this.overlay.set(overlayKey(layer, level, worldX, worldZ), (locId << 7) | ((shape & 0x1f) << 2) | (angle & 0x3));\n        this.collisionDirty = true;\n        this.version = (this.version + 1) | 0;',
        ],
        [
            '        this.overlay.set(overlayKey(layerOf(shape), level, worldX, worldZ), DELETED);\n        this.collisionDirty = true;',
            '        this.overlay.set(overlayKey(layerOf(shape), level, worldX, worldZ), DELETED);\n        this.collisionDirty = true;\n        this.version = (this.version + 1) | 0;',
        ],
        [
            '        if (removed) {\n            this.collisionDirty = true;\n        }',
            '        if (removed) {\n            this.collisionDirty = true;\n            this.version = (this.version + 1) | 0;\n        }',
        ],
    ], 'SceneLite.ts');
}

export function slimStateCollectorSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export class BotStateCollector implements ScanProvider {',
            `type CachedLocMeta = { name: string; rockName: string; optionsWithIndex: LocOption[]; options: string[] };
type CachedObjMeta = { name: string; optionsWithIndex: InventoryItemOption[] };
type CachedNpcMeta = { optionsWithIndex: NpcOption[]; options: string[] };
const LOC_META_CACHE = new WeakMap<object, CachedLocMeta | null>();
const OBJ_META_CACHE = new WeakMap<object, CachedObjMeta>();
const NPC_OP_CACHE = new WeakMap<object, CachedNpcMeta>();
const RAW_SCAN_LAYERS = [2, 0, 1, 3] as const;

function getLocMeta(locType: any, locId: number): CachedLocMeta | null {
    let hit = LOC_META_CACHE.get(locType);
    if (hit !== undefined) return hit;
    if (!locType.name) {
        LOC_META_CACHE.set(locType, null);
        return null;
    }
    const optionsWithIndex: LocOption[] = [];
    const options: string[] = [];
    if (locType.op) {
        for (let i = 0; i < locType.op.length; i++) {
            const op = locType.op[i];
            if (op) {
                optionsWithIndex.push({ text: op, opIndex: i + 1 });
                options.push(op);
            }
        }
    }
    const oreType = ROCK_ID_TO_ORE[locId];
    hit = { name: locType.name, rockName: oreType ? \`Rocks \${oreType} ore\` : locType.name, optionsWithIndex, options };
    LOC_META_CACHE.set(locType, hit);
    return hit;
}

function getObjMeta(obj: any): CachedObjMeta {
    let hit = OBJ_META_CACHE.get(obj);
    if (hit !== undefined) return hit;
    const optionsWithIndex: InventoryItemOption[] = [];
    if (obj.iop) {
        for (let opIdx = 0; opIdx < obj.iop.length; opIdx++) {
            const op = obj.iop[opIdx];
            if (op) optionsWithIndex.push({ text: op, opIndex: opIdx + 1 });
        }
    }
    hit = { name: obj.name || 'Unknown', optionsWithIndex };
    OBJ_META_CACHE.set(obj, hit);
    return hit;
}

function getNpcOpMeta(npcType: any): CachedNpcMeta {
    let hit = NPC_OP_CACHE.get(npcType);
    if (hit !== undefined) return hit;
    const optionsWithIndex: NpcOption[] = [];
    const options: string[] = [];
    if (npcType.op) {
        for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {
            const op = npcType.op[opIdx];
            if (op) {
                optionsWithIndex.push({ text: op, opIndex: opIdx + 1 });
                options.push(op);
            }
        }
    }
    hit = { optionsWithIndex, options };
    NPC_OP_CACHE.set(npcType, hit);
    return hit;
}

export class BotStateCollector implements ScanProvider {`,
        ],
        [
            '    private reachabilityEnabled = true;',
            `    private reachabilityEnabled = true;
    private _locCacheWorld: unknown = null;
    private _locCacheWorldVer = -1;
    private _locCacheBaseX = 0;
    private _locCacheBaseZ = 0;
    private _locCacheLevel = -1;
    private _locCacheTileX = -1;
    private _locCacheTileZ = -1;
    private _locCacheProbeReady = false;
    private _locCacheMap: unknown = null;
    private _locCacheMapVer = -1;
    private _locCache: NearbyLoc[] | null = null;
    private _chatSeq = -1;
    private _chatOwn = '';
    private _chatPub = false;
    private _chatMsgs: GameMessage[] = [];
    private _dlgLen = -1;
    private _dlgLast: unknown = null;
    private _dlgPub = false;
    private _dlgCache: Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> = [];
    private _styleTab = -999;
    private _styleWeapon = '';
    private _styleRaw = -999;
    private _styleCache: CombatStyleState | null = null;
    private _skLvl = new Int32Array(21).fill(-1);
    private _skBase = new Int32Array(21).fill(-1);
    private _skXp = new Int32Array(21).fill(-1);
    private _skillsCache: SkillState[] | null = null;
    private _prayPts = -1;
    private _prayLvl = -1;
    private _prayMask = -1;
    private _prayerCache: PrayerState | null = null;
    private _invSnaps = new Map<number, { ids: Int32Array; counts: Int32Array; items: InventoryItem[] }>();`,
        ],
        [
            `        return {
            tick: currentTick,
            combatTargetTelemetryVersion: 1,
            revision: this.publicationRevision,
            player: this.collectPlayerState(currentTick, clientCycle),
            skills: this.collectSkills(),
            inventory: this.collectInventory(INVENTORY_INTERFACE_ID),
            equipment,
            combatStyle: this.collectCombatStyle(equipment),
            nearbyNpcs: this.collectNearbyNpcs(clientCycle),
            nearbyPlayers: this.collectNearbyPlayers(clientCycle),
            nearbyLocs: this.collectNearbyLocs(),
            groundItems: this.collectGroundItems(),
            gameMessages: this.collectGameMessages(currentTick, publish),
            recentDialogs: this.collectRecentDialogs(currentTick, publish),
            menuActions: this.collectMenuActions(),
            shop: this.collectShopState(),
            bank: this.collectBankState(),
            trade: this.collectTradeState(),
            ge: collectGEState(IfType.list, c.mainModalId ?? -1),
            inGame: c.ingame || false,
            combatEvents: [...this.combatEvents], // Return copy of events
            dialog: this.collectDialogState(),
            interface: this.collectInterfaceState(),
            modalOpen: (c.mainModalId ?? -1) !== -1,
            modalInterface: c.mainModalId ?? -1,
            prayers: this.collectPrayerState(),
            // These policy-critical settings are ordinary server varps. Keep
            // them explicit rather than making controllers infer state from a
            // head icon or blindly click a control that might already be set.
            isSkulled: (c.var?.[78] ?? 0) > 0,
            autoRetaliateEnabled: (c.var?.[172] ?? 1) === 0,
            opFeedback: this.collectOpFeedback(currentTick)
        };`,
            `        const state: BotState = {
            tick: currentTick,
            combatTargetTelemetryVersion: 1,
            revision: this.publicationRevision,
            player: this.collectPlayerState(currentTick, clientCycle),
            skills: this.collectSkills(),
            inventory: this.collectInventory(INVENTORY_INTERFACE_ID),
            equipment,
            combatStyle: this.collectCombatStyle(equipment),
            nearbyNpcs: this.collectNearbyNpcs(clientCycle),
            nearbyPlayers: this.collectNearbyPlayers(clientCycle),
            nearbyLocs: null as unknown as NearbyLoc[],
            groundItems: this.collectGroundItems(),
            gameMessages: this.collectGameMessages(currentTick, publish),
            recentDialogs: this.collectRecentDialogs(currentTick, publish),
            menuActions: this.collectMenuActions(),
            shop: this.collectShopState(),
            bank: this.collectBankState(),
            trade: this.collectTradeState(),
            ge: collectGEState(IfType.list, c.mainModalId ?? -1),
            inGame: c.ingame || false,
            combatEvents: [...this.combatEvents],
            dialog: this.collectDialogState(),
            interface: this.collectInterfaceState(),
            modalOpen: (c.mainModalId ?? -1) !== -1,
            modalInterface: c.mainModalId ?? -1,
            prayers: this.collectPrayerState(),
            isSkulled: (c.var?.[78] ?? 0) > 0,
            autoRetaliateEnabled: (c.var?.[172] ?? 1) === 0,
            opFeedback: this.collectOpFeedback(currentTick)
        };
        let locsMaterialized: NearbyLoc[] | null = null;
        Object.defineProperty(state, 'nearbyLocs', {
            enumerable: true,
            configurable: true,
            get: () => {
                if (locsMaterialized === null) {
                    locsMaterialized = this.collectNearbyLocs();
                    Object.defineProperty(state, 'nearbyLocs', {
                        value: locsMaterialized,
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });
                }
                return locsMaterialized;
            },
            set: (value: NearbyLoc[]) => {
                locsMaterialized = value;
                Object.defineProperty(state, 'nearbyLocs', {
                    value,
                    enumerable: true,
                    writable: true,
                    configurable: true,
                });
            },
        });
        return state;`,
        ],
        [
            `    private collectPrayerState(): PrayerState {
        const c = this.client as any;
        const defaultState: PrayerState = {
            activePrayers: new Array(15).fill(false),
            prayerPoints: 0,
            prayerLevel: 0
        };

        try {
            // Get prayer skill info (Prayer is skill index 5)
            const prayerSkillIndex = SKILL_NAMES.indexOf('Prayer');
            if (prayerSkillIndex >= 0) {
                const skillLevel = c.statEffectiveLevel || [];
                const skillBaseLevel = c.statBaseLevel || [];
                defaultState.prayerPoints = skillLevel[prayerSkillIndex] || 0;
                defaultState.prayerLevel = skillBaseLevel[prayerSkillIndex] || 0;
            }

            // Discover prayer components and read varp states
            const map = this.buildPrayerComponentMap();
            if (!map) return defaultState;

            const varps = c.var || [];
            for (let i = 0; i < map.varpIds.length; i++) {
                defaultState.activePrayers[i] = varps[map.varpIds[i]] === 1;
            }
        } catch { /* ignore errors */ }

        return defaultState;
    }`,
            `    private collectPrayerState(): PrayerState {
        const c = this.client as any;
        let prayerPoints = 0;
        let prayerLevel = 0;
        let mask = 0;
        try {
            const skillLevel = c.statEffectiveLevel || [];
            const skillBaseLevel = c.statBaseLevel || [];
            prayerPoints = skillLevel[5] || 0;
            prayerLevel = skillBaseLevel[5] || 0;
            const map = this.buildPrayerComponentMap();
            if (map) {
                const varps = c.var || [];
                for (let i = 0; i < map.varpIds.length; i++) {
                    if (varps[map.varpIds[i]] === 1) mask |= (1 << i);
                }
            }
        } catch { /* ignore errors */ }
        if (this._prayerCache && this._prayPts === prayerPoints && this._prayLvl === prayerLevel && this._prayMask === mask) {
            return this._prayerCache;
        }
        const activePrayers = new Array<boolean>(15);
        for (let i = 0; i < 15; i++) activePrayers[i] = (mask & (1 << i)) !== 0;
        const result: PrayerState = { activePrayers, prayerPoints, prayerLevel };
        this._prayPts = prayerPoints;
        this._prayLvl = prayerLevel;
        this._prayMask = mask;
        this._prayerCache = result;
        return result;
    }`,
        ],
        [
            `        // Prune old events
        this.combatEvents = this.combatEvents.filter(
            e => currentTick - e.tick < BotStateCollector.EVENT_EXPIRY_TICKS
        );`,
            `        if (this.combatEvents.length > 0) {
            this.combatEvents = this.combatEvents.filter(
                e => currentTick - e.tick < BotStateCollector.EVENT_EXPIRY_TICKS
            );
        }`,
        ],
        [
            `    private collectSkills(): SkillState[] {
        const c = this.client as any;
        const skills: SkillState[] = [];

        const skillLevel = c.statEffectiveLevel || [];
        const skillBaseLevel = c.statBaseLevel || [];
        const skillExperience = c.statXP || [];

        for (let i = 0; i < SKILL_NAMES.length; i++) {
            skills.push({
                name: SKILL_NAMES[i],
                level: skillLevel[i] || 0,
                baseLevel: skillBaseLevel[i] || 0,
                experience: skillExperience[i] || 0
            });
        }

        return skills;
    }`,
            `    private collectSkills(): SkillState[] {
        const c = this.client as any;
        const skillLevel = c.statEffectiveLevel || [];
        const skillBaseLevel = c.statBaseLevel || [];
        const skillExperience = c.statXP || [];
        const n = SKILL_NAMES.length;
        if (this._skillsCache !== null && this._skillsCache.length === n) {
            let same = true;
            for (let i = 0; i < n; i++) {
                if ((skillLevel[i] || 0) !== this._skLvl[i] || (skillBaseLevel[i] || 0) !== this._skBase[i] || (skillExperience[i] || 0) !== this._skXp[i]) {
                    same = false;
                    break;
                }
            }
            if (same) return this._skillsCache.slice();
        }
        const skills: SkillState[] = new Array(n);
        if (this._skLvl.length < n) {
            this._skLvl = new Int32Array(n);
            this._skBase = new Int32Array(n);
            this._skXp = new Int32Array(n);
        }
        for (let i = 0; i < n; i++) {
            const level = skillLevel[i] || 0;
            const baseLevel = skillBaseLevel[i] || 0;
            const experience = skillExperience[i] || 0;
            this._skLvl[i] = level;
            this._skBase[i] = baseLevel;
            this._skXp[i] = experience;
            skills[i] = { name: SKILL_NAMES[i], level, baseLevel, experience };
        }
        this._skillsCache = skills;
        return skills.slice();
    }`,
        ],
        [
            `    private collectRecentDialogs(currentTick: number, publish: boolean): Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> {
        if (typeof this.client.getDialogHistory !== 'function') return [];

        const activeKeys = new Set<string>();
        const dialogs = this.client.getDialogHistory().map(entry => {`,
            `    private collectRecentDialogs(currentTick: number, publish: boolean): Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> {
        if (typeof this.client.getDialogHistory !== 'function') return [];
        const rawHistory = this.client.getDialogHistory();
        const rawLen = rawHistory.length;
        const rawLast = rawLen > 0 ? rawHistory[rawLen - 1] : null;
        if (rawLen === this._dlgLen && rawLast === this._dlgLast && (!publish || this._dlgPub)) {
            return this._dlgCache.slice();
        }
        const activeKeys = new Set<string>();
        const dialogs = rawHistory.map(entry => {`,
        ],
        [
            `        for (const key of this.dialogObservations.keys()) {
            if (!activeKeys.has(key)) this.dialogObservations.delete(key);
        }
        return dialogs;`,
            `        for (const key of this.dialogObservations.keys()) {
            if (!activeKeys.has(key)) this.dialogObservations.delete(key);
        }
        this._dlgLen = rawLen;
        this._dlgLast = rawLast;
        this._dlgPub = publish;
        this._dlgCache = dialogs;
        return dialogs.slice();`,
        ],
        [
            `        // Clean up tracking for NPCs no longer nearby
        const activeNpcIndices = new Set<number>();
        for (let i = 0; i < npcCount; i++) {
            activeNpcIndices.add(npcIds[i]);
        }
        for (const npcIndex of this.lastNpcDamageCycles.keys()) {
            if (!activeNpcIndices.has(npcIndex)) {
                this.lastNpcDamageCycles.delete(npcIndex);
                this.lastNpcCombatTicks.delete(npcIndex);
            }
        }

        // ...and for players who left the scene
        const activePlayerIndices = new Set<number>();
        for (let i = 0; i < playerCount; i++) {
            activePlayerIndices.add(playerIds[i]);
        }
        for (const otherIndex of this.lastOtherPlayerDamageCycles.keys()) {
            if (!activePlayerIndices.has(otherIndex)) {
                this.lastOtherPlayerDamageCycles.delete(otherIndex);
            }
        }`,
            `        if (this.lastNpcDamageCycles.size > 0) {
            const activeNpcIndices = new Set<number>();
            for (let i = 0; i < npcCount; i++) {
                activeNpcIndices.add(npcIds[i]);
            }
            for (const npcIndex of this.lastNpcDamageCycles.keys()) {
                if (!activeNpcIndices.has(npcIndex)) {
                    this.lastNpcDamageCycles.delete(npcIndex);
                    this.lastNpcCombatTicks.delete(npcIndex);
                }
            }
        }

        if (this.lastOtherPlayerDamageCycles.size > 0) {
            const activePlayerIndices = new Set<number>();
            for (let i = 0; i < playerCount; i++) {
                activePlayerIndices.add(playerIds[i]);
            }
            for (const otherIndex of this.lastOtherPlayerDamageCycles.keys()) {
                if (!activePlayerIndices.has(otherIndex)) {
                    this.lastOtherPlayerDamageCycles.delete(otherIndex);
                }
            }
        }`,
        ],
        [
            `            const equipment = collectedEquipment ?? this.collectInventory(EQUIPMENT_INTERFACE_ID);
            const weapon = equipment.find(item => item.slot === 3); // Slot 3 is right hand (weapon)
            const weaponName = weapon?.name || 'Unarmed';

            let styles: CombatStyleOption[];`,
            `            const equipment = collectedEquipment ?? this.collectInventory(EQUIPMENT_INTERFACE_ID);
            const weapon = equipment.find(item => item.slot === 3);
            const weaponName = weapon?.name || 'Unarmed';
            const _styleVarps = c.var ?? [];
            const rawStyleVal = _styleVarps[BotStateCollector.VARP_COM_MODE];
            const rawStyleKey = typeof rawStyleVal === 'number' && rawStyleVal >= 0 ? rawStyleVal : 0;
            if (table && this._styleCache && this._styleTab === tabInterfaceId && this._styleWeapon === weaponName && this._styleRaw === rawStyleKey) {
                return this._styleCache;
            }

            let styles: CombatStyleOption[];`,
        ],
        [
            `            return {
                currentStyle,
                weaponName,
                styles,
                tabInterfaceId,
                known: Boolean(table)
            };`,
            `            const result: CombatStyleState = {
                currentStyle,
                weaponName,
                styles,
                tabInterfaceId,
                known: Boolean(table)
            };
            if (table) {
                this._styleTab = tabInterfaceId;
                this._styleWeapon = weaponName;
                this._styleRaw = rawStyleKey;
                this._styleCache = result;
            }
            return result;`,
        ],
        [
            `    private collectInventory(interfaceId: number): InventoryItem[] {
        const items: InventoryItem[] = [];

        try {
            const component = IfType.list[interfaceId];
            if (!component || !component.linkObjType || !component.linkObjNumber) {
                return items;
            }

            for (let slot = 0; slot < component.linkObjType.length; slot++) {
                const objId = component.linkObjType[slot];
                const count = component.linkObjNumber[slot];

                if (objId > 0) {
                    let name = 'Unknown';
                    const optionsWithIndex: InventoryItemOption[] = [];

                    try {
                        const obj = ObjType.list(objId - 1);
                        name = obj.name || 'Unknown';

                        // Get inventory options (iop) from the object type
                        if (obj.iop) {
                            for (let opIdx = 0; opIdx < obj.iop.length; opIdx++) {
                                const op = obj.iop[opIdx];
                                if (op) {
                                    optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); // opIndex is 1-based
                                }
                            }
                        }
                    } catch { /* ignore */ }

                    items.push({
                        slot,
                        id: objId - 1,
                        name,
                        count,
                        optionsWithIndex
                    });
                }
            }
        } catch { /* ignore errors */ }

        return items;
    }`,
            `    private collectInventory(interfaceId: number): InventoryItem[] {
        try {
            const component = IfType.list[interfaceId];
            const linkIds = component?.linkObjType;
            const linkCounts = component?.linkObjNumber;
            if (!linkIds || !linkCounts) {
                return [];
            }
            const len = linkIds.length;
            let snap = this._invSnaps.get(interfaceId);
            if (snap && snap.ids.length === len) {
                let same = true;
                for (let slot = 0; slot < len; slot++) {
                    if ((linkIds[slot] || 0) !== snap.ids[slot] || (linkCounts[slot] || 0) !== snap.counts[slot]) {
                        same = false;
                        break;
                    }
                }
                if (same) return snap.items.slice();
            } else {
                snap = { ids: new Int32Array(len), counts: new Int32Array(len), items: [] };
                this._invSnaps.set(interfaceId, snap);
            }
            const items: InventoryItem[] = [];
            for (let slot = 0; slot < len; slot++) {
                const objId = linkIds[slot] || 0;
                const count = linkCounts[slot] || 0;
                snap.ids[slot] = objId;
                snap.counts[slot] = count;
                if (objId > 0) {
                    let name = 'Unknown';
                    let optionsWithIndex: InventoryItemOption[] = [];
                    try {
                        const meta = getObjMeta(ObjType.list(objId - 1));
                        name = meta.name;
                        optionsWithIndex = meta.optionsWithIndex;
                    } catch { /* ignore */ }
                    items.push({ slot, id: objId - 1, name, count, optionsWithIndex });
                }
            }
            snap.items = items;
            return items.slice();
        } catch { /* ignore errors */ }
        return [];
    }`,
        ],
        [
            '        const baseZ = c.mapBuildBaseZ || 0;\n        const probeReady = this.reachProbeReady();',
            '        const baseZ = c.mapBuildBaseZ || 0;\n        const probeReady = npcCount > 0 && this.reachProbeReady();',
        ],
        [
            '        // Sort by distance\n        npcs.sort((a, b) => a.distance - b.distance);',
            '        if (npcs.length > 1) npcs.sort((a, b) => a.distance - b.distance);',
        ],
        [
            `        const playerCount = c.playerCount || 0;
        // Scene base coordinates for converting local coords to world coords
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const probeReadyPlayers = this.reachProbeReady();`,
            `        const playerCount = c.playerCount || 0;
        if (playerCount === 0 || (playerCount === 1 && playerArray[playerIds[0]] === localPlayer)) {
            return players;
        }
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const probeReadyPlayers = this.reachProbeReady();`,
        ],
        [
            '        // Sort by distance\n        players.sort((a, b) => a.distance - b.distance);',
            '        if (players.length > 1) players.sort((a, b) => a.distance - b.distance);',
        ],
        [
            `            const optionsWithIndex: NpcOption[] = [];
            if (npcType.op) {
                for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {
                    const op = npcType.op[opIdx];
                    if (op) {
                        optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); // opIndex is 1-based
                    }
                }
            }`,
            '            const npcOpMeta = getNpcOpMeta(npcType);\n            const optionsWithIndex = npcOpMeta.optionsWithIndex;',
        ],
        [
            '                optionsWithIndex,\n                options: optionsWithIndex.map(o => o.text),',
            '                optionsWithIndex,\n                options: npcOpMeta.options,',
        ],
        [
            `    scanNearbyLocs(radius?: number): NearbyLoc[] {
        // Standalone call - the player may have moved since the last snapshot.
        // collectState goes through the private form so one fill serves it all.
        this.reachProbe.invalidate();
        return this.collectNearbyLocs(radius);
    }`,
            `    scanNearbyLocs(radius?: number): NearbyLoc[] {
        this.reachProbe.invalidate();
        this._locCacheWorld = null;
        return this.collectNearbyLocs(radius);
    }`,
        ],
        [
            `        // Scan nearby tiles (default 15 tile radius)
        const scanRadius = radius ?? 15;`,
            `        const scanRadius = radius ?? 15;
        const curMap = c.collision?.[currentLevel] ?? null;
        const curMapVer = curMap?.version ?? -1;
        const canMemo = radius === undefined && typeof world.version === 'number' && (!probeReady || typeof curMap?.version === 'number');
        if (canMemo
            && this._locCache !== null
            && this._locCacheWorld === world
            && this._locCacheWorldVer === world.version
            && this._locCacheBaseX === baseX
            && this._locCacheBaseZ === baseZ
            && this._locCacheLevel === currentLevel
            && this._locCacheTileX === playerTileX
            && this._locCacheTileZ === playerTileZ
            && this._locCacheProbeReady === probeReady
            && this._locCacheMap === curMap
            && this._locCacheMapVer === curMapVer) {
            return this._locCache.slice();
        }
        if (typeof world.rawAt === 'function') {
            const useBuckets = scanRadius <= 32;
            const buckets: NearbyLoc[][] | null = useBuckets ? Array.from({ length: scanRadius + 1 }, () => []) : null;
            const probe: any = this.reachProbe;
            const hasDirectReach = probeReady && typeof probe.canReachLocShape === 'function';
            const minX = Math.max(0, playerTileX - scanRadius);
            const maxX = Math.min(103, playerTileX + scanRadius);
            const minZ = Math.max(0, playerTileZ - scanRadius);
            const maxZ = Math.min(103, playerTileZ + scanRadius);
            const wMinX = baseX + minX;
            const wMaxX = baseX + maxX;
            const wMinZ = baseZ + minZ;
            const wMaxZ = baseZ + maxZ;
            const cx0 = wMinX >> 6;
            const cx1 = wMaxX >> 6;
            const cz0 = wMinZ >> 6;
            const cz1 = wMaxZ >> 6;
            const useChunks = minX <= maxX && minZ <= maxZ && typeof world.hasChunks === 'function' && world.hasChunks() && (cx1 - cx0) <= 1 && (cz1 - cz0) <= 1;
            if (useChunks) {
                const hasOv: boolean = typeof world.hasOverlay === 'function' ? world.hasOverlay() : false;
                const activeCountLayers: number[] = [];
                const c00: (Int32Array | null)[] = [];
                const c01: (Int32Array | null)[] = [];
                const c10: (Int32Array | null)[] = [];
                const c11: (Int32Array | null)[] = [];
                for (let li = 0; li < 4; li++) {
                    const layer = RAW_SCAN_LAYERS[li]!;
                    const a00 = world.chunkAt(layer, currentLevel, cx0, cz0);
                    const a01 = cz1 !== cz0 ? world.chunkAt(layer, currentLevel, cx0, cz1) : a00;
                    const a10 = cx1 !== cx0 ? world.chunkAt(layer, currentLevel, cx1, cz0) : a00;
                    const a11 = (cx1 !== cx0 || cz1 !== cz0) ? world.chunkAt(layer, currentLevel, cx1, cz1) : a00;
                    if (hasOv || a00 || a01 || a10 || a11) {
                        activeCountLayers.push(layer);
                        c00.push(a00);
                        c01.push(a01);
                        c10.push(a10);
                        c11.push(a11);
                    }
                }
                const nActive = activeCountLayers.length;
                if (nActive > 0) {
                    const rowCh0: (Int32Array | null)[] = new Array(nActive);
                    const rowCh1: (Int32Array | null)[] = new Array(nActive);
                    for (let tileX = minX; tileX <= maxX; tileX++) {
                        const wx = baseX + tileX;
                        const xHi = (wx >> 6) !== cx0;
                        const xCell = (wx & 63) << 6;
                        const absDx = tileX >= playerTileX ? tileX - playerTileX : playerTileX - tileX;
                        for (let ai = 0; ai < nActive; ai++) {
                            rowCh0[ai] = xHi ? c10[ai]! : c00[ai]!;
                            rowCh1[ai] = xHi ? c11[ai]! : c01[ai]!;
                        }
                        for (let tileZ = minZ; tileZ <= maxZ; tileZ++) {
                            const wz = baseZ + tileZ;
                            const zHi = (wz >> 6) !== cz0;
                            const cell = xCell | (wz & 63);
                            const absDz = tileZ >= playerTileZ ? tileZ - playerTileZ : playerTileZ - tileZ;
                            const distance = absDx >= absDz ? absDx : absDz;
                            const dst = buckets ? buckets[distance]! : locs;
                            for (let ai = 0; ai < nActive; ai++) {
                                const layer = activeCountLayers[ai]!;
                                let val: number;
                                if (hasOv) {
                                    const ov = world.overlayRawAt(layer, currentLevel, wx, wz);
                                    if (ov !== undefined) {
                                        val = ov === -1 ? 0 : ov;
                                    } else {
                                        const ch = zHi ? rowCh1[ai] : rowCh0[ai];
                                        val = ch ? ch[cell]! : 0;
                                    }
                                } else {
                                    const ch = zHi ? rowCh1[ai] : rowCh0[ai];
                                    val = ch ? ch[cell]! : 0;
                                }
                                if (val <= 0) continue;
                                const locId = val >>> 7;
                                try {
                                    const meta = getLocMeta(LocType.list(locId), locId);
                                    if (!meta) continue;
                                    const reachable = probeReady
                                        ? (hasDirectReach
                                            ? probe.canReachLocShape(tileX, tileZ, locId, (val >>> 2) & 0x1f, val & 0x3)
                                            : (this.reachProbe.canReachLoc(tileX, tileZ, locId) ?? undefined))
                                        : undefined;
                                    dst.push({
                                        id: locId,
                                        name: layer === 2 ? meta.rockName : meta.name,
                                        x: wx,
                                        z: wz,
                                        level: currentLevel,
                                        distance,
                                        optionsWithIndex: meta.optionsWithIndex,
                                        options: meta.options,
                                        reachable,
                                    });
                                } catch { /* ignore errors */ }
                            }
                        }
                    }
                }
            } else {
                for (let tileX = minX; tileX <= maxX; tileX++) {
                    const absDx = Math.abs(tileX - playerTileX);
                    for (let tileZ = minZ; tileZ <= maxZ; tileZ++) {
                        const absDz = Math.abs(tileZ - playerTileZ);
                        const distance = absDx >= absDz ? absDx : absDz;
                        const dst = buckets ? buckets[distance]! : locs;
                        for (let li = 0; li < 4; li++) {
                            const layer = RAW_SCAN_LAYERS[li]!;
                            const val = world.rawAt(layer, currentLevel, tileX, tileZ);
                            if (val <= 0) continue;
                            const locId = val >>> 7;
                            try {
                                const meta = getLocMeta(LocType.list(locId), locId);
                                if (!meta) continue;
                                const reachable = probeReady
                                    ? (hasDirectReach
                                        ? probe.canReachLocShape(tileX, tileZ, locId, (val >>> 2) & 0x1f, val & 0x3)
                                        : (this.reachProbe.canReachLoc(tileX, tileZ, locId) ?? undefined))
                                    : undefined;
                                dst.push({
                                    id: locId,
                                    name: layer === 2 ? meta.rockName : meta.name,
                                    x: baseX + tileX,
                                    z: baseZ + tileZ,
                                    level: currentLevel,
                                    distance,
                                    optionsWithIndex: meta.optionsWithIndex,
                                    options: meta.options,
                                    reachable,
                                });
                            } catch { /* ignore errors */ }
                        }
                    }
                }
            }
            if (buckets) {
                for (let d = 0; d < buckets.length; d++) {
                    const b = buckets[d]!;
                    for (let j = 0; j < b.length; j++) locs.push(b[j]!);
                }
            } else {
                locs.sort((a, b) => a.distance - b.distance);
            }
            if (canMemo) {
                this._locCacheWorld = world;
                this._locCacheWorldVer = world.version;
                this._locCacheBaseX = baseX;
                this._locCacheBaseZ = baseZ;
                this._locCacheLevel = currentLevel;
                this._locCacheTileX = playerTileX;
                this._locCacheTileZ = playerTileZ;
                this._locCacheProbeReady = probeReady;
                this._locCacheMap = curMap;
                this._locCacheMapVer = curMapVer;
                this._locCache = locs;
                return locs.slice();
            }
            return locs;
        }`,
        ],
        [
            `        const probeReady = this.reachProbeReady();

        const currentLevel = c.minusedlevel || 0;
        const playerTileX = (player.x || 0) >> 7;
        const playerTileZ = (player.z || 0) >> 7;
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;

        // Scan nearby tiles (default 15 tile radius)
        const scanRadius = radius ?? 15;
        for (let dx = -scanRadius; dx <= scanRadius; dx++) {
            for (let dz = -scanRadius; dz <= scanRadius; dz++) {
                const tileX = playerTileX + dx;
                const tileZ = playerTileZ + dz;

                if (tileX < 0 || tileX >= 104 || tileZ < 0 || tileZ >= 104) continue;

                const stack = objStacks[currentLevel]?.[tileX]?.[tileZ] as LinkList<ClientObj> | null;
                if (!stack) continue;

                // OPOBJ routes to the item's own tile (0x0 footprint), so one
                // answer covers the whole stack.
                const reachable = probeReady ? this.reachProbe.canReachTile(tileX, tileZ) : undefined;

                // Iterate through the link list
                let obj = stack.head();
                while (obj) {
                    const clientObj = obj as ClientObj;
                    if (clientObj.id !== undefined) {
                        let name = 'Unknown';
                        try {
                            const objType = ObjType.list(clientObj.id);
                            name = objType.name || 'Unknown';
                        } catch { /* ignore */ }

                        const distance = Math.max(Math.abs(dx), Math.abs(dz));`,
            `        const currentLevel = c.minusedlevel || 0;
        const levelRows = objStacks[currentLevel];
        if (!levelRows || levelRows.length === 0) return items;

        const playerTileX = (player.x || 0) >> 7;
        const playerTileZ = (player.z || 0) >> 7;
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const scanRadius = radius ?? 15;
        const minX = Math.max(0, playerTileX - scanRadius);
        const maxX = Math.min(levelRows.length - 1, Math.min(103, playerTileX + scanRadius));
        const minZ = Math.max(0, playerTileZ - scanRadius);
        const maxZ = Math.min(103, playerTileZ + scanRadius);
        let probeChecked = false;
        let probeReady = false;

        for (let tileX = minX; tileX <= maxX; tileX++) {
            const row = levelRows[tileX];
            if (!row) continue;
            const dx = tileX - playerTileX;
            const zEnd = Math.min(row.length - 1, maxZ);
            for (let tileZ = minZ; tileZ <= zEnd; tileZ++) {
                const stack = row[tileZ] as LinkList<ClientObj> | null;
                if (!stack) continue;
                if (!probeChecked) {
                    probeChecked = true;
                    probeReady = this.reachProbeReady();
                }

                const reachable = probeReady ? this.reachProbe.canReachTile(tileX, tileZ) : undefined;
                const dz = tileZ - playerTileZ;

                let obj = stack.head();
                while (obj) {
                    const clientObj = obj as ClientObj;
                    if (clientObj.id !== undefined) {
                        let name = 'Unknown';
                        try {
                            name = getObjMeta(ObjType.list(clientObj.id)).name;
                        } catch { /* ignore */ }

                        const distance = Math.max(Math.abs(dx), Math.abs(dz));`,
        ],
        [
            `    private collectGameMessages(currentTick: number, publish: boolean): GameMessage[] {
        const c = this.client as any;

        const messageText = c.chatText || [];`,
            `    private collectGameMessages(currentTick: number, publish: boolean): GameMessage[] {
        const c = this.client as any;
        const hasChatSeq = typeof c.nextMessageSequence === 'number';
        const chatSeq = hasChatSeq ? (c.nextMessageSequence as number) : -1;
        const ownRaw = String(c.localPlayer?.name ?? '');
        if (hasChatSeq && chatSeq === this._chatSeq && ownRaw === this._chatOwn && (!publish || this._chatPub)) {
            return this._chatMsgs.slice();
        }

        const messageText = c.chatText || [];`,
        ],
        [
            `        // Return in chronological order (oldest first, newest last) so .slice(-N)
        // callers and the formatter pick up the MOST RECENT messages.
        messages.reverse();
        return messages;`,
            `        messages.reverse();
        if (hasChatSeq) {
            this._chatSeq = chatSeq;
            this._chatOwn = ownRaw;
            this._chatPub = publish;
            this._chatMsgs = messages;
            return messages.slice();
        }
        return messages;`,
        ],
    ], 'StateCollector.ts');
}

export const SLIM_TRANSFORMS: readonly [RegExp, (src: string) => string][] = [
    [/[\\/]webclient[\\/]src[\\/]datastruct[\\/]LruCache\.ts(?:\?.*)?$/, slimLruCacheSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Model\.ts(?:\?.*)?$/, slimModelSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Pix3D\.ts(?:\?.*)?$/, slimPix3dSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]cache\.ts(?:\?.*)?$/, slimCacheSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]IfType\.ts(?:\?.*)?$/, slimIfTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SeqType\.ts(?:\?.*)?$/, slimSeqTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SpotType\.ts(?:\?.*)?$/, slimSpotTypeSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]interfaces\.ts(?:\?.*)?$/, slimInterfacesSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]LiteClient\.ts(?:\?.*)?$/, slimLiteClientSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]reach\.ts(?:\?.*)?$/, slimReachSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]StateCollector\.ts(?:\?.*)?$/, slimStateCollectorSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]LocIndex\.ts(?:\?.*)?$/, slimLocIndexSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]SceneLite\.ts(?:\?.*)?$/, slimSceneLiteSource],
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
