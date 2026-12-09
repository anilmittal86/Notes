# Anil Mittal Journal — Minimalist Offline Desktop Studio

A self-contained, air-gapped Windows desktop journal & personal publishing studio built on **Electron**, **TipTap Live Markdown**, and **local SQLite (WAL + FTS5)** with zero external network dependencies.

## Design Philosophy

- **One Unified Entry Stream**: No artificial distinction between blogs, essays, thoughts, or dreams — just write. Titles and `#tags` are optional, and every entry has a one-click **Private / Public** toggle.
- **Single Live Writing Canvas**: No split-pane preview or jarring edit/read mode switching. Open any entry and write directly in formatted Editorial Paper with live Markdown shortcuts (`# `, `> `, `- `, `- [ ] `, `**bold**`, `` `code` ``), inline images, and automatic local saving.
- **Calm Navigation**: Just **All Entries**, **Pinned**, **Private**, **Public**, and **#Tags**, backed by instant FTS5 full-text search, automatic 30-version revision history, and rolling hot SQLite backups.

## Architecture & Offline Security

- **Hardened Desktop Shell (`Electron`)**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, custom `app://` & `vault-asset://` protocols, and strict CSP (`connect-src 'none'`) ensuring zero outbound network calls.
- **100% Locally Bundled Assets**: Variable WOFF2 fonts (`Newsreader`, `Inter`, `JetBrains Mono`), TipTap + `@tiptap/markdown`, `DOMPurify`, `highlight.js`, and `Lucide` icons are compiled into `src/renderer/vendor/`.
- **Local Vault & Auto-Migration**: Data lives locally in `%APPDATA%\anil-mittal-journal\vault\journal.db` (or a custom/portable `vault/` folder). On first launch, existing `./data/posts.json` and `./data/config.json` files are automatically imported non-destructively.
- **Optional Read-Only LAN Reader & Zero Lock-In Exports**: Disabled by default (`0` open ports). Can serve `Public` entries on your local Wi-Fi / intranet, or export to JSON, plain `.md` files, or an offline Static HTML Site.

## Commands

```bash
npm install          # Install dependencies
npm start            # Sync offline vendor bundle & launch desktop app
npm test             # Run unit and integration test suite
npm run server       # Optional headless read-only On-Premise LAN server
npm run dist         # Build NSIS installer & Portable .exe into dist/
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New Entry |
| `Ctrl+K` | Command Palette |
| `Ctrl+F` | Full-Text Search |
| `Ctrl+S` | Save Snapshot to Revision History |
| `Ctrl+\` | Toggle Navigation Sidebar |
| `Ctrl+Shift+D` | Toggle Light / Dark Paper |
| `Ctrl+,` | Open Vault & On-Prem Settings |
| `Ctrl+L` | Lock Vault |
