// open-stub-prs.test.mjs (R3-1333) — the fleet migration, against an injected
// `gh api` fake. Run by `node scripts/check-workflow-drift.mjs --self-test` (CI),
// or alone: `node scripts/open-stub-prs.test.mjs`.
//
// The old-copy input is REAL: grove's cache.yml at grove 46d746c (2026-10-27,
// "R3-1301: cache.yml pins @immediately-run/cli@0.11.0", the last copy before
// R3-1331's re-sync), and the template revision it was copied from, this repo's
// own cache.yml at 8bf4da0 (2026-09-29, R3-815) — the revision 40 of the 46
// by-value copies carried on 2026-12-03. Both under scripts/__fixtures__/.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { classify, migrateRepo, run, shapeOf, fleetOf, parseArgs, statusOf, templateRevisions, LANDING_PATH, WORKFLOW, BRANCH } from './open-stub-prs.mjs';
import { parseStub, renderStub } from './zip-cache-stub.mjs';

const fixture = (name) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');
const GROVE = fixture('grove-cache.yml.46d746c');
const TEMPLATE_8BF4DA0 = fixture('template-cache.yml.8bf4da0');
const REVISIONS = [renderStub(), TEMPLATE_8BF4DA0];

const CUSTOM_LANDING = GROVE.replace(
  '<p>This site hosts a pre-cached build of this repository for',
  '<p>Grove\'s own landing page, hosted beside its cached build for',
);

/** A fake GitHub: `repos` maps full name → { cache, defaultBranch, openPr, branchExists, status }. */
function fakeGitHub(repos) {
  const calls = [];
  const err = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  const api = (method, path, body) => {
    calls.push({ method, path, body });
    const full = /^repos\/([^/]+\/[^/?]+)/.exec(path)[1];
    const r = repos[full];
    if (!r) throw err(404);
    if (r.status) throw err(r.status);
    const rest = path.slice(`repos/${full}`.length);
    if (method === 'GET' && rest === '') return { default_branch: r.defaultBranch ?? 'main', archived: false };
    if (method === 'GET' && rest.startsWith('/contents/') && rest.endsWith(`?ref=${BRANCH}`)) {
      const path = rest.slice('/contents/'.length, -`?ref=${BRANCH}`.length);
      if (!r.branchFiles || !(path in r.branchFiles)) throw err(404);
      return { content: Buffer.from(r.branchFiles[path]).toString('base64') };
    }
    if (method === 'GET' && rest.startsWith(`/contents/${WORKFLOW}`)) {
      if (r.cache === null) throw err(404);
      return { content: Buffer.from(r.cache).toString('base64') };
    }
    if (method === 'GET' && rest.startsWith('/pulls?')) return r.openPr ? [{ html_url: r.openPr }] : [];
    if (method === 'GET' && rest === `/git/ref/heads/${BRANCH}`) { if (!r.branchExists) throw err(404); return { object: { sha: 'old' } }; }
    if (method === 'GET' && rest.startsWith('/git/ref/heads/')) return { object: { sha: 'head-sha' } };
    if (method === 'GET' && rest.startsWith('/git/commits/')) return { tree: { sha: 'base-tree' } };
    if (method === 'POST' && rest === '/git/trees') return { sha: 'new-tree' };
    if (method === 'POST' && rest === '/git/commits') return { sha: 'new-commit' };
    if (method === 'POST' && rest === '/git/refs') return {};
    if (method === 'PATCH' && rest === `/git/refs/heads/${BRANCH}`) return {};
    if (method === 'POST' && rest === '/pulls') return { html_url: `https://github.com/${full}/pull/1` };
    throw new Error(`fake: unexpected ${method} ${path}`);
  };
  return { api, calls };
}

const writes = (calls) => calls.filter((c) => c.method !== 'GET');
const treeOf = (calls) => calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/trees'))?.body.tree ?? [];

