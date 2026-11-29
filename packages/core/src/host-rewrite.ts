// JS/TS tokenizer, script rewriter, and hosted module wrapper templates extracted from host.ts.
import { resolve } from 'node:path';

export const BOT_MODULE = resolve(import.meta.dir, 'bot.ts').replace(/\\/g, '/');
export const SCRIPT_Q = 'hostscript';
export const SCRIPT_FN_Q = 'hostfn';
export const BOT_Q = 'hostbot';
export const BOT_CURRENT = '__current__';
export const SCRIPT_LOAD_FILTER = new RegExp(`[?&]${SCRIPT_Q}=`);
export const SCRIPT_FN_LOAD_FILTER = new RegExp(`[?&]${SCRIPT_FN_Q}=1(?:&|$)`);
export const BOT_LOAD_FILTER = new RegExp(`[?&]${BOT_Q}=`);

const escapeSingleQuoted = (value: string): string =>
    value
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');

type JsTokenKind = 'id' | 'str' | 'num' | 'punct' | 'tpl_head' | 'tpl_mid' | 'tpl_tail' | 'tpl_full' | 'regex';
interface JsToken {
    kind: JsTokenKind;
    start: number;
    end: number;
    text: string;
    depth: number;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
    'return', 'case', 'throw', 'delete', 'void', 'typeof', 'in', 'instanceof', 'of',
    'new', 'yield', 'await', 'else', 'do', 'export', 'default',
]);
const COND_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
const PROCESS_HOST_PROPS = new Set(['argv', 'env', 'exit']);
const CONSOLE_HOST_PROPS = new Set(['log', 'error', 'warn', 'info']);

const isIdStart = (c: number) =>
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
const isIdPart = (c: number) => isIdStart(c) || (c >= 48 && c <= 57);
const isDigit = (c: number) => c >= 48 && c <= 57;

function decodeStringLiteral(raw: string): string {
    const quote = raw[0];
    if (quote === '"' && !raw.includes('\n') && !raw.includes('\r')) {
        try { return JSON.parse(raw) as string; } catch { /* fall through */ }
    }
    let out = '';
    for (let i = 1; i < raw.length - 1; i++) {
        const ch = raw[i]!;
        if (ch !== '\\') { out += ch; continue; }
        const next = raw[++i];
        if (next === undefined) break;
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === 'b') out += '\b';
        else if (next === 'f') out += '\f';
        else if (next === 'v') out += '\v';
        else if (next === '0') out += '\0';
        else if (next === '\r') { if (raw[i + 1] === '\n') i++; }
        else if (next === '\n' || next === '\u2028' || next === '\u2029') { /* line continuation */ }
        else if (next === 'x' && /^[0-9a-fA-F]{2}/.test(raw.slice(i + 1, i + 3))) {
            out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16));
            i += 2;
        } else if (next === 'u') {
            if (raw[i + 1] === '{') {
                const close = raw.indexOf('}', i + 2);
                if (close > i + 2) {
                    const cp = parseInt(raw.slice(i + 2, close), 16);
                    if (Number.isFinite(cp)) out += String.fromCodePoint(cp);
                    i = close;
                }
            } else if (/^[0-9a-fA-F]{4}/.test(raw.slice(i + 1, i + 5))) {
                out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
                i += 4;
            }
        } else {
            out += next;
        }
    }
    return out;
}

