import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncSiteFiles } from './site-files';

test('mirror rewrites only changed site files, handles deletions and preserves the worktree link', () => {
    const root = mkdtempSync(join(tmpdir(), 'site-sync-'));
    try {
        const src = join(root, 'src'), dest = join(root, 'dest');
        mkdirSync(join(src, 'api'), {recursive:true});
        mkdirSync(join(dest, 'old'), {recursive:true});
        writeFileSync(join(dest, '.git'), 'worktree');
        writeFileSync(join(dest, 'old', 'gone.txt'), 'obsolete');
        writeFileSync(join(src, 'api', 'our-names'), 'fallback');
        const bundle = Buffer.alloc(180000, 123);
        writeFileSync(join(src, 'bundle.js'), bundle);
        const generated = new Map([['api/our-names', Buffer.from('live')], ['public.json', Buffer.from('{}')]]);
        expect(syncSiteFiles(src,dest,generated)).toEqual({written:3,removed:1});
        expect(readFileSync(join(dest,'api','our-names'),'utf8')).toBe('live');
        expect(existsSync(join(dest,'old'))).toBeFalse();
        expect(syncSiteFiles(src,dest,generated)).toEqual({written:0,removed:0});
        bundle[155000]=9;
        writeFileSync(join(src,'bundle.js'),bundle);
        expect(syncSiteFiles(src,dest,generated)).toEqual({written:1,removed:0});
        expect(readFileSync(join(dest,'bundle.js')).equals(bundle)).toBeTrue();
        generated.delete('api/our-names');
        expect(syncSiteFiles(src,dest,generated)).toEqual({written:1,removed:0});
        expect(readFileSync(join(dest,'api','our-names'),'utf8')).toBe('fallback');
        expect(readFileSync(join(dest,'.git'),'utf8')).toBe('worktree');
        expect(()=>syncSiteFiles(src,dest,new Map([['../outside',Buffer.alloc(0)]]))).toThrow();
        expect(()=>syncSiteFiles(src,src,generated)).toThrow();
    } finally { rmSync(root,{recursive:true,force:true}); }
});
