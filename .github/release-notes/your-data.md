## Your data

- **No telemetry, analytics or crash uploads.** MDX itself doesn't collect anything about you or your documents.
- **The internet only when you ask.** MDX connects to the internet only when you open a web address, follow a link to another web document, open a web document from recent files or favourites, or refresh or fetch one again. Each time it asks over HTTPS for that document only, and follows the site's redirects, which can lead to another site. For a repository home address it may try more than one README location. It names itself as `MDX` and sends no cookies, sign-in details, referrer or language; a refresh sends back the version tag or date the site gave for its copy. The site sees your IP address, as with any request, and Windows may fetch the details it needs to check the site's certificate. Addresses on your local network are refused unless your organisation allows them. Your own files never make MDX connect.
- **Offline copies of web documents.** MDX keeps a copy of each web document you open in `%LOCALAPPDATA%\getaxtools\MDX\Cache\remote`, and once all copies pass 100 MB removes the least recently used ones first. Copies for open tabs are always kept, so the folder can grow past 100 MB while many web tabs are open. Web tabs that were open come back from these copies after a restart, without connecting. Clear All Data removes them.
- **No account.** Nothing to sign up for.
- **Local storage only.** Tabs, favourites and recent files are saved in `%APPDATA%\getaxtools\MDX` on your PC.

### Protected notes

A Notes workspace can have one protected section. It opens only with your password, your recovery key or, if you turn on **Remember on this PC**, a key that Windows Credential Manager keeps for your Windows account on this PC. MDX never saves the password.

What protection covers:

- **Encrypted on disk.** Each protected note's text, title and folder, and the pictures you paste or drop into it, are encrypted (XChaCha20-Poly1305) with a random key, and that key is locked with a key made from your password by Argon2id. The files have random names. Someone with a copy of the folder - a backup, a cloud folder or a lost drive - cannot read the notes' text, titles, folders or picture names. They can see how many files the section holds, roughly how large each one is, and when and how often each was saved. They can also see which ways to unlock it are set up, such as how many PCs remember it.
- **Kept out of the rest of MDX.** Protected notes are left out of notes search and tags, Find in Folders, backlinks, link suggestions, recent files, favourites, the Jump List, the tabs reopened at start and the workspace file made by Export Workspace. The window title does not show their names.
- **Locked when you start.** MDX always starts with the section locked. Locking it closes its tabs in every window.
- **Copying and screen capture.** Text you copy from a protected note stays out of Windows clipboard history and is cleared from the clipboard when the section locks, unless you have copied something else since. If MDX crashes or is ended by force, the clipboard is not cleared. While a protected note is on screen, screenshots, recordings and screen sharing leave the MDX window out. You can turn this off in Settings.
- **Older copies.** If an older copy of the section comes back, for example from a backup or a cloud folder's version history, MDX tells you when you unlock. A PC that has not opened the section before cannot tell.
- **Printing and exporting** ask first, because the printout or file is not protected.

What it does not cover:

- **A lost password and recovery key.** If you lose both, nobody can open the notes again, not even the makers of MDX.
- **Your PC while the section is unlocked.** Anyone using your Windows account, and any program running as you, can read what MDX shows and what you copy.
- **Remember on this PC.** While it is on, anyone using your Windows account on this PC can unlock the section without the password.
- **An older copy and its password.** An older copy of the section, from a backup or a cloud folder's version history, still opens with the password and recovery key it had then.
- **Windows' own files.** The page file, the hibernation file and crash dumps can hold text from an unlocked section. Turn on BitLocker or Device encryption to protect them. Windows' diagnostic data settings decide whether crash reports are sent to Microsoft.
- **Copies outside the section.** MDX does not wipe printouts, exported files, earlier plain copies of a note, the original of a picture you drop in, or what backups and cloud version history kept of them.

Check a download: compare its SHA-256 hash with `SHA256SUMS.txt`, or verify its build provenance with `gh attestation verify <file> --repo getaxtools/MDX`.