// Lightweight JS/TS tokenizer for host rewriting and ESM entry splitting: avoids loading the ~80 MB TypeScript compiler.
function scanJs(src: string): JsToken[] {
    const tokens: JsToken[] = [];
    const len = src.length;
    let i = 0;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    const tplStack: number[] = [];
    const parenCondStack: boolean[] = [];
    let lastClosedWasCondParen = false;

    const depth = () => braceDepth + parenDepth + bracketDepth;

    const scanTemplate = (isContinuation: boolean) => {
        const start = i;
        i++; // skip opening ` or closing }
        while (i < len) {
            const ch = src[i]!;
            if (ch === '\\') { i += 2; continue; }
            if (ch === '`') {
                i++;
                tokens.push({ kind: isContinuation ? 'tpl_tail' : 'tpl_full', start, end: i, text: src.slice(start, i), depth: depth() });
                return;
            }
            if (ch === '$' && src[i + 1] === '{') {
                i += 2;
                tokens.push({ kind: isContinuation ? 'tpl_mid' : 'tpl_head', start, end: i, text: src.slice(start, i), depth: depth() });
                tplStack.push(braceDepth);
                braceDepth++;
                return;
            }
            i++;
        }
        tokens.push({ kind: isContinuation ? 'tpl_tail' : 'tpl_full', start, end: i, text: src.slice(start, i), depth: depth() });
    };

    const prevCanEndExpr = (): boolean => {
        const prev = tokens[tokens.length - 1];
        if (!prev) return false;
        if (prev.kind === 'num' || prev.kind === 'str' || prev.kind === 'tpl_full' || prev.kind === 'tpl_tail' || prev.kind === 'regex') return true;
        if (prev.kind === 'id') {
            const prev2 = tokens[tokens.length - 2];
            if (prev2 && (prev2.text === '.' || prev2.text === '?.')) return true;
            return !REGEX_PRECEDING_KEYWORDS.has(prev.text);
        }
        if (prev.text === ']' || prev.text === '++' || prev.text === '--') return true;
        if (prev.text === ')') return !lastClosedWasCondParen;
        return false;
    };

    if (src.startsWith('#!')) {
        const nl = src.indexOf('\n');
        i = nl < 0 ? len : nl + 1;
    }

    while (i < len) {
        const c = src.charCodeAt(i);
        // Whitespace
        if (c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12 || c === 0xfeff) { i++; continue; }
        // Line comment
        if (c === 47 && src.charCodeAt(i + 1) === 47) {
            i += 2;
            while (i < len && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++;
            continue;
        }
        // Block comment
        if (c === 47 && src.charCodeAt(i + 1) === 42) {
            i += 2;
            while (i + 1 < len && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) i++;
            i = Math.min(len, i + 2);
            continue;
        }
        // String literal
        if (c === 39 || c === 34) {
            const start = i;
            i++;
            while (i < len) {
                const sc = src.charCodeAt(i);
                if (sc === 92) { i += 2; continue; }
                if (sc === c) { i++; break; }
                i++;
            }
            tokens.push({ kind: 'str', start, end: i, text: src.slice(start, i), depth: depth() });
            continue;
        }
        // Template literal
        if (c === 96) {
            scanTemplate(false);
            continue;
        }
        // Regex literal vs / operator
        if (c === 47) {
            const start = i;
            if (!prevCanEndExpr()) {
                i++;
                let inClass = false;
                while (i < len) {
                    const rc = src.charCodeAt(i);
                    if (rc === 92) { i += 2; continue; }
                    if (rc === 10 || rc === 13) break;
                    if (rc === 91) { inClass = true; i++; continue; }
                    if (rc === 93) { inClass = false; i++; continue; }
                    if (rc === 47 && !inClass) { i++; break; }
                    i++;
                }
                while (i < len && isIdPart(src.charCodeAt(i))) i++;
                tokens.push({ kind: 'regex', start, end: i, text: src.slice(start, i), depth: depth() });
                continue;
            }
            i += src.charCodeAt(i + 1) === 61 ? 2 : 1;
            tokens.push({ kind: 'punct', start, end: i, text: src.slice(start, i), depth: depth() });
            continue;
        }
        // Number literal
        if (isDigit(c) || (c === 46 && isDigit(src.charCodeAt(i + 1)))) {
            const start = i;
            if (c === 48 && (src[i + 1] === 'x' || src[i + 1] === 'X' || src[i + 1] === 'b' || src[i + 1] === 'B' || src[i + 1] === 'o' || src[i + 1] === 'O')) {
                i += 2;
                while (i < len && /[0-9a-fA-F_]/.test(src[i]!)) i++;
            } else {
                while (i < len && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
                if (src.charCodeAt(i) === 46 && src.charCodeAt(i + 1) !== 46) {
                    i++;
                    while (i < len && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
                }
                if (src[i] === 'e' || src[i] === 'E') {
                    i++;
                    if (src[i] === '+' || src[i] === '-') i++;
                    while (i < len && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) i++;
                }
            }
            if (src[i] === 'n') i++;
            tokens.push({ kind: 'num', start, end: i, text: src.slice(start, i), depth: depth() });
            continue;
        }
        // Identifier / keyword
        if (isIdStart(c)) {
            const start = i;
            i++;
            while (i < len && isIdPart(src.charCodeAt(i))) i++;
            tokens.push({ kind: 'id', start, end: i, text: src.slice(start, i), depth: depth() });
            continue;
        }
        // Braces / template continuation
        if (c === 123) { // {
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: '{', depth: depth() });
            braceDepth++;
            i++;
            continue;
        }
        if (c === 125) { // }
            braceDepth = Math.max(0, braceDepth - 1);
            if (tplStack.length > 0 && tplStack[tplStack.length - 1] === braceDepth) {
                tplStack.pop();
                scanTemplate(true);
                continue;
            }
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: '}', depth: depth() });
            i++;
            continue;
        }
        if (c === 40) { // (
            const prev = tokens[tokens.length - 1];
            const prev2 = tokens[tokens.length - 2];
            const isCond = !!prev && prev.kind === 'id' && COND_KEYWORDS.has(prev.text) && prev2?.text !== '.' && prev2?.text !== '?.';
            parenCondStack.push(isCond);
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: '(', depth: depth() });
            parenDepth++;
            i++;
            continue;
        }
        if (c === 41) { // )
            parenDepth = Math.max(0, parenDepth - 1);
            lastClosedWasCondParen = parenCondStack.pop() ?? false;
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: ')', depth: depth() });
            i++;
            continue;
        }
        if (c === 91) { // [
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: '[', depth: depth() });
            bracketDepth++;
            i++;
            continue;
        }
        if (c === 93) { // ]
            bracketDepth = Math.max(0, bracketDepth - 1);
            tokens.push({ kind: 'punct', start: i, end: i + 1, text: ']', depth: depth() });
            i++;
            continue;
        }
        // Multi-char punctuators relevant to rewriting/regex disambiguation
        const start = i;
        const two = src.slice(i, i + 2);
        if (two === '?.' && !isDigit(src.charCodeAt(i + 2))) {
            i += 2;
            tokens.push({ kind: 'punct', start, end: i, text: '?.', depth: depth() });
            continue;
        }
        if (two === '++' || two === '--' || two === '=>') {
            i += 2;
            tokens.push({ kind: 'punct', start, end: i, text: two, depth: depth() });
            continue;
        }
        if (src.slice(i, i + 3) === '...') {
            i += 3;
            tokens.push({ kind: 'punct', start, end: i, text: '...', depth: depth() });
            continue;
        }
        i++;
        tokens.push({ kind: 'punct', start, end: i, text: src.slice(start, i), depth: depth() });
    }
    return tokens;
}

