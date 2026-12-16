# Features

Everything MDX - Markdown Explorer does today, and what's planned next.

This page is the long version. The [README](README.md#features) has the short tour with screenshots, and the [CHANGELOG](CHANGELOG.md) records what landed in each release.

MDX is pre-1.0 (currently 0.8.x), so anything under [Planned](#planned) may change shape, slip or be dropped. Anything under [Available now](#available-now) is built and tested; some of it is newer than the latest release and ships in the next one.

- [Available now](#available-now)
- [Planned](#planned)
- [Not planned](#not-planned)
- [Suggesting a feature](#suggesting-a-feature)

## Available now

### Reading

| Feature                   | What it does                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub-style rendering    | Headings, tables, task lists, footnotes, definition lists, abbreviations, emoji, strikethrough, subscript and superscript, highlight marks |
| GitHub alerts             | `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` render as coloured callouts                                           |
| Syntax highlighting       | Fenced code blocks in over 100 languages, with themes that follow light and dark mode                                                      |
| Math                      | Inline and display math typeset with KaTeX, inline and as display blocks                                                                   |
| Front matter              | YAML and TOML front matter shown as a table instead of raw text                                                                            |
| Outline panel             | A live table of contents from the document's headings, with the current section tracked as you scroll                                      |
| Heading anchors           | Every heading gets a copyable link                                                                                                         |
| Wiki links                | `[[Other note]]` resolves to the file it names                                                                                             |
| Relative links and images | Pictures and links beside the document resolve correctly, including ones in subfolders                                                     |
| Source view               | The raw Markdown with line numbers, side by side or alone                                                                                  |
| Live reload               | Edit a document in another editor and MDX re-renders it as soon as it's saved, keeping your scroll position                                |
| Printing                  | Print or print to PDF with page-aware breaks                                                                                               |
| Zoom                      | Zoom in and out, remembered between sessions                                                                                               |
| Reading width and theme   | Narrow, medium, wide or full width; GitHub, Book or Academic typography. A workspace can have its own                                      |
| Themes                    | Follow Windows, light, dark, sepia, Solarized light and dark, Nord and high contrast                                                       |
| Large documents           | Long documents are rendered in sections, so big files stay usable                                                                          |
| Copy and export           | Copy as HTML, or export a standalone HTML or plain-text file                                                                               |

### Editing

| Feature                   | What it does                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Source editor             | A CodeMirror 6 editor with Markdown syntax highlighting, bracket matching and multiple cursors                                 |
| Rich text mode            | Edit the formatted document directly, over the same file, with byte-exact saving so your file isn't rewritten behind your back |
| Preview beside the editor | Scroll-synced preview as you type                                                                                              |
| Formatting keys           | Bold, italic, inline code, links, headings, lists, quotes and horizontal rules                                                 |
| Moving blocks             | Drag a block by its handle or use `Alt`+`Shift`+`Up`/`Down`; reorder, promote and demote whole sections from the outline       |
| Slash menu                | Type `/` for tables, code blocks, callouts, images, equations and more                                                         |
| Callouts and toggles      | Callouts look the same in rich text as in the preview and can fold; `<details>` blocks show as toggles                         |
| Snippets                  | Reusable text with placeholders, expanded by prefix                                                                            |
| Tables                    | Tab between cells, insert and delete rows and columns, and a grid picker in rich text mode                                     |
| Paste Table               | Cells copied from Excel or a web page become a Markdown table                                                                  |
| Equation editor           | Build math visually instead of writing LaTeX by hand                                                                           |
| Formula paste             | Paste from Word or MathType and get LaTeX                                                                                      |
| Spell check               | Uses the spelling dictionaries installed in Windows, with Add to dictionary                                                    |
| Find and replace          | In the editor, including regular expressions. The reading view has find with match case and whole word                         |
| Go to line                | Jump straight to a line number                                                                                                 |
| Hidden characters         | Reveal non-breaking spaces, zero-width characters and trailing whitespace                                                      |
| Attachments               | Drag or paste a picture and it's saved beside the document in an assets folder, with a relative link                           |
| Word goals                | A per-document target with progress, for people who write to a count                                                           |

### Files, tabs and navigation

| Feature                       | What it does                                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Tabs                          | Open many documents at once, reorder them by dragging, reopen a closed tab, and get them all back after a restart      |
| Multiple windows              | Work on separate sets of documents side by side                                                                        |
| Sidebar                       | Folders, favourites and recent files in one panel                                                                      |
| Favourites                    | Star documents and folders for one-click access                                                                        |
| Recent files                  | Newest first, with pinning and clearing                                                                                |
| Breadcrumbs, Back and Forward | See where a document lives and retrace your way through links                                                          |
| Folder tree                   | Browse a folder and its subfolders without leaving the app                                                             |
| File Arc                      | Hide the sidebar and switch documents with a half-dial that appears on `Ctrl`+scroll                                   |
| Command palette               | `Ctrl`+`Shift`+`P` for every command, plus quick open by filename                                                      |
| Find in folders               | Search the text of every Markdown file under a folder, with context lines                                              |
| File associations             | MDX registers for `.md`, `.markdown`, `.mdown`, `.mkd` and `.mdx`                                                      |
| Single instance               | Opening a file from Explorer adds a tab to the running window instead of starting a second copy                        |
| Network and cloud paths       | UNC paths, mapped drives and OneDrive folders, with a clear message when a location can't be reached instead of a hang |
| Keyboard shortcuts            | A full, discoverable set; press `F1` for the list                                                                      |
| Taskbar Jump List             | Recent workspaces on the taskbar right-click menu                                                                      |

### Workspaces

| Feature          | What it does                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Named workspaces | Separate sets of folders, favourites, recent files and tabs, switched in one step                                                 |
| Workspace kinds  | Each workspace is a kind, which decides what the app offers inside it                                                             |
| Markdown viewer  | The default kind: open and read files from anywhere on your PC                                                                    |
| Notes            | A folder of plain `.md` files with a full-text index, backlinks, note creation and renaming that updates the links pointing at it |
| Spec viewer      | Reads a specification folder and shows its documents with cross-links and structure                                               |
| Control wheel    | A radial menu for switching kind and workspace without the keyboard                                                               |

### Notes

| Feature                  | What it does                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain files, your folder | Notes are ordinary `.md` files in a folder you choose, `Documents\MDX Notes` by default. No database, no lock-in                                    |
| Full-text search         | An index over every note, with results as you type                                                                                                  |
| Backlinks                | Every note that links to the one you're reading                                                                                                     |
| Tags                     | Browse notes by a tag tree                                                                                                                          |
| Link-preserving moves    | Move or rename a note and the links to it are updated                                                                                               |
| Import                   | Bring in a folder of existing Markdown, with a report of anything that couldn't be read                                                             |
| Protected notes          | Notes you unlock to read, kept out of search and previews until then. They lock again when Windows locks or sleeps, or after a period without input |

### Text and languages

| Feature               | What it does                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 16 app languages      | English, Arabic, Bengali, Chinese (Simplified), French, German, Hindi, Japanese, Kannada, Korean, Marathi, Portuguese (Brazil), Russian, Spanish, Tamil, Telugu |
| Right-to-left         | Arabic text and a mirrored interface                                                                                                                            |
| Complex scripts       | Indic, CJK and Arabic shaping in both reading and editing                                                                                                       |
| Encoding detection    | UTF-8, UTF-16 and legacy encodings such as Shift_JIS, detected automatically                                                                                    |
| Reopen with Encoding  | 19 encodings to pick from when the guess is wrong                                                                                                               |
| Encoding preservation | A file is saved back in the encoding it arrived in, with its original line endings                                                                              |

### Privacy and safety

| Feature                          | What it does                                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| No telemetry                     | No analytics, no crash uploads, no account, nothing collected about you or your documents                                          |
| Offline by default               | Your own files never make MDX connect to the internet                                                                              |
| Every document untrusted         | Scripts, event handlers, iframes, remote images and dangerous links are stripped before anything is shown                          |
| Confirmed link opening           | A web link opens in your browser only after you confirm, and never navigates the app window                                        |
| No filesystem access in the view | The window that renders documents has no file permissions at all. The Rust side grants access per folder and refuses anything else |
| Prompt injection check           | Flags text in a document that looks aimed at an AI assistant rather than at you - useful before pasting a document into a chatbot  |
| Local storage only               | Tabs, favourites, recent files and settings live in `%APPDATA%\getaxtools\MDX`                                                     |
| Clear All Data                   | One action removes everything MDX saved, and never touches your notes folder                                                       |

### Web documents

| Feature               | What it does                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------- |
| Open a web address    | Fetch a Markdown document over HTTPS and read it in a tab                                   |
| Offline copies        | Each fetched document is cached so open tabs come back after a restart without connecting   |
| Minimal requests      | No cookies, no sign-in, no referrer, no language header; it identifies itself only as `MDX` |
| Local network refused | Addresses on your own network are blocked unless your organisation allows them              |

### Build, install and trust

| Feature          | What it does                                                                |
| ---------------- | --------------------------------------------------------------------------- |
| Small installer  | Under 6 MB, because MDX uses the WebView2 runtime that's already in Windows |
| Per-user install | No admin rights needed                                                      |
| Checksums        | `SHA256SUMS.txt` on every release                                           |
| Build provenance | Verifiable with `gh attestation verify`                                     |
| SBOM             | A CycloneDX bill of materials with each release                             |
| Open source      | MIT OR Apache-2.0, at your option                                           |

## Planned

Ordered roughly by when we expect to get to them. Nothing here has a date.

### Next

| Feature                                  | Why it's not done yet                                                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Diagrams (Mermaid)                       | The slash menu can already insert a `mermaid` block; drawing it is the remaining work, and it has to run without weakening the sanitizer |
| Code-signed installer                    | Waiting on a certificate, so SmartScreen stops warning on first run                                                                      |
| winget package                           | Follows signing, so `winget install` works                                                                                               |
| Direct PDF export                        | Printing to PDF works today; a one-step export with proper page control doesn't                                                          |
| DOCX export, richer HTML                 | Standalone HTML export exists. Word and a richer HTML export are the gap people ask about most                                           |
| Import from Word, EPUB and PDF           | Turn documents you already have into Markdown                                                                                            |
| Lower idle memory                        | An empty window sits a little over our own budget. Being honest about it here because we measure it                                      |
| Windows Jump List                        | Recent workspaces are listed today; recent documents are not yet                                                                         |
| OneDrive placeholder progress            | Opening a file that isn't downloaded yet should show progress and let you cancel                                                         |
| Web images, after asking                 | Remote images are always blocked today. The plan is a per-document choice to load them, for web and local documents                      |
| Prompt injection check for web documents | Running the automatic check on fetched copies as well                                                                                    |
| Accessibility and input-method passes    | Full screen reader, high contrast and input-method verification before 1.0                                                               |

### After that

| Feature                                     | Notes                                                                                                                                                                        |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compare two documents                       | Side-by-side diff with word-level changes                                                                                                                                    |
| Editing cells inside a rendered table       | Type into the table itself in rich text mode                                                                                                                                 |
| Azure DevOps Wiki Markdown                  | Show wiki pages as Azure DevOps does: `[[_TOC_]]` and `[[_TOSP_]]`, `:::` blocks, image sizes such as `=500x250`, and links between pages, including `.attachments` pictures |
| Highlights, comments and notes on documents | Annotations stored separately, so your files stay untouched                                                                                                                  |
| Semantic search in notes                    | Search by meaning, not just words. Opt-in, local, and it needs a model download, so it stays off until that's something we're comfortable asking for                         |
| Git sync for a notes folder                 | Commit and pull on save, for people who already keep notes in a repository                                                                                                   |
| Templates                                   | New documents from a starting point                                                                                                                                          |
| macOS and Linux                             | The shell is cross-platform already; packaging, menus and signing per platform are the work                                                                                  |
| Browser extension                           | Render `.md` URLs and local files in Chrome and Edge                                                                                                                         |
| Settings sync                               | Your settings on more than one PC                                                                                                                                            |

## Not planned

Saying no is part of a feature list.

| Not planned                   | Why                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Telemetry or analytics        | Not now, not opt-in, not anonymised                                                                                |
| An account                    | There's nothing to sign in to and nothing to sign in for                                                           |
| A cloud backend               | Your documents are files on your PC                                                                                |
| Running code inside documents | MDX never executes anything in a document, including `.mdx` files despite the extension. The name is a coincidence |
| JSX in Markdown               | Same answer: MDX - Markdown Explorer is not the MDX format                                                         |
| Selling your data             | There's no data to sell                                                                                            |

## Suggesting a feature

Open a [feature request](https://github.com/getaxtools/MDX/issues/new/choose). What helps most is the thing you were trying to do, not the feature you'd like - the problem often has a smaller answer than the solution does.

If you'd like to build one, [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, and [CODING-STANDARDS.md](CODING-STANDARDS.md) covers the house style. The codebase is laid out so a new workspace kind or a new renderer plugin is an addition rather than a rewrite: the interface layer has no knowledge of Windows, and the core has no knowledge of the interface.
