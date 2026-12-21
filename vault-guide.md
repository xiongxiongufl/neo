# My Neo vault

Open this directory as a vault in Obsidian. Keep a private backup of the whole folder. The Markdown, YAML and media are the originals. Neo rebuilds its local index in .derived on startup. A new copy can be opened by setting NEO_VAULT to its path.

Use the Knowledge tab to create Markdown and YAML records. Neo scans notes at the root and within core, knowledge, professional, personal, relationships, memory, behavior, graph, legacy, and media/transcripts. Use those folders when creating notes in other editors. Keep original media in media/. Hidden directories and symbolic links are excluded. Use Settings to review broken references or rebuild the index.

To restore an export, extract the ZIP into an empty directory. Run the app with that directory as NEO_VAULT. The ZIP also includes entries.json and date-prefixed folders for compatibility. Edit the original notes under memory/journal instead of those copies. Preserve MIGRATION.yaml when present to prevent repeated legacy imports.

Write journal notes in memory/journal/YYYY/MM/. Use the Neo editor to attach original files. A file's path in the files list is relative to this vault. Keep the ID stable when moving notes. A plain note without an ID uses a path-based ID until saved through Neo.

Link a record with [[Title]] or a relative Markdown link. For a dated connection add a relationships list to the note's YAML front matter or a record in graph/relationships. Replace the example references with real IDs or titles.

```yaml
relationships:
  - type: influenced
    target: Another record
    valid_from: 2024-01-01
    valid_until: 2025-01-01
    evidence: [A journal entry]
```

Dates include the first day and exclude the last. Undated links appear at any date. A link belongs to the record containing it unless you also specify source.

Keep private material on a protected device. All records are visible to the local owner. Legacy preview requires privacy set to legacy, legacy_access set to true and a recipient. It includes all attached files. AI permission is separate and defaults to false. Neo sends nothing to recipients or AI services.