// Rewrites one script's source for the host. Pure, so the unit test checks it without a server.
// scriptDir resolves relative specifiers: one that names botModule (with or without .ts) is redirected.
export function rewriteScript(src: string, id: string, scriptDir: string, botModule: string = BOT_MODULE): string {
    const norm = (p: string) => p.replace(/\\/g, '/').replace(/\.ts$/, '').toLowerCase();
    const target = norm(botModule);
    const tokens = scanJs(src);
    const edits: { start: number; end: number; value: string }[] = [];

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        const prev = tokens[i - 1];
        if (tok.kind === 'id' && (tok.text === 'process' || tok.text === 'console') && prev?.text !== '.' && prev?.text !== '?.') {
            const next = tokens[i + 1];
            let prop: string | null = null;
            let end = -1;
            if (next?.text === '.' && tokens[i + 2]?.kind === 'id') {
                prop = tokens[i + 2]!.text;
                end = tokens[i + 2]!.end;
            } else if (next?.text === '[' && tokens[i + 2]?.kind === 'str' && tokens[i + 3]?.text === ']') {
                prop = decodeStringLiteral(tokens[i + 2]!.text);
                end = tokens[i + 3]!.end;
            }
            if (prop !== null) {
                const replacement = tok.text === 'process' && PROCESS_HOST_PROPS.has(prop) ? `__host.${prop}`
                    : tok.text === 'console' && CONSOLE_HOST_PROPS.has(prop) ? `__host.console.${prop}` : null;
                if (replacement) edits.push({ start: tok.start, end, value: replacement });
            }
        } else if (tok.kind === 'str') {
            const prev2 = tokens[i - 2];
            const prev3 = tokens[i - 3];
            const isStaticMod = prev?.kind === 'id' && (prev.text === 'from' || prev.text === 'import') && prev2?.text !== '.' && prev2?.text !== '?.';
            const isDynamicMod = prev?.text === '(' && prev2?.kind === 'id' && prev2.text === 'import' && prev3?.text !== '.' && prev3?.text !== '?.';
            if (isStaticMod || isDynamicMod) {
                const spec = decodeStringLiteral(tok.text);
                if (/^\.{1,2}\//.test(spec) && norm(resolve(scriptDir, spec)) === target) {
                    const path = escapeSingleQuoted(`${botModule}?${BOT_Q}=${id}`);
                    edits.push({ start: tok.start, end: tok.end, value: `'${path}'` });
                }
            }
        }
    }

    let out = src;
    for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
    // Import declarations are hoisted, so this line runs before the script body wherever it stands.
    return `const __host = globalThis.__rsBotHost.get(${JSON.stringify(id)});\n${out}`;
}

