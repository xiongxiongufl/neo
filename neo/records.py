import hashlib
import io
import json
import re
from datetime import UTC, date, datetime
from pathlib import PurePosixPath
from uuid import uuid4

from ruamel.yaml import YAML, YAMLError
from ruamel.yaml.composer import Composer
from ruamel.yaml.constructor import SafeConstructor
from ruamel.yaml.events import AliasEvent


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Fields(SafeConstructor):
    pass


# YAML 1.2 dates in the original vault are strings, including unquoted dates.
Fields.add_constructor("tag:yaml.org,2002:timestamp", Fields.construct_scalar)


class NoAliases(Composer):
    def compose_node(self, parent, index):
        if self.parser.check_event(AliasEvent):
            raise Problem("Aliases are not allowed")
        return super().compose_node(parent, index)


def load(source):
    parser = YAML(typ="safe", pure=True)
    parser.Constructor = Fields
    parser.Composer = NoAliases
    try:
        fields = parser.load(source) if source.strip() else {}
        if not isinstance(fields, dict):
            raise Problem("Expected YAML fields")
        json.dumps(fields, allow_nan=False, ensure_ascii=False).encode()
        return fields
    except (YAMLError, ValueError, TypeError, RecursionError) as error:
        raise Problem(str(error).splitlines()[0]) from error


def dump(fields):
    out = io.StringIO()
    writer = YAML(typ="safe", pure=True)
    writer.default_flow_style = False
    writer.sort_base_mapping_type_on_output = False
    writer.width = 10**9
    writer.dump(fields, out)
    return out.getvalue()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def iso(timestamp=None):
    dt = (
        datetime.now(UTC)
        if timestamp is None
        else datetime.fromtimestamp(timestamp, UTC)
    )
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def valid_date(value):
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[a-zA-Z0-9_-]{1,128}", value)


def parse(file, source, created):
    path = PurePosixPath(file)
    structured = path.suffix.lower() in (".yaml", ".yml")
    body = "" if structured else source
    meta = {}
    if structured:
        meta = load(source)
    elif re.match(r"---\r?\n", source):
        front = re.match(
            r"---\r?\n(.*?)^---[ \t]*(?:\r?\n|$)", source, re.MULTILINE | re.DOTALL
        )
        if not front:
            raise Problem("Unclosed front matter")
        meta = load(front[1])
        body = source[front.end() :]
    journal = file.startswith("memory/journal/") and not structured
    key = meta.get("id")
    if key is None:
        key = digest(file.encode())
    if not valid_id(key):
        raise Problem("Invalid record ID")
    for field in ("title", "created", "recipient", "type"):
        if meta.get(field) is not None and not isinstance(meta[field], str):
            raise Problem("Invalid " + field)
    day = meta.get("date")
    if day is None:
        day = path.name[:10] if valid_date(path.name[:10]) else created[:10]
    if journal and not valid_date(day):
        raise Problem("Invalid journal date")
    files = meta.get("files")
    if files is None:
        files = []
    if not isinstance(files, list) or any(
        not isinstance(f, dict)
        or not valid_id(f.get("filename"))
        or not all(isinstance(f.get(k), str) for k in ("name", "type", "path"))
        or not f["path"].startswith("media/")
        for f in files
    ):
        raise Problem("Invalid attachment")
    tags = meta.get("tags")
    legacy = meta.get("privacy") == "legacy" and meta.get("legacy_access") is True
    return {
        "file": file,
        "source": source,
        "meta": meta,
        "journal": journal,
        "id": key,
        "version": digest(source.encode()),
        "title": meta["title"] if meta.get("title") is not None else path.stem,
        "body": body,
        "tags": ", ".join(map(str, tags))
        if isinstance(tags, list)
        else str(tags if tags is not None else ""),
        "date": day,
        "created": meta.get("created") or created,
        "type": meta.get("type") or ("journal" if journal else file.split("/")[0]),
        "files": [f.copy() for f in files],
        "recipient": (meta.get("recipient") or "") if legacy else "",
        "ai_access": meta.get("ai_access") is True,
    }


def journal_path(entry):
    day = entry["date"]
    return f"memory/journal/{day[:4]}/{day[5:7]}/{day}-{entry['id']}.md"


def journal_source(entry, previous=None):
    fields = dict(previous or {})
    recipient = entry.get("recipient", "")
    fields.update({k: entry[k] for k in ("id", "date", "title", "created", "files")})
    fields.update(
        type="journal",
        tags=[s.strip() for s in entry["tags"].split(",") if s.strip()],
        privacy="legacy" if recipient else "private",
        legacy_access=bool(recipient),
        recipient=recipient,
        ai_access=entry.get("ai_access") is True,
    )
    return "---\n" + dump(fields) + "---\n" + entry["body"]


def template(file):
    fields = {
        "id": str(uuid4()),
        "title": PurePosixPath(file).stem.replace("-", " "),
        "privacy": "private",
        "ai_access": False,
        "legacy_access": False,
    }
    defaults = {
        "core/identity.yaml": {"name": "", "languages": [], "values": []},
        "knowledge/skills.yaml": {"skills": []},
        "legacy/permissions.yaml": {"recipients": [], "release_enabled": False},
        "graph/ontology.yaml": {
            "relations": [
                "mentions",
                "knows",
                "created",
                "influenced",
                "believes",
                "participated_in",
            ]
        },
    }
    if file.endswith(".md"):
        return "---\n" + dump(fields) + "---\n"
    return dump(fields | defaults.get(file, {}))
