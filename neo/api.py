import asyncio
import logging
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from watchfiles import awatch

from . import archive, graph, media
from .index import Index
from .records import Problem
from .vault import BASE, Vault, ignored


class RecordEdit(BaseModel):
    id: str | None = None
    version: str | None = None
    file: str
    source: str


class JournalEdit(BaseModel):
    id: str
    version: str
    title: str
    body: str
    date: str
    tags: str
    recipient: str
    keep: str
    ai_access: str | None = None


ERROR = "Could not complete request. Check files and available disk space."


def open_index(root, legacy):
    vault = Vault(root)
    media.migrate(vault, legacy)
    return Index(vault)


def create_app(root, legacy, port):
    # Serialize reads, edits and watcher rebuilds while keeping uploads and streaming outside the lock.
    lock = asyncio.Lock()

    async def run(fn, *args):
        async with lock:
            return await run_in_threadpool(fn, *args)

    async def watch(stop):
        directory = index.vault.root.resolve()

        def source_change(change, path):
            file = Path(path)
            return file.is_relative_to(directory) and not ignored(
                file.relative_to(directory).as_posix()
            )

        async for _ in awatch(
            directory, stop_event=stop, watch_filter=source_change, debounce=150
        ):
            if not stop.is_set():
                try:
                    await run(index.rebuild)
                except (OSError, sqlite3.Error, Problem):
                    logging.getLogger(__name__).exception("Vault refresh failed")

    @asynccontextmanager
    async def lifespan(app):
        nonlocal index
        index = open_index(root, legacy)
        stop = asyncio.Event()
        task = asyncio.create_task(watch(stop))
        try:
            yield
        finally:
            stop.set()
            await task
            index.db.close()

    index: Index
    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def local(request, call_next):
        host = request.headers.get("host")
        if (
            host not in (f"localhost:{port}", f"127.0.0.1:{port}")
            or request.headers.get("sec-fetch-site") == "cross-site"
            or (
                request.method != "GET"
                and request.headers.get("origin") != "http://" + host
            )
        ):
            return PlainTextResponse("Forbidden", 403)
        response = await call_next(request)
        response.headers.update(
            {
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
            }
        )
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request, error):
        if error.status_code == 400:
            return PlainTextResponse(ERROR, 400)
        return PlainTextResponse(
            str(error.detail), error.status_code, headers=error.headers
        )

    @app.exception_handler(Problem)
    async def problem(request, error):
        return PlainTextResponse(str(error), error.status)

    @app.exception_handler(OSError)
    @app.exception_handler(sqlite3.Error)
    async def failed(request, error):
        return PlainTextResponse(ERROR, 400)

    @app.get("/vault")
    async def status():
        return index.status

    @app.post("/vault/rebuild")
    async def rebuild():
        return await run(index.rebuild)

    @app.get("/entries")
    async def entries():
        return await run(index.journals)

    @app.get("/records")
    async def records(q: str = ""):
        return [
            {k: r[k] for k in ("id", "title", "file", "type", "version", "journal")}
            for r in await run(index.search, q)
        ]

    @app.get("/records/{key}")
    async def record(key: str):
        return await run(index.read, key) or PlainTextResponse("Not Found", 404)

    @app.post("/records")
    async def save(request: Request):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 8388608:
                raise Problem("request entity too large", 413)
            body.extend(chunk)
        try:
            payload = RecordEdit.model_validate_json(body)
        except ValidationError:
            raise Problem("Choose a Markdown or YAML path in a knowledge folder")
        return await run(index.save_record, payload)

    @app.get("/graph")
    async def connections(date: str = ""):
        return await run(graph.query, index, date)

    @app.post("/entries")
    async def entry(request: Request):
        async with request.form(max_files=50, max_part_size=8000000) as form:
            if any(len(form.getlist(field)) > 1 for field in JournalEdit.model_fields):
                raise Problem("Check the entry and date.")
            uploads = form.getlist("files")
            if any(not isinstance(f, UploadFile) for f in uploads) or any(
                isinstance(v, UploadFile) and k != "files"
                for k, v in form.multi_items()
            ):
                raise Problem(ERROR)
            try:
                payload = JournalEdit.model_validate(dict(form))
            except ValidationError:
                raise Problem("Check the entry and date.")
            return await run(media.save_entry, index, payload, uploads)

    @app.delete("/entries/{key}/{version}")
    async def remove(key: str, version: str):
        def delete():
            old = index.edit(key, version)
            if not old["journal"]:
                raise Problem("Expected journal entry")
            index.vault.safe(old["file"]).unlink()
            index.rebuild()
            media.detach(index, old["files"])

        await run(delete)
        return Response(status_code=204)

    @app.get("/media/{key}/{filename}")
    async def attachment(key: str, filename: str, download: str = ""):
        r = await run(index.read, key)
        f = (
            next((f for f in r["files"] if f["filename"] == filename), None)
            if r
            else None
        )
        if not f or f.get("missing"):
            return PlainTextResponse("Not Found", 404)
        path = index.vault.safe(f["path"])
        if not path.is_file():
            return PlainTextResponse("Not Found", 404)
        if download or not media.INLINE.fullmatch(f["type"]):
            return FileResponse(path, filename=f["name"])
        return FileResponse(path, media_type=f["type"])

    @app.get("/export")
    async def export():
        path = await run(archive.export, index)
        return FileResponse(
            path,
            filename="neo-private-archive.zip",
            background=BackgroundTask(path.unlink),
        )

    app.mount("/", StaticFiles(directory=BASE / "dist", html=True, check_dir=False))
    return app