let entryTranspiler: Bun.Transpiler | null = null;
const getEntryTranspiler = (): Bun.Transpiler =>
    entryTranspiler ??= new Bun.Transpiler({ loader: 'ts', target: 'bun', define: { 'import.meta.main': 'true' } });
const hostedEntryCache = new Map<string, (id: string) => string>();

function skipImportAttributes(tokens: JsToken[], idx: number): number {
    if ((tokens[idx]?.text === 'with' || tokens[idx]?.text === 'assert') && tokens[idx + 1]?.text === '{') {
        let j = idx + 2;
        while (j < tokens.length && !(tokens[j]!.text === '}' && tokens[j]!.depth === 0)) j++;
        return j < tokens.length ? j + 1 : j;
    }
    return idx;
}

function findMatchingBrace(tokens: JsToken[], openIdx: number): number {
    const targetDepth = tokens[openIdx]!.depth;
    for (let j = openIdx + 1; j < tokens.length; j++) {
        if (tokens[j]!.text === '}' && tokens[j]!.depth === targetDepth) return j;
    }
    return tokens.length - 1;
}

function splitHostedEsmBody(body: string): { imports: string[]; statements: string } {
    const tokens = scanJs(body);
    const imports: string[] = [];
    const edits: { start: number; end: number; value: string }[] = [];

    const isStatementStart = (i: number): boolean => {
        if (i === 0) return true;
        const prev = tokens[i - 1]!;
        if (prev.depth !== 0) return false;
        if (prev.text === ';' || prev.text === '}') return true;
        return body.slice(prev.end, tokens[i]!.start).includes('\n');
    };

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok.depth !== 0 || tok.kind !== 'id' || !isStatementStart(i)) continue;

        if (tok.text === 'import') {
            const next = tokens[i + 1];
            if (!next || next.text === '(' || next.text === '.') continue;
            let j = i + 1;
            while (j < tokens.length && !(tokens[j]!.kind === 'str' && tokens[j]!.depth === 0)) j++;
            if (j >= tokens.length) continue;
            j = skipImportAttributes(tokens, j + 1);
            if (tokens[j]?.text === ';') j++;
            const end = tokens[j - 1]!.end;
            imports.push(body.slice(tok.start, end));
            edits.push({ start: tok.start, end, value: '' });
            i = j - 1;
            continue;
        }

        if (tok.text === 'export') {
            const next = tokens[i + 1];
            if (!next) continue;
            if (next.text === '*') {
                let j = i + 2;
                while (j < tokens.length && !(tokens[j]!.kind === 'str' && tokens[j]!.depth === 0)) j++;
                if (j >= tokens.length) continue;
                j = skipImportAttributes(tokens, j + 1);
                if (tokens[j]?.text === ';') j++;
                const end = tokens[j - 1]!.end;
                imports.push(body.slice(tok.start, end));
                edits.push({ start: tok.start, end, value: '' });
                i = j - 1;
                continue;
            }
            if (next.text === '{') {
                const closeIdx = findMatchingBrace(tokens, i + 1);
                let j = closeIdx + 1;
                if (tokens[j]?.kind === 'id' && tokens[j]!.text === 'from' && tokens[j + 1]?.kind === 'str') {
                    j = skipImportAttributes(tokens, j + 2);
                    if (tokens[j]?.text === ';') j++;
                    const end = tokens[j - 1]!.end;
                    imports.push(body.slice(tok.start, end));
                    edits.push({ start: tok.start, end, value: '' });
                } else {
                    if (tokens[j]?.text === ';') j++;
                    const end = tokens[j - 1]!.end;
                    edits.push({ start: tok.start, end, value: '' });
                }
                i = j - 1;
                continue;
            }
            if (next.text === 'default') {
                const d = i + 2;
                const dTok = tokens[d];
                if (!dTok) continue;
                const isAsyncFn = dTok.text === 'async' && tokens[d + 1]?.text === 'function';
                const isFn = dTok.text === 'function' || isAsyncFn;
                const isClass = dTok.text === 'class';
                if (isFn || isClass) {
                    let nameIdx = isAsyncFn ? d + 2 : d + 1;
                    if (isFn && tokens[nameIdx]?.text === '*') nameIdx++;
                    const named = tokens[nameIdx]?.kind === 'id' && !(isClass && tokens[nameIdx]!.text === 'extends');
                    if (named) {
                        edits.push({ start: tok.start, end: dTok.start, value: '' });
                        i = d - 1;
                    } else {
                        let openIdx = nameIdx;
                        while (openIdx < tokens.length && !(tokens[openIdx]!.text === '{' && tokens[openIdx]!.depth === 0)) openIdx++;
                        if (openIdx < tokens.length) {
                            const closeIdx = findMatchingBrace(tokens, openIdx);
                            const endPos = tokens[closeIdx]!.end;
                            edits.push({ start: tok.start, end: dTok.start, value: 'void (' });
                            edits.push({ start: endPos, end: endPos, value: ');' });
                            i = closeIdx;
                        }
                    }
                    continue;
                }
                // export default <expression>;
                let j = d;
                while (j < tokens.length) {
                    const t = tokens[j]!;
                    if (t.depth === 0 && t.text === ';') break;
                    if (j > d && t.depth === 0 && tokens[j - 1]!.depth === 0 && body.slice(tokens[j - 1]!.end, t.start).includes('\n')) {
                        if (t.kind === 'id' && (t.text === 'import' || t.text === 'export' || t.text === 'const' || t.text === 'let' || t.text === 'var' || t.text === 'function' || t.text === 'class' || t.text === 'if' || t.text === 'for' || t.text === 'while')) break;
                    }
                    j++;
                }
                edits.push({ start: tok.start, end: dTok.start, value: 'void (' });
                if (j < tokens.length && tokens[j]!.text === ';') {
                    edits.push({ start: tokens[j]!.start, end: tokens[j]!.end, value: ');' });
                    i = j;
                } else {
                    const endPos = tokens[Math.max(d, j - 1)]!.end;
                    edits.push({ start: endPos, end: endPos, value: ');' });
                    i = j - 1;
                }
                continue;
            }
            // export const/let/var/function/async/class
            edits.push({ start: tok.start, end: next.start, value: '' });
        }
    }

    let statements = body;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
        statements = statements.slice(0, edit.start) + edit.value + statements.slice(edit.end);
    }
    return { imports, statements };
}

