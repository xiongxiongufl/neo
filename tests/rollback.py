"""Run with uv run python -m tests.rollback /path/to/installed/old/checkout."""

import json
import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from neo.api import JournalEdit, open_index
from neo.media import save_entry
from tests.test_vault import hashes


def compare(old, root):
    source = root / "original"
    source.mkdir()

    def rebuild(path):
        subprocess.run(
            ["node", "server.js", "--rebuild"],
            env={**os.environ, "NEO_VAULT": str(path)},
            cwd=old,
            check=True,
        )

    rebuild(source)
    (source / "topic.yaml").write_text("id: topic\ntitle: Rain\n")
    (source / "memory/journal/note.md").write_text(
        "---\nid: note\nprivacy: private\ncustom: retained\n---\n[[topic]]"
    )
    (source / "originals").mkdir()
    (source / "originals/voice").write_bytes(b"audio")
    db = sqlite3.connect(source / "journal.sqlite")
    db.execute("CREATE TABLE entries(data TEXT)")
    entry = {
        "id": "legacy",
        "date": "2025-11-04",
        "created": "2025-11-04T12:00:00Z",
        "tags": "voice",
        "body": "[[note]]",
        "title": "Memo",
        "recipient": "Sam",
        "files": [{"filename": "voice", "name": "memo.wav", "type": "audio/wav"}],
    }
    db.execute("INSERT INTO entries VALUES(?)", (json.dumps(entry),))
    db.commit()
    db.close()
    index = open_index(source, source)
    save_entry(
        index,
        JournalEdit(
            id="",
            date="2026-01-01",
            version="",
            tags="one, two",
            body="[[topic]]",
            title="New",
            recipient="",
            keep="",
            ai_access="true",
        ),
        [],
    )
    expected = hashes(index.vault)
    records = index.search()
    edges = index.edges()
    assert len(edges) == 3
    index.db.close()
    copy = root / "rollback"
    shutil.copytree(source, copy)
    rebuild(copy)
    db = sqlite3.connect(copy / ".derived/index.sqlite")
    actual = [json.loads(row[0]) for row in db.execute("SELECT data FROM records")]
    assert sorted(r["id"] for r in actual) == sorted(r["id"] for r in records)
    for r in records:
        other = next(a for a in actual if a["id"] == r["id"])
        for key in [
            "version",
            "meta",
            "files",
            "recipient",
            "ai_access",
            "body",
            "tags",
        ]:
            assert r[key] == other[key], (key, r, other)
    assert [json.loads(row[0]) for row in db.execute("SELECT data FROM edges")] == edges
    db.close()
    again = open_index(copy, copy)
    assert hashes(again.vault) == expected
    assert len(again.journals()) == 3
    again.db.close()


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        compare(Path(sys.argv[1]), Path(folder))
