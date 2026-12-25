// Classifies a pull request's changed files so pure documentation PRs run only document checks
// (`check-no-diary` and `check-doc-links`) instead of the full Linux/Windows/route-key-parity CI matrix.
// Fails closed to `docs_only=false` on empty file lists, non-markdown files, or markdown files read by tests/runtime.
//
// Usage: bun tools/ci-changes.ts [--files f1,f2,...] [--stdin] [--github-output]
import { appendFileSync, readFileSync } from 'node:fs';

// Tracked markdown documents read directly by unit tests or dashboard runtime code.
// Editing any of these runs the full CI matrix.
export const TEST_READ_DOCS = new Set<string>([
  'docs/plans/joined-plan.md',
  'research/capability-tables.md',
  'research/runelite-parity.md',
  'research/owner-requests.md',
  'research/haggis-run.md',
]);

const norm = (p: string) => p.trim().replaceAll('\\', '/').replace(/^\.\//, '');

/**
 * Returns true strictly when every changed file is a documentation markdown file that no code or unit test parses.
 * Accepts root-level `*.md`, `docs/**\/*.md`, and `research/**\/*.md` (excluding `TEST_READ_DOCS`).
 * Fails closed (`false`) on empty input or any other path/extension.
 */
export function isDocOnlyChange(files: readonly string[]): boolean {
  const list = files.map(norm).filter(Boolean);
  if (list.length === 0) return false;
  return list.every(f => {
    if (!/\.md$/i.test(f)) return false;
    if (TEST_READ_DOCS.has(f)) return false;
    if (!f.includes('/')) return true;
    return f.startsWith('docs/') || f.startsWith('research/');
  });
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: bun tools/ci-changes.ts [--files f1,f2,...] [--stdin] [--github-output]');
    process.exit(0);
  }
  const filesIdx = argv.indexOf('--files');
  let files: string[] = [];
  if (filesIdx >= 0 && argv[filesIdx + 1]) {
    files = argv[filesIdx + 1]!.split(',');
  } else if (argv.includes('--stdin')) {
    files = readFileSync(0, 'utf8').split(/\r?\n/);
  }
  const docsOnly = isDocOnlyChange(files);
  console.log(`docs_only=${docsOnly}`);
  if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${docsOnly}\n`);
  }
}
