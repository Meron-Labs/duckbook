# Contributing

Duckbook is a quiet, single-user paper planner. Bug reports, fixes and small UI improvements that keep the notebook's look and feel are the most useful contributions. Thank you for helping.

## Before you start

- Agree non-trivial changes before building them: open an issue, or agree a plan with a maintainer. That includes new features, new dependencies, and anything that changes how pages are stored.
- Read [AGENTS.md](AGENTS.md) for the working rules (it applies to people and coding agents alike), and [ARCHITECTURE.md](ARCHITECTURE.md) before touching persistence, sync, media or the desktop lifecycle.
- Keep scope tight. UI polish and bug fixes are welcome; a broader feature usually needs its own issue and explicit agreement.
- Duckbook stays local-first, with no telemetry, ads, AI features or third-party network calls. A proposal that would add any of these needs explicit agreement before any work starts.

## Local setup

You need Node.js 24 or newer (see `engines` in `package.json`) and npm.

```bash
npm ci              # set ELECTRON_SKIP_BINARY_DOWNLOAD=1 if you don't need Electron
npm run typecheck   # app, server and desktop TypeScript projects
npm run build       # typecheck, then Vite build into dist/
```

`npm run dev` starts Vite for layout and styling work. The notebook API is same-origin and there is no Vite proxy, so the Vite server cannot load or save pages. Use the built local server whenever your change reads or writes notebook data.

For a development notebook, use a throwaway data folder and a spare port, never the default port 5317:

```bash
# macOS / Linux
DUCKBOOK_DATA_DIR=/tmp/duckbook-dev DUCKBOOK_PORT=5401 npm start
```

```powershell
# Windows PowerShell
$env:DUCKBOOK_DATA_DIR="$env:TEMP\duckbook-dev"; $env:DUCKBOOK_PORT=5401; npm start
```

Then open `http://localhost:5401`.

Desktop work also needs its own `DUCKBOOK_DESKTOP_DATA_DIR`, `DUCKBOOK_WEB_DATA_DIR`, `DUCKBOOK_WEB_PORT` and a spare `DUCKBOOK_DESKTOP_PORT`.

### Keep real notebook content out of the repo

- Pages live outside this repository, in the app-data folder that `server/paths.ts` resolves (`%LOCALAPPDATA%\Duckbook` on Windows). Never open, copy, export or query that folder while working on a change, and never point a development server or a test at it.
- Use synthetic fixtures. Never commit journal text, real photos, exports, backups, or screenshots of real pages.
- Never commit `google-client.json` (the Google OAuth client) or any `.env` file; both are ignored by git. Drive sync is optional and the rest of the app works without it.

## Tests

```bash
npx vite build         # npm test needs dist/
npm test               # node --test: server, storage, PIN, crash safety
npm run test:browser   # browser end-to-end, needs a local Chrome
npm run test:upgrade   # upgrade path that enforces the API_LEVEL bump
npm run test:sync      # Google Drive sync against a fake Google
npm run site:build && npm run test:site   # the static website
npm run desktop:test   # desktop app (Windows)
```

The browser suites are slow and need Chrome or Edge installed (they drive it through `puppeteer-core`). Keep a local run focused on what you changed: `npm run typecheck`, `npm run build` and `npm test` cover most changes.

CI runs `npm run typecheck`, `npx vite build`, `npm test`, `npm run desktop:bundle` and `npm run site:build` on Windows with Node 24.

## Changing code

- `src/lib/schema.ts` is shared by the browser and the server. If you change a page shape or key, bump `API_LEVEL` so updated pages refuse to save through an older running server, and say in the PR that the server has to restart.
- Persistence, import and migration changes must be non-destructive: keep a recovery path, verify after writing, and show failures instead of dropping content.
- The PIN is an access lock, not encryption. Don't describe it as more.
- Fonts are self-hosted. Don't add calls to third-party services.
- Verify UI changes in a browser, not only with a typecheck.
- Match the surrounding code: small files, few comments, no new dependency without a reason.
- Add a line to [CHANGELOG.md](CHANGELOG.md) for anything a user would notice. Keep its `## <version> (<date>)` headings: the desktop build reads them as release notes.

## Pull requests

- Small commits with imperative messages (for example "Add focus map grid"). Use a branch for anything longer than one sitting; `main` must always build.
- One topic per pull request, with the agreeing issue linked.
- Describe what you ran and what you saw, not just what changed.
- Fill in the pull request template and delete the checks that don't apply.

## Bug reports and ideas

Use the issue templates. For a bug, include the Duckbook version (Settings → Data → App updates shows it in the Windows app), which Duckbook you use (Windows app, the browser version started by `Duckbook.cmd`, or built from source), and the steps that reproduce it. Describe your journal text rather than pasting it, or use made-up text.

Security problems go to the private report described in [SECURITY.md](SECURITY.md), never to a public issue.

## Licence

Duckbook is released under the [MIT licence](LICENSE). By contributing you agree that your contribution is licensed under the same terms.
