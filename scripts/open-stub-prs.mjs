#!/usr/bin/env node
// open-stub-prs.mjs (R3-1333) — the fleet migration onto the cache.yml stub.
//
// WHY. Since R3-1332 the cache job lives once, in this repo's
// `.github/workflows/zip-cache.yml`, and a repo's `cache.yml` should be the stub
// `zip-cache-stub.mjs` renders, calling it at `@main`. Until a repo carries the
// stub it runs its own by-value copy, frozen at whatever CLI it pinned: 0.9.1's
// toolchain stamp no longer matches the sandbox's, so every pre-transpiled
// artifact in those zips is ignored and every cold load transpiles live
// (R3-1317), and none of them has R3-897's keep-set (R3-1331).
// ZIP_CACHE_AUTOMATION_SPEC §4 *Distribution*, §8.
//
// WHAT IT DOES. For each repo carrying `.github/workflows/cache.yml` (the drift
// check's own listing, or `--repos`), it opens one PR on branch `zip-cache-stub`
// replacing the file with `renderStub(opts)`. An open PR on that branch is
// updated, never duplicated. One line per repo: `opened <url>`, `updated <url>`,
// `current`, `would open`/`would update` (dry run) or `skipped <reason>`.
//
// WHICH OLD COPIES ARE SAFE TO REPLACE. A copy is migrated only when, comments
// aside, it is one of this repo's own historical cache.yml revisions — with
// three differences allowed, because the stub carries each of them: its push
// branches, its CLI pin (the shared job pins the CLI now), and its landing page
// (moved to `.github/cache-landing.html` when it is not the template's). Any
// other difference is a hand-made change, printed as `skipped custom …` and
// never dropped silently.
//
//   node scripts/open-stub-prs.mjs --dry-run
//   node scripts/open-stub-prs.mjs --repos todo,neumark/peterneumark-com
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseStub, renderStub } from './zip-cache-stub.mjs';
import { listRepos } from './check-workflow-drift.mjs';

export const WORKFLOW = '.github/workflows/cache.yml';
export const LANDING_PATH = '.github/cache-landing.html';
export const BRANCH = 'zip-cache-stub';
export const TITLE = 'cache.yml calls the shared zip-cache.yml (R3-1333)';
const OWNER = process.env.DRIFT_OWNER ?? 'immediately-run';

const HEREDOC_OPEN = /^\s*cat > _site\/index\.html <<'HTML'$/;

/**
 * A by-value cache.yml reduced to what decides whether it is a template copy:
 * comments and blank lines dropped, the push branches and CLI pin replaced by
 * placeholders, and the landing heredoc lifted out. `landing` is the heredoc's
 * HTML with its indentation removed, or null when the file writes none.
 */
