import json
import re
import sqlite3
from collections import Counter
from uuid import uuid4

from .graph import graph_for
from .records import Problem, iso, parse
from .vault import SPECIAL, note, validate_path


class Index:
    def __init__(self, vault):
        self.vault = vault
        self.db = sqlite3.connect(
            vault.safe(".derived/index.sqlite"), check_same_thread=False
        )
        self.db.executescript("""CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, data TEXT);
        CREATE TABLE IF NOT EXISTS edges(data TEXT);
        CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, file, content);""")
        self.rebuild()

    def rebuild(self):
        issues = []
        records = []
        for file in self.vault.sources():
            if file in SPECIAL or not note(file):
                continue
            try:
                path = self.vault.safe(file)
                stat = path.stat()
                r = parse(
                    file,
                    path.read_bytes().decode(),
                    iso(getattr(stat, "st_birthtime", stat.st_ctime)),
                )
                for f in r["files"]:
                    if not self.vault.safe(f["path"]).is_file():
                        f["missing"] = True
                        issues.append(
                            {"file": file, "message": "Missing attachment " + f["name"]}
                        )
                records.append(r)
            except (Problem, OSError, UnicodeError) as err:
                issues.append({"file": file, "message": str(err).splitlines()[0]})
        counts = Counter(r["id"] for r in records)
        unique = []
        for r in records:
            if counts[r["id"]] == 1:
                unique.append(r)
            else:
                issues.append({"file": r["file"], "message": "Duplicate ID " + r["id"]})
        edges = graph_for(unique, issues)
        with self.db:
            self.db.execute("DELETE FROM records")
            self.db.execute("DELETE FROM edges")
            self.db.execute("DELETE FROM search")
            self.db.executemany(
                "INSERT INTO records VALUES (?,?)",
                [(r["id"], json.dumps(r)) for r in unique],
            )
            self.db.executemany(
                "INSERT INTO search VALUES (?,?,?)",
                [(r["id"], r["file"], r["source"]) for r in unique],
            )
            self.db.executemany(
                "INSERT INTO edges VALUES (?)", [(json.dumps(e),) for e in edges]
            )
        self.status = {
            "root": str(self.vault.root),
            "issues": issues,
            "count": len(unique),
            "edges": len(edges),
            "revision": str(uuid4()),
        }
        return self.status

    def search(self, q=""):
        words = re.findall(r"[^\W_]+", q)[:32]
        if words:
            match = " AND ".join(f'"{w}"*' for w in words)
            rows = self.db.execute(
                "SELECT data FROM search JOIN records USING(id) WHERE search MATCH ? ORDER BY rank",
                (match,),
            )
        else:
            rows = self.db.execute("SELECT data FROM records")
        return [json.loads(row[0]) for row in rows]

    def journals(self):
        return [
            {k: v for k, v in r.items() if k not in ("source", "meta")}
            for r in self.search()
            if r["journal"]
        ]

    def edges(self):
        return [json.loads(row[0]) for row in self.db.execute("SELECT data FROM edges")]

    def read(self, key):
        row = self.db.execute("SELECT data FROM records WHERE id=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def edit(self, key, version):
        old = self.read(key)
        if not old or old["version"] != version:
            raise Problem("Record changed. Copy your edits before reloading.", 409)
        self.vault.check(old["file"], version)
        return old

    def save_record(self, payload):
        file = payload.file
        validate_path(file)
        previous = self.edit(payload.id, payload.version) if payload.id else None
        if previous and previous["file"] != file:
            raise Problem("File moved", 409)
        record = parse(file, payload.source, iso())
        for f in record["files"]:
            self.vault.safe(f["path"])
        if not record["meta"].get("id") or (previous and record["id"] != payload.id):
            raise Problem("Keep the stable record ID")
        if not previous and self.read(record["id"]):
            raise Problem("Duplicate record ID", 409)
        self.vault.atomic(file, payload.source, previous and previous["version"])
        self.rebuild()
        return self.read(record["id"])
