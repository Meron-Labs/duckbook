# Security policy

## Reporting a problem

Please report security problems privately, not in a public issue.

Use GitHub's private vulnerability reporting for this repository: [**Security** tab → **Report a vulnerability**](https://github.com/Meron-Labs/duckbook/security/advisories/new). That opens an advisory that only you and the maintainers can see. It is the only reporting channel.

If the form doesn't work for you, open a short public issue saying you have a security report, with no details, and we will arrange a private advisory.

Please include what you can:

- The Duckbook version (Settings → Data → App updates shows it in the Windows app), and which Duckbook you use: the Windows app, the browser version started by `Duckbook.cmd`, or a build from source.
- What an attacker could do, and the steps you took to see it.
- Made-up notebook content only. Keep real journal text, real photos and screenshots of real pages out of the report.

Duckbook is a small project, so replies can take a while and there is no guaranteed response time. We will confirm the report, tell you what we decided, and say when a fix ships. Please give us time to release a fix before writing about the problem publicly.

## Supported versions

The latest release only. Fixes ship in a new release; older versions are not patched.

## Context for a report

These are known properties of the design, useful when judging how much a problem matters:

- Duckbook is local-first: notebook pages, photos and backups are stored on your computer. The local server listens on loopback only, checks `Host`, `Origin` and a per-app request header, and the desktop app adds a per-launch token.
- The PIN is an access lock, not encryption. Notebook files, backups and the stored Google sign-in (`sync-google.json`) are not encrypted on disk, so anyone who can read the data folder can read the notebook.
- Optional Google Drive sync is off until you connect a Google account. The app then talks directly to Google over HTTPS and stores notebook files in your own Drive. Sync is not end-to-end encrypted: anyone with access to the connected Google account can read the synced files.
- The installed Windows app contacts GitHub to check for updates on launch, every few hours while it stays open, and when you press Check now. Downloads and installs happen only when you choose. GitHub sees the IP address and request, as with any download; no notebook content is sent.
- The Windows installer is not code-signed, so SmartScreen may warn on a manual install. Updates are checked against the SHA-512 in the release's `latest.yml`, served from the same GitHub release.
- The Google OAuth client built into release installers is an installed-app client. Google treats its secret as public, and sign-in uses PKCE.
- Fonts are self-hosted. Duckbook has no telemetry, ads or AI features, and the project runs no server that receives notebook content.

Reports that only restate the items above (for example, that files are readable by someone who already has your computer account, or that the PIN can be bypassed by editing the database) are not vulnerabilities. Reports about a way to cross one of those boundaries without the access they assume are welcome.
