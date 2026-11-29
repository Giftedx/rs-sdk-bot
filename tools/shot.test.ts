import { expect, test } from 'bun:test';
import { parseShotArgs } from './shot';

test('parseShotArgs validates url, output path, dimensions, and waitMs before launching Edge', () => {
    expect(parseShotArgs(['http://127.0.0.1:3100', 'out.png'])).toEqual({
        url: 'http://127.0.0.1:3100/',
        out: 'out.png',
        width: 1600,
        height: 1200,
        waitMs: 4000,
    });
    expect(parseShotArgs(['https://example.com', 'shot.png', '800', '600', '0'])).toEqual({
        url: 'https://example.com/',
        out: 'shot.png',
        width: 800,
        height: 600,
        waitMs: 0,
    });
    expect(() => parseShotArgs([])).toThrow(/usage:/);
    expect(() => parseShotArgs(['http://127.0.0.1:3100'])).toThrow(/usage:/);
    expect(() => parseShotArgs(['not-a-url', 'out.png'])).toThrow(/invalid url/);
    expect(() => parseShotArgs(['javascript:alert(1)', 'out.png'])).toThrow(/unsupported url protocol/);
    expect(() => parseShotArgs(['http://127.0.0.1:3100', '   '])).toThrow(/output path/);
    expect(() => parseShotArgs(['http://127.0.0.1:3100', 'out.png', '0'])).toThrow(/invalid width/);
    expect(() => parseShotArgs(['http://127.0.0.1:3100', 'out.png', '800', '-1'])).toThrow(/invalid height/);
    expect(() => parseShotArgs(['http://127.0.0.1:3100', 'out.png', '800', '600', '-5'])).toThrow(/invalid waitMs/);
});