export function shapeOf(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const body = [];
  let landing = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/\s+$/, '');
    if (HEREDOC_OPEN.test(line)) {
      const html = [];
      for (i += 1; i < lines.length && lines[i].trim() !== 'HTML'; i += 1) html.push(lines[i].replace(/\s+$/, ''));
      const indent = Math.min(...html.filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length));
      landing = `${html.map((l) => l.slice(indent)).join('\n')}\n`;
      body.push('<<LANDING>>');
      continue;
    }
    if (/^\s*#/.test(line) || line.trim() === '') continue;
    body.push(line
      .replace(/^(\s*branches: )\[[^\]\n]*\]$/, '$1[<BRANCHES>]')
      .replace(/@immediately-run\/cli@[^\s'"]+/gi, '@immediately-run/cli@<PIN>'));
  }
  const b = /^ {4}branches: \[([^\]\n]*)\]$/m.exec(text);
  const branches = b ? b[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : null;
  return { body: body.join('\n'), landing, branches };
}

/**
 * What to do with one repo's cache.yml. PURE.
 *   { kind: 'current' }                              — already the stub
 *   { kind: 'migrate', opts, files }                 — files: { path: content }
 *   { kind: 'skip', reason }                         — a hand-made difference
 * `revisions` are this repo's historical cache.yml texts, newest first.
 */
export function classify(text, revisions) {
  if (parseStub(text) !== null) return { kind: 'current' };
  const mine = shapeOf(text);
  const shapes = revisions.map(shapeOf);
  const match = shapes.find((r) => r.body === mine.body);
  if (!match) return { kind: 'skip', reason: `custom ${firstDifference(mine.body, shapes)}` };
  if (!mine.branches) return { kind: 'skip', reason: 'custom push trigger (no on.push.branches list)' };
  const files = {};
  let landingHtml = '';
  if (mine.landing !== null && mine.landing !== match.landing) {
    landingHtml = LANDING_PATH;
    files[LANDING_PATH] = mine.landing;
  }
  const opts = { branches: mine.branches, landingHtml };
  try {
    files[WORKFLOW] = renderStub(opts);
  } catch (err) {
    return { kind: 'skip', reason: `custom ${err.message}` };
  }
  return { kind: 'migrate', opts, files };
}

/** The repo's first line that no revision shares at that position, against the
 *  revision it follows longest — enough for a person to find the hand edit. */
function firstDifference(body, shapes) {
  const mine = body.split('\n');
  let best = { at: -1, rev: [] };
  for (const s of shapes) {
    const rev = s.body.split('\n');
    let at = 0;
    while (at < mine.length && at < rev.length && mine[at] === rev[at]) at += 1;
    if (at > best.at) best = { at, rev };
  }
  if (best.at >= mine.length) return `(missing ${JSON.stringify(best.rev[best.at]?.trim() ?? '')})`;
  return `line ${JSON.stringify(mine[best.at].trim().slice(0, 100))}`;
}

const prBody = (opts) => `Replaces this repo's by-value \`cache.yml\` with the stub that calls \`immediately-run/new-project-template/.github/workflows/zip-cache.yml@main\` (\`ZIP_CACHE_AUTOMATION_SPEC\` §4 *Distribution*, §8). Rendered by new-project-template \`scripts/zip-cache-stub.mjs\`; opened by \`scripts/open-stub-prs.mjs\` (roadmap R3-1333).

**Why.** The old copy pins its own \`@immediately-run/cli\`. A CLI whose transpiler differs from the deployed sandbox's stamps every pre-transpiled artifact with a hash the sandbox ignores, so this app's cold loads transpile live (R3-1317). The shared job pins the CLI in one place and carries R3-897's keep-set.

**What changes.** Only \`.github/workflows/cache.yml\`${opts.landingHtml ? `, plus this repo's own landing page moved verbatim to \`${opts.landingHtml}\`` : ''}. Push branches kept: \`${opts.branches.join(', ')}\`.

**Merge order.** Not before new-project-template's \`main\` ruleset (R3-1335) is in force: once merged, the template's \`main\` runs here with \`pages: write\`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
`;

const COMMIT_MESSAGE = `${TITLE}\n\nReplaces the by-value copy with the stub rendered by new-project-template\nscripts/zip-cache-stub.mjs (ZIP_CACHE_AUTOMATION_SPEC §8).\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n`;

/**
 * Migrate one repo. `api(method, path, body?)` returns parsed JSON or throws an
 * Error carrying `.status` (the HTTP code, when there was one). Returns
 * `{ line, skipped }`; never throws for a per-repo failure.
 */
export function migrateRepo(full, { api, revisions, dryRun = false }) {
  try {
    const repo = api('GET', `repos/${full}`);
    if (repo.archived) return { line: 'skipped archived', skipped: true };
    const base = repo.default_branch;
    let text;
    try {
      const file = api('GET', `repos/${full}/contents/${WORKFLOW}?ref=${encodeURIComponent(base)}`);
      text = Buffer.from(file.content, 'base64').toString('utf8');
    } catch (err) {
      if (err.status === 404) return { line: `skipped no ${WORKFLOW}`, skipped: true };
      throw err;
    }
    const verdict = classify(text, revisions);
    if (verdict.kind === 'current') return { line: 'current', skipped: false };
    if (verdict.kind === 'skip') return { line: `skipped ${verdict.reason}`, skipped: true };

    const owner = full.split('/')[0];
    const open = api('GET', `repos/${full}/pulls?head=${encodeURIComponent(`${owner}:${BRANCH}`)}&state=open`);
    // A re-run must not force-push a fresh commit onto a branch that already
    // carries the files: that re-triggers CI and stales the review on every
    // open PR (review r1 on #33). Compare first; write only on a difference.
    if (open.length && branchCarries(full, verdict.files, api)) return { line: `current ${open[0].html_url}`, skipped: false };
    if (dryRun) return { line: open.length ? `would update ${open[0].html_url}` : 'would open', skipped: false };

    // One commit on the default branch's head, carrying every file.
    const head = api('GET', `repos/${full}/git/ref/heads/${encodeURIComponent(base)}`).object.sha;
    const baseTree = api('GET', `repos/${full}/git/commits/${head}`).tree.sha;
    const tree = api('POST', `repos/${full}/git/trees`, {
      base_tree: baseTree,
      tree: Object.entries(verdict.files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    }).sha;
    const commit = api('POST', `repos/${full}/git/commits`, { message: COMMIT_MESSAGE, tree, parents: [head] }).sha;
    let branchExists = true;
    try {
      api('GET', `repos/${full}/git/ref/heads/${BRANCH}`);
    } catch (err) {
      if (err.status !== 404) throw err;
      branchExists = false;
    }
    if (branchExists) api('PATCH', `repos/${full}/git/refs/heads/${BRANCH}`, { sha: commit, force: true });
    else api('POST', `repos/${full}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit });

    if (open.length) return { line: `updated ${open[0].html_url}`, skipped: false };
    const pr = api('POST', `repos/${full}/pulls`, { title: TITLE, head: BRANCH, base, body: prBody(verdict.opts) });
    return { line: `opened ${pr.html_url}`, skipped: false };
  } catch (err) {
    return { line: `skipped ${err.status ? `HTTP ${err.status}` : 'error'}: ${String(err.message).split('\n')[0]}`, skipped: true };
  }
}

/** Whether branch BRANCH already holds exactly `files`. A file it lacks is a difference. */
export function branchCarries(full, files, api) {
  for (const [path, content] of Object.entries(files)) {
    let file;
    try {
      file = api('GET', `repos/${full}/contents/${path}?ref=${BRANCH}`);
    } catch (err) {
      if (err.status === 404) return false;
      throw err;
    }
    if (Buffer.from(file.content, 'base64').toString('utf8') !== content) return false;
  }
  return true;
}

/**
 * Which listed repos are in the fleet: those carrying cache.yml. A read that
 * fails for any reason but 404 keeps the repo in, so `migrateRepo` reports it as
 * `skipped HTTP <n>` and the run goes on; one repo's 403 or 5xx must never abort
 * the whole run (review r1 on #33).
 */
export function fleetOf(repos, api) {
  return repos.filter((full) => {
    try {
      api('GET', `repos/${full}/contents/${WORKFLOW}`);
      return true;
    } catch (err) {
      return err.status !== 404;
    }
  });
}

/** `--repos a,owner/b` and `--dry-run`. `repos` is null when the listing should be used. */
export function parseArgs(argv, owner = OWNER) {
  // Strict: a misspelt `--dryrun` or a `--repos=x` must never fall through to a
  // real write over the whole fleet (review r2 on #33).
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') continue;
    if (argv[i] === '--repos') { i += 1; continue; }
    throw new Error(`unknown argument ${JSON.stringify(argv[i])} — usage: open-stub-prs.mjs [--repos a,owner/b] [--dry-run]`);
  }
  const at = argv.indexOf('--repos');
  let repos = null;
  if (at >= 0) {
    const value = argv[at + 1];
    if (!value || value.startsWith('--')) throw new Error('--repos needs a comma-separated list of repos');
    repos = value.split(',').map((s) => s.trim()).filter(Boolean).map((r) => (r.includes('/') ? r : `${owner}/${r}`));
    if (repos.length === 0) throw new Error('--repos needs at least one repo');
  }
  return { repos, dryRun: argv.includes('--dry-run') };
}

/** The HTTP status in a `gh api` failure's output (`gh: Not Found (HTTP 404)`), or undefined. */
export function statusOf(output) {
  const m = /\(HTTP (\d{3})\)|HTTP (\d{3})/.exec(output ?? '');
  return m ? Number(m[1] ?? m[2]) : undefined;
}

/** Run over many repos; one failure never stops the rest. Returns the exit code. */
export function run(repos, deps, print = console.log) {
  let skipped = 0;
  for (const full of repos) {
    const r = migrateRepo(full, deps);
    if (r.skipped) skipped += 1;
    print(`${full}: ${r.line}`);
  }
  print(`${repos.length} repo(s), ${skipped} skipped`);
  return skipped ? 1 : 0;
}

/** `gh api` as `api(method, path, body)`. */
export function ghApi(method, path, body) {
  try {
    const out = execFileSync('gh', ['api', '-X', method, path, ...(body ? ['--input', '-'] : [])], {
      encoding: 'utf8', input: body ? JSON.stringify(body) : undefined, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
    });
    return out.trim() ? JSON.parse(out) : null;
  } catch (err) {
    const msg = `${err.stderr ?? ''}${err.stdout ?? ''}`;
    const e = new Error(msg.trim().split('\n')[0] || err.message);
    e.status = statusOf(msg);
    throw e;
  }
}

/** This checkout's own historical cache.yml texts, newest first. Needs history:
 *  a shallow clone has one revision, which would skip every old copy. */
// git runs in this script's own repo, whatever the caller's cwd: from inside
// another repo it would read THAT repo's history as the template's (review r2).
const TEMPLATE_ROOT = fileURLToPath(new URL('..', import.meta.url));
export function templateRevisions(git = (...a) => execFileSync('git', a, { cwd: TEMPLATE_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) {
  const shas = git('log', '--format=%H', 'HEAD', '--', WORKFLOW).split('\n').filter(Boolean);
  if (shas.length < 2) throw new Error(`only ${shas.length} revision(s) of ${WORKFLOW} in this checkout — run \`git fetch --unshallow\``);
  return shas.map((sha) => git('show', `${sha}:${WORKFLOW}`));
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (isMain) {
  const { repos, dryRun } = parseArgs(process.argv.slice(2));
  // The listing has every public repo; a repo with no cache.yml is not in the fleet.
  const fleet = repos ?? fleetOf(listRepos().map((r) => `${OWNER}/${r}`), ghApi);
  process.exit(run(fleet, { api: ghApi, revisions: templateRevisions(), dryRun }));
}