function compileHostedTemplate(src: string, scriptDir: string): (id: string) => string {
    const entry = getEntryTranspiler().transformSync(src);
    let marker = '__RS_HOST_BOT_ID__';
    while (entry.includes(marker) || scriptDir.includes(marker) || BOT_MODULE.includes(marker)) marker += '_X';
    const rewritten = rewriteScript(entry, marker, scriptDir);
    const split = rewritten.indexOf('\n');
    const body = rewritten.slice(split + 1);
    // Bun module evaluation does not inherit the import caller's async scope.
    // Keep static imports at module level and start the worker body in its own
    // scope. Entry exports are private to this hosted query, never helper imports.
    const { imports, statements } = splitHostedEsmBody(body);
    const importParts = imports.join('\n').split(marker);
    const stmtParts = statements.split(marker);
    return (id: string) => {
        const escapedId = escapeSingleQuoted(id);
        const imps = importParts.length === 1 ? importParts[0]! : importParts.join(escapedId);
        const stmts = stmtParts.length === 1 ? stmtParts[0]! : stmtParts.join(escapedId);
        return `${imps}\nconst __host = globalThis.__rsBotHost.get(${JSON.stringify(id)});\nawait __host.execution.run(async () => {\n${stmts}\n});`;
    };
}

// Only the ?hostscript entry is passed here. A parser define avoids changing the
// same text inside a string/comment or making an imported helper a main module.
export function hostedEntrySource(src: string, id: string, scriptDir: string): string {
    const key = `${scriptDir}\0${src}`;
    let render = hostedEntryCache.get(key);
    if (!render) {
        if (hostedEntryCache.size >= 128) hostedEntryCache.clear();
        render = compileHostedTemplate(src, scriptDir);
        hostedEntryCache.set(key, render);
    }
    return render(id);
}