/** Runs every case through `ok(name, cond)`; returns the case count. */
export function runOpenStubCases(ok) {
  const cases = [
    ['grove\'s real old copy is its template revision, pin aside', () => shapeOf(GROVE).body === shapeOf(TEMPLATE_8BF4DA0).body],
    ['grove\'s real old copy migrates to the default stub', () => {
      const v = classify(GROVE, REVISIONS);
      return v.kind === 'migrate' && parseStub(v.files[WORKFLOW]) !== null && v.opts.landingHtml === '' && Object.keys(v.files).length === 1;
    }],
    ['a repo already on the stub is current, and nothing is written', () => {
      const { api, calls } = fakeGitHub({ 'o/stubbed': { cache: renderStub() } });
      return migrateRepo('o/stubbed', { api, revisions: REVISIONS }).line === 'current' && writes(calls).length === 0;
    }],
    ['an old copy with a custom landing page opens one PR carrying both files', () => {
      const { api, calls } = fakeGitHub({ 'o/grove': { cache: CUSTOM_LANDING } });
      const r = migrateRepo('o/grove', { api, revisions: REVISIONS });
      const tree = treeOf(calls);
      const stub = tree.find((t) => t.path === WORKFLOW)?.content;
      const landing = tree.find((t) => t.path === LANDING_PATH)?.content;
      return r.line.startsWith('opened ')
        && calls.filter((c) => c.method === 'POST' && c.path.endsWith('/git/commits')).length === 1
        && tree.length === 2
        && parseStub(stub)?.landingHtml === LANDING_PATH
        && landing.startsWith('<!doctype html>') && landing.includes('Grove\'s own landing page') && !landing.startsWith(' ');
    }],
    ['a master trigger renders a stub with branches: [master]', () => {
      const { api, calls } = fakeGitHub({ 'o/legacy': { cache: GROVE.replace('branches: [main]', 'branches: [master]'), defaultBranch: 'master' } });
      migrateRepo('o/legacy', { api, revisions: REVISIONS });
      const stub = treeOf(calls).find((t) => t.path === WORKFLOW)?.content;
      const pr = calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'));
      return JSON.stringify(parseStub(stub)?.branches) === '["master"]' && pr.body.base === 'master';
    }],
    ['a hand-added step is skipped as custom, naming the line, and nothing is written', () => {
      const custom = GROVE.replace('      - name: Build cache zip', '      - name: My own step\n        run: echo hi\n\n      - name: Build cache zip');
      const { api, calls } = fakeGitHub({ 'o/custom': { cache: custom } });
      const r = migrateRepo('o/custom', { api, revisions: REVISIONS });
      return r.skipped && /^skipped custom line .*My own step/.test(r.line) && writes(calls).length === 0;
    }],
    ['a 403 is skipped with its status, later repos are still processed, and the exit is non-zero', () => {
      const { api } = fakeGitHub({ 'o/denied': { status: 403 }, 'o/next': { cache: GROVE } });
      const lines = [];
      const code = run(['o/denied', 'o/next'], { api, revisions: REVISIONS }, (l) => lines.push(l));
      return code === 1 && lines[0] === 'o/denied: skipped HTTP 403: HTTP 403' && lines[1].startsWith('o/next: opened ');
    }],
    ['an open PR on the branch is updated, not duplicated', () => {
      const { api, calls } = fakeGitHub({ 'o/again': { cache: GROVE, openPr: 'https://github.com/o/again/pull/7', branchExists: true } });
      const r = migrateRepo('o/again', { api, revisions: REVISIONS });
      return r.line === 'updated https://github.com/o/again/pull/7'
        && calls.some((c) => c.method === 'PATCH' && c.body.force === true)
        && !calls.some((c) => c.method === 'POST' && c.path.endsWith('/pulls'));
    }],
    ['a dry run writes nothing', () => {
      const { api, calls } = fakeGitHub({ 'o/dry': { cache: GROVE } });
      return migrateRepo('o/dry', { api, revisions: REVISIONS, dryRun: true }).line === 'would open' && writes(calls).length === 0;
    }],
    ['a repo with no cache.yml is skipped, not migrated', () => {
      const { api } = fakeGitHub({ 'o/none': { cache: null } });
      return migrateRepo('o/none', { api, revisions: REVISIONS }).line === `skipped no ${WORKFLOW}`;
    }],
    ['a re-run over a PR branch that already carries the stub writes nothing', () => {
      const { api, calls } = fakeGitHub({ 'o/done': { cache: GROVE, openPr: 'https://github.com/o/done/pull/3', branchExists: true, branchFiles: { [WORKFLOW]: renderStub() } } });
      return migrateRepo('o/done', { api, revisions: REVISIONS }).line === 'current https://github.com/o/done/pull/3' && writes(calls).length === 0;
    }],
    ['a PR branch carrying an older stub is updated', () => {
      const { api, calls } = fakeGitHub({ 'o/stale': { cache: GROVE, openPr: 'https://github.com/o/stale/pull/4', branchExists: true, branchFiles: { [WORKFLOW]: renderStub({ branches: ['master'] }) } } });
      return migrateRepo('o/stale', { api, revisions: REVISIONS }).line.startsWith('updated ') && calls.some((c) => c.method === 'PATCH');
    }],
    ['the listing keeps a repo whose cache.yml read fails with 403 or 503, and drops only a 404', () => {
      const { api } = fakeGitHub({ 'o/has': { cache: GROVE }, 'o/none': { cache: null }, 'o/denied': { status: 403 }, 'o/down': { status: 503 } });
      return JSON.stringify(fleetOf(['o/has', 'o/none', 'o/denied', 'o/down'], api)) === '["o/has","o/denied","o/down"]';
    }],
    ['statusOf reads gh api\'s real failure line, and nothing from a message without one', () =>
      statusOf('gh: Not Found (HTTP 404)') === 404 && statusOf('gh: Resource not accessible by integration (HTTP 403)\n{"message":"x"}') === 403
      && statusOf('error connecting to api.github.com') === undefined && statusOf(undefined) === undefined],
    ['parseArgs: bare names take the owner, owner/repo is kept, --dry-run is read', () => {
      const a = parseArgs(['--dry-run', '--repos', 'todo, neumark/peterneumark-com'], 'immediately-run');
      return a.dryRun === true && JSON.stringify(a.repos) === '["immediately-run/todo","neumark/peterneumark-com"]' && parseArgs([]).repos === null;
    }],
    ['parseArgs refuses --repos with no list, and any argument it does not know', () => {
      const throws = (argv) => { try { parseArgs(argv); return false; } catch { return true; } };
      return throws(['--repos']) && throws(['--repos', '--dry-run']) && throws(['--repos', ','])
        && throws(['--repos=todo']) && throws(['--dryrun', '--repos', 'todo']) && throws(['todo']);
    }],
    ['templateRevisions reads every revision newest first, and refuses a shallow history', () => {
      const texts = { a1: 'newest', b2: 'older' };
      const git = (cmd, ...rest) => (cmd === 'log' ? 'a1\nb2\n' : texts[rest[0].split(':')[0]]);
      const shallow = (cmd) => (cmd === 'log' ? 'a1\n' : 'only');
      let refused = false;
      try { templateRevisions(shallow); } catch (e) { refused = /unshallow/.test(e.message); }
      return JSON.stringify(templateRevisions(git)) === '["newest","older"]' && refused;
    }],
    ['templateRevisions over this checkout\'s real history includes the 8bf4da0 revision the fixture is', () => {
      let revs;
      // CI checks out with fetch-depth: 0 for this case; only a shallow clone's own
      // refusal is tolerated (a local --depth clone), never any other error.
      try { revs = templateRevisions(); } catch (e) { return /unshallow/.test(e.message); }
      return revs.includes(TEMPLATE_8BF4DA0);
    }],
  ];
  for (const [name, fn] of cases) ok(name, fn());
  return cases.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const ok = (name, cond) => { if (!cond) { console.error(`✗ ${name}`); process.exit(1); } console.log(`  ✓ ${name}`); };
  const n = runOpenStubCases(ok);
  console.log(`open-stub-prs: PASS (${n}/${n})`);
}
