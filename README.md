# immediately.run — starter template

A ready-to-run starter for building apps on
[immediately.run](https://immediately.run): React + TypeScript + Vite, wired to
the brand design system, with the project layout immediately.run expects.

## Try it instantly

Try this template on [immediately.run](https://immediately.run/present/github/immediately-run/new-project-template/main/files/src/App.tsx)

## After you create your own repo (2 minutes)

`gh repo create --template` copies files verbatim — it does **not** rewrite
anything that mentions this repo, so do these once:

- [ ] **Replace the "Try it" link above** with your own app:
      `https://immediately.run/present/github/<owner>/<repo>/main/files/src/App.tsx`
- [ ] **Set your app's `<title>`** in `index.html` (it still says
      "My immediately.run app").
- [ ] **Name your app** in `package.json` (`"name"` + the storage starter's
      `createSpace({ name: ... })` in `src/lib/store.ts`).

## Use this template

1. Create a new repo from this template (or copy the files).
2. `npm install`
3. `npm run dev` and start editing `src/App.tsx`.
4. Push to GitHub and open it on immediately.run with the link above.

## Fast loading on immediately.run (auto-cache)

immediately.run normally reads your sources from the GitHub API, which is slow
and rate-limited for anonymous visitors. This template ships a GitHub Action
([`.github/workflows/cache.yml`](./.github/workflows/cache.yml)) that, on every
push to `main`, builds a pre-cached zip of your repo and publishes it to your
repo's **own GitHub Pages**. The file is a short stub: the job itself lives in
this template's
[`.github/workflows/zip-cache.yml`](./.github/workflows/zip-cache.yml), called at
`@main`, so a fix to it reaches every repo on its next run. Don't edit the stub
by hand; to serve your own Pages root page, pass `landing-html: <path>`, and to
publish more files beside it (favicons, a preview image, `llms.txt`), pass
`site-files: '<path> <path> …'`: each is served at the Pages root under its own
file name (render the stub with `scripts/zip-cache-stub.mjs`). immediately.run finds it automatically at
`https://<owner>.github.io/<repo>/cached_repositories/main.zip` — or, for a
commit-pinned library dependency, `cached_repositories/<sha>.zip` — and loads from
there — falling back to the API if it's missing.

The cache also embeds a manifest sidecar, so visitors can push edits back to
GitHub even when the app was loaded from the zip.

### Enable the cache (one-time)

> **Make the repo public.** GitHub's *Create a new repository* form (including
> *Use this template*) defaults to **Private**. A private repo gets no Pages and,
> on the Free plan, cannot read the org secrets, so the cache never publishes.

For a repo in your **own** GitHub account or org, there's a single one-time step:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. Push to `main` (or re-run the **Cache for immediately.run** workflow from the
   Actions tab).

That's it — no tokens and no secrets to configure. The workflow builds the zip and
publishes it to your repo's Pages; immediately.run finds it automatically on the
next load. The first publish can lag a push by up to ~10 minutes of GitHub Pages
CDN caching. If the app still loads from the API, check that the workflow run
succeeded and that Pages shows a green **github-pages** deployment.

> **immediately-run org repos** skip even that step. The org deploy App's
> `DEPLOY_APP_ID` / `DEPLOY_APP_PRIVATE_KEY` secrets are scoped to **all**
> repositories in the org, so on a fresh repo the token-mint step runs and
> `configure-pages` provisions Pages on the very first push — no manual step at
> all. Two repos this does *not* cover: one outside the org (no App — the manual
> step above is the path), and a **private** one, where neither half works on the
> Free plan — org secrets are not readable by private repos, and Pages needs a
> public repo. An app repo should be public.

### Troubleshooting: "Create Pages site failed: Resource not accessible by integration"

The workflow ran before Pages was enabled and the repo can't mint an
enablement token — it is outside the `immediately-run` org, or the org deploy
App is not installed on it. Enable Pages once by hand, then re-run:

```bash
gh api -X POST repos/<owner>/<repo>/pages -f build_type=workflow
gh workflow run cache.yml
```

