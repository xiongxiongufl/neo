import json
import re
import shutil
import sqlite3
from contextlib import closing
from hashlib import file_digest
from pathlib import Path
from uuid import uuid4

from .records import (
    Problem,
    dump,
    iso,
    journal_path,
    journal_source,
    parse,
    valid_date,
    valid_id,
)

INLINE = re.compile(
    r"image/(jpeg|png|webp|gif|avif)|audio/(mp4|webm|ogg|mpeg|wav|x-wav|x-m4a)|video/(mp4|webm|quicktime|ogg)"
)


def media_path(f):
    folder = {"audio": "audio", "video": "video", "image": "photos"}.get(
        f["type"].split("/")[0], "documents"
    )
    ext = Path(f["name"]).suffix
    if not re.fullmatch(r"\.[a-zA-Z0-9]{1,12}", ext):
        ext = ""
    return f"media/{folder}/{f['filename']}{ext}"


def copy(vault, stream, file):
    tmp = vault.safe(".derived/" + str(uuid4()))
    target = vault.safe(file)
    try:
        with tmp.open("xb") as out:
            shutil.copyfileobj(stream, out)
            out.flush()
        target.hardlink_to(tmp)
        return target
    finally:
        tmp.unlink(missing_ok=True)


def migrate(vault, old):
    database = old / "journal.sqlite"
    if vault.safe("MIGRATION.yaml").exists() or not database.exists():
        return
    if old.is_symlink() or database.is_symlink() or (old / "originals").is_symlink():
        raise Problem("Symlink excluded")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT data FROM entries").fetchall()
    for (data,) in rows:
        entry = json.loads(data)
        if not valid_id(entry["id"]) or not valid_date(entry["date"]):
            raise Problem("Invalid legacy record")
        for f in entry["files"]:
            if not valid_id(f["filename"]):
                raise Problem("Invalid legacy attachment")
            original = old / "originals" / f["filename"]
            if original.is_symlink() or not original.is_file():
                raise Problem("Missing legacy file")
            f["path"] = media_path(f)
            target = vault.safe(f["path"])
            if not target.exists():
                with original.open("rb") as stream:
                    copy(vault, stream, f["path"])
            with original.open("rb") as a, target.open("rb") as b:
                if (
                    file_digest(a, "sha256").digest()
                    != file_digest(b, "sha256").digest()
                ):
                    raise Problem("Migration file mismatch")
        file = journal_path(entry)
        source = journal_source(entry)
        path = vault.safe(file)
        if not path.exists():
            vault.atomic(file, source)
        actual = parse(file, path.read_bytes().decode(), entry["created"])
        expected = parse(file, source, entry["created"])
        if actual["meta"] != expected["meta"] or actual["body"] != entry["body"]:
            raise Problem("Migration record mismatch", 409)
    vault.atomic(
        "MIGRATION.yaml", dump({"version": 1, "entries": len(rows), "verified": True})
    )


def detach(index, files):
    if not files:
        return
    records = index.search()
    for f in files:
        file = f["path"]
        if not re.fullmatch(
            r"media/(audio|video|photos|documents)/[a-f0-9]{32}(\.[a-z0-9]+)?",
            file,
            re.IGNORECASE,
        ):
            continue
        if not any(
            Path(file).name in r["source"]
            or any(other["path"] == file for other in r["files"])
            for r in records
        ):
            index.vault.safe(file).unlink(missing_ok=True)


def save_entry(index, form, uploads):
    if not valid_date(form.date):
        raise Problem("Check the entry and date.")
    old = index.edit(form.id, form.version) if form.id else {}
    if old and not old["journal"]:
        raise Problem("Expected journal entry")
    retained = set(form.keep.split(","))
    files = [
        f for f in old.get("meta", {}).get("files") or [] if f["filename"] in retained
    ]
    if not files and not uploads and not form.title.strip() and not form.body.strip():
        raise Problem("Add a memory or file first.")
    staged = []
    try:
        for upload in uploads:
            name = re.sub(r"[\\/\x00-\x1f]", "_", upload.filename)
            f = {
                "name": name,
                "filename": uuid4().hex,
                "type": (upload.content_type or "application/octet-stream").split(";")[
                    0
                ],
                "size": upload.size,
            }
            f["path"] = media_path(f)
            staged.append(copy(index.vault, upload.file, f["path"]))
            files.append(f)
        entry = {
            "id": form.id or str(uuid4()),
            "date": form.date,
            "title": form.title,
            "body": form.body,
            "tags": form.tags,
            "recipient": form.recipient.strip(),
            "created": old.get("created") or iso(),
            "files": files,
        }
        if form.ai_access is not None:
            entry["ai_access"] = form.ai_access == "true"
        elif old:
            entry["ai_access"] = old["ai_access"]
        file = old.get("file") or journal_path(entry)
        index.vault.atomic(
            file, journal_source(entry, old.get("meta")), old.get("version")
        )
    except Exception:
        for path in staged:
            path.unlink(missing_ok=True)
        raise
    index.rebuild()
    detach(index, [f for f in old.get("files", []) if f["filename"] not in retained])
    saved = index.read(entry["id"])
    if not saved:
        raise Problem("Saved file needs review in vault settings", 409)
    return entry | {"version": saved["version"]}
