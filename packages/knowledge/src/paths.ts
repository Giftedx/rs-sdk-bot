import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');

export function contentRoot(): string {
    return join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');
}

export function knowledgeDir(): string {
    const override = process.env.KNOWLEDGE_OUT_DIR;
    if (override) return resolve(override);
    return dirname(join(repoRoot, 'knowledge', 'items.json'));
}
