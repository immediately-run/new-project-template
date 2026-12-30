// The "Build cache zip" step of zip-cache.yml, run for real against a stub `npx` (R3-1441).
// Two properties the step must keep now that it tees cache-zip's output: a failing
// cache-zip still fails the step (it runs under GitHub's default `bash -e`, without
// pipefail unless the script sets it), and a zip that ships without the self-hosted SDK
// or a pinned npm package is flagged on the run with a ::warning::.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stepScript } from './site-files.test.mjs';

const JOB = new URL('../.github/workflows/zip-cache.yml', import.meta.url);
const EXPR = {
  'github.ref_name': 'main',
  'github.sha': 'abc123',
  'steps.kept.outputs.refs': '',
  'github.repository_owner': 'owner',
  'github.event.repository.name': 'repo',
  'github.event.repository.default_branch': 'main',
};

/** Run the step with `npx` replaced by a stub printing `out` and exiting `code`. */
const runStep = (out, code) => {
  const script = stepScript(readFileSync(JOB, 'utf8'), 'Build cache zip').replace(
    /\$\{\{\s*([^}]+?)\s*\}\}/g,
    (_, expr) => {
      if (!(expr in EXPR)) throw new Error(`unmapped expression ${expr}`);
      return EXPR[expr];
    },
  );
  const dir = mkdtempSync(join(tmpdir(), 'build-cache-zip-'));
  try {
    const npx = join(dir, 'npx');
    writeFileSync(npx, `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(out)}\nexit ${code}\n`);
    chmodSync(npx, 0o755);
    // GitHub's default for a `run:` step on Linux: bash --noprofile --norc -e {0}.
    return spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', script], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Runs every case through `ok(name, cond)`; returns the case count. */
export function runBuildCacheZipCases(ok) {
  const failing = runStep('Error: closure inconsistency', 1);
  ok('a failing cache-zip fails the build step, though its output is teed', failing.status !== 0);

  const omitted = runStep('  selfhost:      none (@immediately-run/sdk@0.93.0 fetch failed)', 0);
  ok('a zip without the self-hosted SDK keeps the step green', omitted.status === 0);
  ok(
    'and raises a warning naming the ref and the reason',
    /::warning::main\.zip ships WITHOUT the self-hosted SDK: selfhost: +none \(@immediately-run\/sdk@0\.93\.0 fetch failed\)/.test(
      omitted.stdout,
    ),
  );

  const missing = runStep("  · not carried as npm's own bytes, so fetched at boot: react@19.3.1 (HTTP 503)", 0);
  ok(
    'a missing npm copy warns for each built ref and keeps the step green',
    missing.status === 0 && ['main', 'abc123'].every((ref) =>
      missing.stdout.includes(`::warning::${ref}.zip is missing pinned npm packages`)),
  );

  const quiet = [
    "  bundled pkgs:  6 carried as npm's own bytes, 2323.5 KB",
    '  selfhost:      @immediately-run/sdk@0.93.0 — 119 files, 117 compiled',
    '  selfhost:      none (no concrete @immediately-run/sdk declaration)',
  ].map((line) => runStep(line, 0));
  ok('a zip that carries the SDK, or an app pinning none, raises no warning', quiet.every((r) => r.status === 0 && !/::warning::/.test(r.stdout)));
  return 5;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0;
  const n = runBuildCacheZipCases((name, cond) => { if (!cond) { failed += 1; console.error(`  ✗ ${name}`); } else console.log(`  ✓ ${name}`); });
  console.log(`build-cache-zip: ${failed ? 'FAIL' : 'PASS'} (${n - failed}/${n})`);
  process.exit(failed ? 1 : 0);
}