// Reusable hosted module entry: compiled and cached once per script file, avoiding per-launch ESM module retention.
export function hostedCallableSource(src: string, scriptDir: string): string {
    const entry = getEntryTranspiler().transformSync(src);
    const rewritten = rewriteScript(entry, BOT_CURRENT, scriptDir);
    const split = rewritten.indexOf('\n');
    const body = rewritten.slice(split + 1);
    const { imports, statements } = splitHostedEsmBody(body);
    return `${imports.join('\n')}\nexport async function __runHost(__host) {\nreturn await __host.execution.run(async () => {\n${statements}\n});\n}`;
}

// The per-bot copy of bot.ts: everything from the shared module, with openBot and finish bound to one bot.
// When id is BOT_CURRENT, resolves the active hosted bot via executionContext so one wrapper serves all pooled runs.
export function botWrapper(id: string, botModule: string = BOT_MODULE): string {
    if (id === BOT_CURRENT) {
        return `export * from '${botModule}';
import { openBot as __baseOpenBot, finish as __baseFinish } from '${botModule}';
export const openBot = (name, opts) => { const h = globalThis.__rsBotHostCurrent?.(); return h ? h.openBot(name, opts) : __baseOpenBot(name, opts); };
export const finish = (sessions, ok, detail) => { const h = globalThis.__rsBotHostCurrent?.(); return h ? h.finish(sessions, ok, detail) : __baseFinish(sessions, ok, detail); };
`;
    }
    return `export * from '${botModule}';
const __host = globalThis.__rsBotHost.get(${JSON.stringify(id)});
export const openBot = (name, opts) => __host.openBot(name, opts);
export const finish = (sessions, ok, detail) => __host.finish(sessions, ok, detail);
`;
}