(Or in the browser: **Settings → Pages → Source: GitHub Actions**, then re-run
the **Cache for immediately.run** workflow from the Actions tab.)

### Troubleshooting: the app loads slowly / "via GitHub API"

1. **Check that the zip is published.** Replace `<owner>` and `<repo>` with
   your current GitHub owner and repository name:

   ```bash
   curl -sI https://<owner>.github.io/<repo>/cached_repositories/main.zip
   ```

   Expect `200` and a zip-family `Content-Type`: `application/zip`,
   `application/x-zip-compressed`, or `application/octet-stream`. These headers
   confirm the zip is served, not that immediately.run accepted it.
2. **Have you renamed the repo?** The cached zip's manifest still names the
   old repo. immediately.run refuses that zip and falls back to the GitHub API
   on every load until the cache is rebuilt. From your repo checkout, run
   `gh workflow run cache.yml` (or push any commit to `main`) to publish a zip
   with the new name.
3. **Check for a failed cache run.** In your GitHub repo, open
   **Actions → Cache for immediately.run → latest run** and inspect the failed
   step. If Pages wasn't enabled, follow the Pages troubleshooting steps
   above, then re-run the workflow.

### Always run the newest commit

By default (`"optimistic"`) the cached version boots at once and immediately.run
checks in the background whether it is behind `main`, offering a refresh if it is.
If your app must always run the very latest commit, set the policy to `"strict"`
in `package.json`:

```jsonc
{
  "immediately.run": {
    "requireLatest": "strict"
  }
}
```

`requireLatest` is a string, not a boolean: `"stale_ok"` always serves the cache,
`"optimistic"` is the default described above, and `"strict"` holds the launch
until the newest commit is confirmed, at the cost of one freshness check per launch.

## How it's organized

immediately.run renders the **default export of `src/App.tsx`** — that's the
entry point, not `main.tsx`.

```
src/
  main.tsx              # local vite dev/build entry only — immediately.run IGNORES this
  App.tsx               # ROOT: default export + imports the global CSS
  index.css             # fonts, design tokens (dark + light), resets
  App.css               # layout + component styles
  mdx.d.ts              # type shim so `import X from './x.mdx'` works
  components/           # one default-exported React component per file
  data/                 # typed data arrays (NO components/JSX here)
  hooks/                # custom hooks (NO components here)
  assets/               # images you import, e.g. import logo from './assets/logo.png'
```

The included page shows the core patterns: a data array mapped to cards
(`data/features.ts` → `components/Features.tsx`), a custom hook
(`hooks/useTheme.ts` → `components/ThemeSwitch.tsx`), and local React state
(`components/Counter.tsx`).

## Filesystem access (`fs`)

immediately.run apps can read and write a filesystem by importing `fs` (async
only — `fs.promises.*` and callback style). This template has local-dev support
for it built in via [`@immediately-run/dev-fs`](https://github.com/immediately-run/dev-fs),
a Vite plugin (already wired into `vite.config.ts`) that bridges the same
filesystem to your real local disk during `vite dev`. See that repo for the
supported API and details.

```ts
import fs from 'fs'

await fs.promises.writeFile('/data/notes.txt', 'hello', 'utf8')
const text = await fs.promises.readFile('/data/notes.txt', 'utf8')
```

`main.tsx` runs a one-off round-trip smoke test in dev — check the browser
console for the `[dev-fs]` group, and delete it freely.

## The rules that keep it working on immediately.run

See [`CLAUDE.md`](./CLAUDE.md) for the full list. The essentials:

- **Global CSS is imported from `App.tsx`, never only from `main.tsx`.**
- **A file that exports a component exports *only* components** — data, consts,
  and helpers go in `data/`, `hooks/`, or `lib/`. `npm run lint` enforces this.
- **Pull colors, fonts, radii, and shadows from the tokens in `index.css`**
  rather than hard-coding values.

## Develop

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev      # local dev server
npm run build    # tsc -b && vite build — must pass with no type errors
npm run lint     # eslint — enforces the React Fast Refresh / HMR rule
npm run preview  # serve the production build
```
