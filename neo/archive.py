import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


def export(index):
    index.rebuild()
    with NamedTemporaryFile(dir=index.vault.safe(".derived"), delete=False) as tmp:
        path = Path(tmp.name)
    try:
        with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
            entries = index.journals()
            archive.writestr(
                "entries.json", json.dumps(entries, ensure_ascii=False, indent=2)
            )
            for e in entries:
                archive.writestr(
                    f"{e['date']}-{e['id']}/journal.md",
                    "# " + "\n\n".join(e[k] for k in ("title", "date", "tags", "body")),
                )
            for file in index.vault.sources():
                archive.write(
                    index.vault.safe(file),
                    file,
                    compress_type=ZIP_STORED
                    if file.startswith("media/")
                    else ZIP_DEFLATED,
                )
        return path
    except Exception:
        path.unlink(missing_ok=True)
        raise
