# Neo

Neo runs a private journal and knowledge graph on your computer. React and TypeScript build with Vite. FastAPI serves the compiled interface, fonts, images, graph renderer and API from one loopback address.

## Run locally

Install Node.js 24 or 26 with npm and install uv. Use a Python 3.12+ build with SQLite FTS5. uv can install Python and sync the locked dependencies on first use.

```sh
npm ci
npm start
```

Open http://127.0.0.1:4317 and stop the server with Ctrl+C. Startup builds the client, opens the vault at `~/Neo`, and rebuilds its index. To try another directory or port, use `NEO_VAULT="$HOME/Neo-copy" PORT=4400 npm start`. Run only one server per vault. Keep the service on loopback. Anyone with local access to it can read the entire vault.

An existing Neo folder opens in place. [Vault layout and editing](vault-guide.md) describes front matter, media and dated relationships. When a legacy database is present, Neo reads `~/.neo/journal.sqlite` and `originals/` by default, or looks inside the explicit `NEO_VAULT` directory. It verifies the imported media and notes before writing `MIGRATION.yaml`. Keep the marker and the original backup. No AI processing or recipient delivery runs.

## Backup and recovery

- Use Settings → Export entire archive. Store the ZIP privately. It contains readable notes and original media. Allow enough free space for a temporary ZIP under `.derived/`.
- Extract into an empty directory. Run `NEO_VAULT="/path/to/restored" npm run rebuild`, inspect reported issues, then use the same environment variable with `npm start`. The canonical journal files are under `memory/journal/`. The date-prefixed copies and `entries.json` are for compatibility.
- For a damaged index, stop Neo, move `.derived/` outside the vault and run `npm run rebuild`. Leave the Markdown, YAML, media and migration marker in place. Resolve duplicate IDs and missing files in the source folder.
- If another editor changes a file while you have a draft open, copy your unsaved text before closing the dialog. Reopen the record and merge your changes.
- For rollback, stop Neo, copy the vault, then run `git worktree add --detach ../neo-before pre-react-fastapi` from this checkout (commit `275216a`). Run `npm ci` in that worktree, followed by `NEO_VAULT="/path/to/vault-copy" npm start`. Verify the copy before resuming work.

## Verification

```sh
npm test
npx playwright install chromium --only-shell
npm run test:e2e
uv run python -m tests.rollback ../neo-before
```

The last command requires the installed rollback worktree above. Tests use temporary vaults. The Node HTTP tests also run against FastAPI. pytest covers restore, permissions, validation and watcher behavior. Vitest checks filters and editor source templates. Playwright uses synthetic devices in Chromium. For a hardware check, use a disposable vault, record short voice and video clips, stop recording, save, replay, edit and delete both clips.

The original interface passed the browser baseline against Express and then FastAPI before the React switch. The rollback fixture checks IDs, metadata, source hashes, attachments and links after the old runtime reopens a copy. Edited YAML can differ in quoting and indentation, and malformed YAML diagnostics use the Python parser's wording. Opening or rebuilding leaves existing source bytes unchanged. Hardware recording remains unverified.
