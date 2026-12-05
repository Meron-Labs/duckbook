# Duckbook

Duckbook is a quiet, single-user planner. It keeps month, week, day and reflection pages in a paper-like notebook that runs on your own computer. There is no Duckbook account and no hosted service.

Duckbook is local-first: your pages stay on your computer unless you turn on Google Drive sync. It has no telemetry, no ads and no AI features.

Duckbook is inspired by *The Present Day Planner* by The Present Writer. It is an independent, unofficial project, not affiliated with or endorsed by The Present Writer.

## What it does

- Plan the month and week: themes and goals, calendar notes, urgent/important task boxes, habit tracking, and optional copying of unfinished plans into a new week.
- Plan the day: tasks with pomodoro estimates and a focus timer, gratitude, notes in up to three columns with bold, italic and underline, a one-sentence review, up to three photos with titles and captions, and yesterday's unfinished tasks offered in pencil.
- Reflect on the week with prompts, the week's daily sentences, finished work, habits, and the month's theme and goals.
- Star days and photos, and lock a page to make it read-only.
- Optional add-ons: Year (mid-year and end-of-year reviews with your starred days and photos), Photos (every Day photo by month), a Focus Map for impact and difficulty, Contacts with birthdays and DISC colours, and Vietnamese holidays plus your own yearly days.
- Keep data in SQLite and image files on your computer, with verified automatic backups and JSON export and import.
- Optionally sync between computers through your own Google Drive, with no Duckbook server in between.

The Windows app and the browser version keep separate notebooks. The Windows app copies the browser version's pages and photos only when you ask it to.

## Install on Windows

The Windows app is for 64-bit Windows. Open [the latest release](https://github.com/Meron-Labs/duckbook/releases/latest), download `Duckbook-Setup-<version>.exe` from its Assets, and run it. It installs for your Windows user account.

Once installed, Duckbook checks GitHub for newer releases and shows their notes; it downloads and installs an update only when you choose.

## Run from source

You need Node.js 24 or newer and npm.

```bash
npm ci
npm run build && npm start
```

Then open <http://localhost:5317>. On Windows, `Duckbook.cmd` does the same and restarts a server left running from an older version.

Release builds include the Google sign-in client used for Drive sync. A source build needs your own `google-client.json` for that optional feature (see [docs/RELEASING.md](docs/RELEASING.md#google-oauth-client)); the rest of the app works without it.

For development, use a throwaway data folder and a spare port, never your real notebook. [CONTRIBUTING.md](CONTRIBUTING.md) explains how.

## Known limits in this release

- **Google Drive sync is in beta.** It is experimental in this release, so keep your own backups.
- **Sync merges edits on its own.** If you change the same text on two computers before they sync, Duckbook combines both edits character by character instead of asking you to choose. Where both computers changed the same spot, the two versions end up joined together and may need tidying by hand. For other values, such as a ticked box or a setting, the most recent change wins.
- **Sync is not instant.** Changes usually reach your other computers within 1–2 minutes.
- **Two computers starting a notebook at the same moment.** If two computers start a new notebook in the same empty Drive within seconds, each looks again after uploading its notebook file and the one with the newer file stops with a message, changing nothing. If Drive is slow to list the other file, both can go ahead; the next sync that sees both stops the newer one with a "Drive doesn't have this notebook" message, but changes both have already sent are mixed in that Drive. Start the notebook on one computer first, and join from the others.
- **Drive sync is not end-to-end encrypted.** Anyone who can open your Google account can read the synced files. Encryption is planned for a later version.
- **The Windows installer is not code-signed**, so Windows SmartScreen warns when you install it by hand.
- **The PIN is an access lock, not encryption.** It hides your pages in the app, but the notebook files on disk are readable by anyone who can open your computer account.
- **No downgrade.** Older versions cannot open a notebook that 0.1.3 has opened. Every computer that syncs needs 0.1.3 or newer, and the browser version's server needs a restart after an update. Close Duckbook tabs left open from 0.1.2 too: such a tab still runs the old sync and can send waiting changes to an account you sign in with afterwards.

[PRIVACY.md](PRIVACY.md) describes what is stored where and every network connection Duckbook makes.

## Contributing and security

Contributions are welcome within the project's quiet scope. Read [CONTRIBUTING.md](CONTRIBUTING.md) before starting, and agree non-trivial changes first. Report security problems privately as described in [SECURITY.md](SECURITY.md), never with real journal text or screenshots of real pages.

## Licence

Duckbook is released under the [MIT licence](LICENSE). Third-party components keep their own licences; the Windows app ships their notices.
