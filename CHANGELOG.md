# Changelog

Each version's section is its release notes: the build shows it in the app before an update, and the GitHub release uses the same text.

## 0.1.3 (2026-12-05)

- Duckbook is MIT-licensed again from this version, at github.com/Meron-Labs/duckbook.
- Year, an add-on (off by default): look back at starred days and photos, monthly themes and finished goals, then write a June or December review with your own questions. December keeps June's answers in view.
- Star a day beside its date, or a photo in the viewer.
- Photos, an add-on: every Day photo by month, with search, a Starred filter and a timeline.
- Lock a page from its page menu to make it read-only. Pin add-on tabs to the tab row or keep them in its menu.
- Day: notes in up to three columns, plan and habits side by side, and yesterday's unfinished tasks in pencil. Bold, italic and underline in every longer note. Writing size in Settings.
- Fields and pages from a newer version are kept, not dropped. Back up now and Export refuse while an edit is unsaved. Page text stays out of logs and error messages. The Windows app no longer downloads spellcheck dictionaries.
- Drive sync: Settings shows the connected account. A sync stays with the sign-in it began with; after signing in again, nothing is sent until the Drive is checked to hold this notebook. The switch pauses instead of forgetting the notebook, and stops cleanly. Sign out revokes only its own sign-in and says whether Google confirmed it. The header shows saved changes not yet in Drive.
- Text changed on two devices at once is merged automatically; where both wrote in the same place, the text is joined and may need tidying. Changes reach other devices in about 1–2 minutes. Drive files are not end-to-end encrypted.
- Update every syncing device: older versions stop syncing once a 0.1.3 device has synced (API level 12, sync format 5). After updating the web app, restart its server (Duckbook.cmd offers to).
- Older versions cannot open a 0.1.3 notebook, so there is no going back. A backup is made before the upgrade.
- The Windows installer is not code-signed, so SmartScreen may warn on a manual install.

## 0.1.2 (2026-11-14)

- Week shows last week's unfinished plan as faint pencil lines: click one to keep it, or drop it with the ×, by crossing it out, or with Delete. A new week can copy the plan automatically (Settings › Planning).
- Date controls moved onto each page, next to its date; the top bar has the tabs and Settings only.
- Contacts: notes and DISC start blurred in grey until you open them, with a setting for each under Add-ons.
- Day photos: a short handwritten title on the strip, and a caption of up to four lines under the photo.
- Day notes: bold, italic and underline (Ctrl+B/I/U or Markdown-style typing), and a hand-drawn section line from `---`.
- If you sync between devices, update them all: an older version stops syncing, with an update message, once a 0.1.2 device has synced.

## 0.1.1 (2026-11-09)

- Contacts, an add-on page: name, gender, birthday and notes, laid out as an address book with an A–Z index. Birthdays show on the Month and Day pages.
- DISC colours for each person, an option under Contacts: pick a main and a second colour and drag the line between them to set the shares.
- Vietnamese holidays on the calendar, an add-on that works offline, including lunar dates such as Tết. Add your own yearly days from the Month page.
- Month words shrink to fit their square. Set the default size on the Month page; Ctrl+[ and Ctrl+] size one day.
- Windows app: choose the interface size in Settings. Ctrl with + or − no longer changes it, which fixes the app getting stuck at the wrong size.
- If you sync between devices, update them all: an older version stops syncing, with an error, once it receives Contacts or your own days.

## 0.1.0-beta.4 (2026-11-05)

- From the licence change on, Duckbook is licensed under PolyForm Noncommercial 1.0.0. Everything already published under MIT (releases and source) keeps the MIT licence. Third-party licences are unchanged.
- App updates show the new version's notes and a progress bar, explain failures plainly with Try again, and are checked again every few hours while Duckbook is open.

## 0.1.0-beta.3 (2026-11-05)

- The Windows app checks GitHub releases for a new version and installs it when you choose, after saving every page.
- Open source under the MIT licence; the app ships third-party licence notices.

## 0.1.0-beta.2 (2026-11-03, not published)

- Google Drive sync in the Windows app, as in the browser version.
- A save that arrives after the page changed elsewhere is merged instead of refused.

## 0.1.0-beta.1 (2026-10-25)

- First Windows beta: month, week, day and reflection pages, Focus Map, day photos, PIN lock, verified local backups, and JSON export and import.
