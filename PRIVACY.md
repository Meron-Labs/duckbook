# Privacy

Duckbook is a local-first planner that keeps your notebook on your own computer. It has no Duckbook account, no analytics or telemetry, no ads and no AI features, and the project runs no server that your notebook passes through.

## What stays on your computer

Your pages (tasks, journal lines, reflections, ideas, contacts, settings) are saved in a database file in Duckbook's data folder, inside your user account's application data. Day photos are saved there as separate image files. **Settings → Data → Show folder** shows the exact place.

- The browser version and the Windows desktop app keep separate notebooks. Copying the browser notebook into the desktop app happens only when you ask, and only reads the browser copy.
- The browser version runs a small server that only this computer can reach. Fonts and everything else the app shows are built in.
- A few display choices (paper colour, text size, a running focus timer without the task's text) are kept in the browser or the app window's own storage.
- Photos are resized and saved again as new JPEG files, so camera details stored in the original file, such as location, are not kept.
- The browser version keeps a log file of events such as start-up, backups and sync problems. It is meant never to contain your page text.
- Uninstalling the desktop app does not delete the data folder.

Duckbook keeps a history of changes inside the notebook (sync and merging depend on it), and it keeps automatic backups. Text you delete from a page can therefore still be inside the database file and in backups for some time. There is no tool in the app to erase that history.

## The PIN

The optional 6-digit PIN is an access lock, not encryption. While Duckbook is locked it does not show your pages or photos, and a running focus timer shows no task name in the window title. The files in the data folder stay readable to anyone, or any program, that can open your computer account. Protect your computer account if that matters to you.

When the notebook is unlocked, a running focus timer shows the task's name in the tab or window title, which can be visible in the taskbar or when sharing your screen.

## Google Drive sync (optional)

Sync is off until you connect a Google account in **Settings → Data → Sync with Google Drive**. Your computer then talks to Google directly.

- Duckbook asks Google for one permission, `drive.file`. It lets the app see and change only files it created, not the rest of your Drive.
- It creates a folder named **Duckbook Sync** and writes your notebook there: a small file describing the notebook, files holding the changes made on each computer (these contain your page text, including earlier versions of text you later changed or deleted), and your day photos.
- **These files are not end-to-end encrypted.** Anyone who can open that Google account can read them, and Google stores them under its own privacy policy. Encryption with a recovery code is planned for a later version; it is not available yet.
- When you connect, and again when the stored copy is more than a week old, Duckbook reads the account's name and email address through Drive so Settings can show which account is connected.
- The sign-in tokens, with that name and email address, are kept in a file named `sync-google.json` in the data folder. It is not encrypted, is not part of backups and is never uploaded.
- After you sign in again, Duckbook first checks that the Drive holds the notebook this computer syncs with. If it does not (for example, you signed in with a different Google account), nothing is sent there until you choose to switch back or to set that Drive up as a new place to sync.

To stop:

- The **Sync with Google Drive** switch pauses syncing on this computer and keeps you signed in. Any transfer already under way finishes first; nothing starts after it. Turning the switch on again carries on with the same notebook.
- **Google account → Sign out** also pauses syncing, deletes `sync-google.json` from this computer and asks Google to revoke Duckbook's access. Duckbook tells you whether Google confirmed it. If Google cannot be reached or does not confirm, the sign-in is still removed here, but Google may keep the access until you remove Duckbook in your Google Account under **Third-party connections**.
- Neither of these deletes your pages, backups or photos on this computer, or the files in Drive. To remove the Drive copy, delete the **Duckbook Sync** folder in Drive and empty the Drive trash.

## Desktop app updates

The Windows desktop app asks GitHub, where Duckbook releases are published, whether a newer version exists: shortly after it opens, every few hours while it stays open, and when you press **Check now**. As with any download, GitHub sees your IP address and the request; nothing from your notebook is sent. An update downloads only when you choose **Download** and installs only when you choose to install it, after every page is saved. The download is checked against the checksum published with the release.

## Other connections

- The **Privacy policy** and **Terms** links in Settings open Duckbook's website in your browser, only when you click them.
- If you run the browser version from its source folder, its launcher uses npm the first time to install the building blocks it needs, which downloads them from the npm registry.

Duckbook itself makes no other network connections. In the browser version, what your web browser does on its own is governed by that browser.

## Backing up

- **Settings → Data → Backups:** Duckbook backs up automatically while you write and before it replaces pages, and **Back up now** makes one when you like. Backups sit on the same disk, so they do not survive a lost or broken disk.
- **Settings → Data → Your pages → Export JSON** saves your pages as one readable file, without photos. Keep it somewhere private.
- For a complete copy, including photos and backups, close Duckbook and copy the whole data folder to another drive.
