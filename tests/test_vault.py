import hashlib
import io
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from neo.api import create_app, open_index
from neo.records import Problem, load

ORIGIN = "http://127.0.0.1:4317"


def client(root):
    return TestClient(
        create_app(root, root, 4317), base_url=ORIGIN, headers={"origin": ORIGIN}
    )


def hashes(vault):
    return {
        file: hashlib.sha256(vault.safe(file).read_bytes()).hexdigest()
        for file in vault.sources()
    }


def test_restore_and_restart(tmp_path):
    original = tmp_path / "original"
    restored = tmp_path / "restored"
    with client(original) as app:
        (original / "memory/journal/mine.md").write_bytes(
            b"---\r\nid: mine\r\nprivacy: private\r\nrecipient: Sam\r\nlegacy_access: true\r\ncustom: kept\r\n---\r\n[[identity]]"
        )
        (original / "topic.yaml").write_text(
            "id: topic\nrelationships:\n  - target: mine\n    valid_from: 2024-01-01\n    evidence: [skills]\n"
        )
        (original / "knowledge/link.md").symlink_to(original / "topic.yaml")
        (original / "knowledge/.secret").write_text("excluded")
        data = {
            "id": "",
            "version": "",
            "keep": "",
            "date": "2024-02-29",
            "tags": "winter, songs",
            "title": "Music",
            "body": "[[topic]]",
            "recipient": "Sam",
            "ai_access": "true",
        }
        res = app.post(
            "/entries",
            data=data,
            files=[
                ("files", ("音声.wav", b"voice", "audio/wav")),
                ("files", ("photo.jpg", b"photo", "image/jpeg")),
            ],
        )
        assert res.status_code == 200, res.text
        saved = res.json()
        assert len(saved["files"]) == 2
        records = app.get("/records").json()
        edges = app.get("/graph").json()["edges"]
        assert len(edges) == 3
        with ZipFile(io.BytesIO(app.get("/export").content)) as archive:
            assert not any(
                ".derived" in name or name.endswith(("link.md", ".secret"))
                for name in archive.namelist()
            )
            archive.extractall(restored)
    before = open_index(original, original)
    expected = hashes(before.vault)
    before.db.close()
    for _ in range(2):
        index = open_index(restored, restored)
        assert index.status["issues"] == []
        assert hashes(index.vault) == expected
        assert {r["id"] for r in index.search()} == {r["id"] for r in records}
        assert index.edges() == edges
        assert index.read("mine")["recipient"] == ""
        assert index.read("mine")["meta"]["custom"] == "kept"
        assert index.read(saved["id"])["ai_access"] is True
        assert index.read(saved["id"])["recipient"] == "Sam"
        index.db.close()


def test_local_only_and_validation(tmp_path):
    with client(tmp_path) as app:
        assert app.get("/entries", headers={"host": "other"}).status_code == 403
        assert (
            app.get("/entries", headers={"sec-fetch-site": "cross-site"}).status_code
            == 403
        )
        assert app.post("/vault/rebuild", headers={"origin": "null"}).status_code == 403
        assert app.get("/entries").headers["cache-control"] == "no-store"
        assert app.get("/graph?date=2025-02-29").status_code == 400
        assert app.get("/records/absent").status_code == 404
        assert app.post("/entries", data={"title": "bad"}).status_code == 400
        for path in [
            "knowledge/../secret.md",
            "memory/journal/a.md",
            "media/a.md",
            "MANIFEST.yaml",
        ]:
            assert (
                app.post(
                    "/records", json={"file": path, "source": "id: test"}
                ).status_code
                == 400
            )
        file = tmp_path / "knowledge/sample.md"
        source = "---\nid: sample\n---\ntext"
        result = app.post(
            "/records", json={"file": "knowledge/sample.md", "source": source}
        ).json()
        file.write_text("external")
        assert app.post("/records", json=result).status_code == 409
        assert file.read_text() == "external"


@pytest.mark.parametrize(
    "source", ["key: &x hello\ncopy: *x", "id: one\nid: two", "date: [broken"]
)
def test_invalid_metadata(source):
    with pytest.raises(Problem):
        load(source)


def test_watcher_tracks_moves_and_deletions(tmp_path):
    import time

    with client(tmp_path) as app:

        def wait_for(expected):
            for _ in range(60):
                response = app.get("/records/moving")
                if (
                    response.json()["file"] if response.is_success else None
                ) == expected:
                    return
                time.sleep(0.05)
            pytest.fail(f"Expected watcher to index {expected}")

        file = tmp_path / "moving.md"
        file.write_text("---\nid: moving\n---\noriginal")
        wait_for("moving.md")
        moved = file.rename(tmp_path / "knowledge/renamed.md")
        wait_for("knowledge/renamed.md")
        moved.unlink()
        wait_for(None)
        revision = app.get("/vault").json()["revision"]
        (tmp_path / ".derived/probe.md").write_text("ignored")
        time.sleep(0.5)
        assert app.get("/vault").json()["revision"] == revision
