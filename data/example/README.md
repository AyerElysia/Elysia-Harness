# Elysium data example

This is a sanitized skeleton of the server's `Elysium/data` directory. It keeps
only the top-level directories the server actually has, so a clone can see the
expected layout without carrying private diaries, memories, media, or databases.

- **Tracked:** this `data/example/` directory only.
- **Ignored:** `data/elysia/`, the personal copy of the real server data.
- **Never tracked:** SQLite databases, WAL/SHM files, media, backups, logs, generated emoji, and anything under the personal copy.

## Top-level layout

| Path | Purpose |
|---|---|
| `chroma_db/` | Vector memory database |
| `emoji/` | Emoji library |
| `emoji_sender/` | Emoji vectors, memes, and manual memes |
| `json_storage/` | Small JSON-backed plugin state |
| `life_engine_workspace/` | Life-engine narrative, thoughts, dreams, skills, and runtime |
| `runtime/` | Runtime scratch |
| `training_data_lake/` | Raw, processed, archived, and exported training data |

## Database files

These live at the root of the real data directory and are deliberately **not** represented by real files here:

- `Elysium.db` + `Elysium.db-wal` + `Elysium.db-shm`
- `logs.db` + `logs.db-wal` + `logs.db-shm`

A live copy can be inconsistent while the server is writing. Treat `data/elysia/` as a working snapshot, not a guaranteed consistent backup.

Do not copy private content into `data/example/`. If a new directory becomes part of the contract, add only its empty skeleton and a short description here.
