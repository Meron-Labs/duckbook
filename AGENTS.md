# duckbook: guidelines for coding agents and contributors

A single-user, local-first planner inspired by *The Present Day Planner* (an independent project, not affiliated with The Present Writer). The notebook UI in `src/` is the product core; keep its look and behaviour unless a change is explicitly agreed.

## Before changing anything

- Agree non-trivial changes before writing code: open an issue or agree a plan with a maintainer.
- Keep what was asked for separate from what you recommend. Never present a recommendation as something the maintainer or a user asked for.
- Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing persistence, sync, media or desktop lifecycle boundaries.
- Record the outcome, limits, verification and remaining uncertainty in the issue or pull request, not in new docs.
- Persistence, sync, import and migration changes need an independent check before they are merged. Maintainers review UI changes on a synthetic preview.

## Private data

- The planner holds personal journal and to-do text. Never read, export, upload, or commit real user data. Test with synthetic fixtures only.
- Pages live in SQLite at `%LOCALAPPDATA%\Duckbook` (served by `server/` on `http://localhost:5317`). Never open, copy, or query the real data directory, and never run development servers on port 5317. Use `DUCKBOOK_PORT` with a spare port and `DUCKBOOK_DATA_DIR` with a temp dir.
- The desktop app has its own notebook under Electron's `userData`; it is separate from the browser notebook. Desktop development requires synthetic `DUCKBOOK_DESKTOP_DATA_DIR`, `DUCKBOOK_WEB_DATA_DIR` and `DUCKBOOK_WEB_PORT`; use a spare `DUCKBOOK_DESKTOP_PORT` too. Never launch a test against the installed app's profile or port.
- The earlier version's data is in the browser's `localStorage['duckbook:v1']` at that exact origin. The app only reads it; removal is a user action after a verified move.
- Any change that touches persistence, import, or migration must be non-destructive, show failures visibly, and keep a way to recover (backups before replace, verify after write).
- The PIN is an access lock, not encryption. Don't describe it as more.
- The running server keeps the code it started with. Any change to a page shape or key in `src/lib/schema.ts` must bump `API_LEVEL`, so updated pages refuse to save through an old server. Update instructions must include a server restart (`Duckbook.cmd` detects and restarts a stale server). `npm run test:upgrade` checks this path.
- No telemetry, ads or network calls to third parties (fonts are self-hosted). No AI or cloud calls unless the maintainers explicitly agree otherwise.
- Never use real Google or GitHub credentials, push, publish a release or build an installer unless a maintainer asks for that specific step.

## Commands

```bash
npm ci                 # set ELECTRON_SKIP_BINARY_DOWNLOAD=1 if you do not need Electron
npx vite build         # npm test needs dist/ (desktop-api test serves it)
npm run typecheck
npm test               # node --test: server, storage, PIN, crash safety
npm run build
npm run test:browser   # puppeteer-core + local Chrome, throwaway server on :5399
```

## Conventions

- Develop and complete new features in the local web app first, including focused browser verification and maintainer review. Adapt a completed feature to desktop or other platforms afterward; do not build installers or port an unfinished feature unless explicitly requested. A web-first delivery does not authorize mobile work.
- TypeScript + React 19 + Vite for the UI. The Node 24 server runs `.ts` directly (type stripping, erasable syntax only) with built-in `node:sqlite`.
- `src/lib/schema.ts` is shared by browser and server (no DOM/Node imports). Client state and saving live in `src/lib/store.ts`; views in `src/views/`; shared pieces in `src/components/`.
- Match the surrounding code: small files, few comments, no new dependency without a reason.
- Commits are small and imperative ("Add focus map grid"). Use branches for anything larger than one sitting. `main` must always build.
- `CHANGELOG.md` sections are read by the desktop build as release notes; keep the `## <version> (<date>)` format.
- Verify UI changes in a browser, not just with a typecheck. Keep your own test runs focused on what you changed.
- Docs describe the product and how to work on it. Keep conversations, personal details, session IDs, account or infrastructure IDs and machine-specific paths out of tracked files.
