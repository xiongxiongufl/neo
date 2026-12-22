import os
import re
from pathlib import Path
from uuid import uuid4

from .records import Problem, digest, load, template

BASE = Path(__file__).resolve().parent.parent
GROUPS = [
    "core",
    "knowledge",
    "professional",
    "personal",
    "relationships",
    "memory",
    "media",
    "behavior",
    "graph",
    "legacy",
]
FOLDERS = [
    "knowledge/beliefs",
    "knowledge/mental-models",
    "professional/education",
    "professional/projects",
    "personal/goals",
    "personal/health",
    "personal/finances",
    "relationships/people",
    "relationships/organizations",
    "memory/journal",
    "memory/decisions",
    "memory/events",
    "memory/reflections",
    "media/audio",
    "media/video",
    "media/photos",
    "media/documents",
    "media/transcripts",
    "behavior/writing-samples",
    "behavior/conversations",
    "graph/relationships",
    "legacy/letters",
]
TEMPLATES = [
    "core/identity.yaml",
    "core/biography.md",
    "core/personality.yaml",
    "core/communication.md",
    "core/values.md",
    "knowledge/worldview.md",
    "knowledge/skills.yaml",
    "professional/resume.md",
    "personal/routines.md",
    "graph/ontology.yaml",
    "legacy/wishes.md",
    "legacy/permissions.yaml",
    "legacy/reconstruction.md",
]
SPECIAL = ("README.md", "MANIFEST.yaml", "MIGRATION.yaml")


def ignored(file):
    return any(
        s.startswith(".") or s.lower().endswith(("~", ".tmp", ".swp", ".bak"))
        for s in file.split("/")
    )


def note(file):
    return file.lower().endswith((".md", ".yml", ".yaml")) and (
        not file.startswith("media/") or file.startswith("media/transcripts/")
    )


class Vault:
    def __init__(self, root):
        self.root = Path(root).absolute()
        self.root.mkdir(parents=True, exist_ok=True)
        if self.root.is_symlink():
            raise Problem("Choose a regular directory")
        self.safe(".derived").mkdir(exist_ok=True)
        manifest = self.safe("MANIFEST.yaml")
        if not manifest.exists():
            for folder in FOLDERS:
                self.safe(folder).mkdir(parents=True, exist_ok=True)
            for file in TEMPLATES:
                if not self.safe(file).exists():
                    self.atomic(file, template(file))
            if not self.safe("README.md").exists():
                self.atomic("README.md", (BASE / "vault-guide.md").read_text())
            self.atomic("MANIFEST.yaml", "format: neo\nversion: 1\n")
        version = load(manifest.read_text()).get("version")
        if type(version) is not int or version != 1:
            raise Problem("Unsupported vault version")
        for folder in ("audio", "photos", "video", "documents"):
            self.safe("media/" + folder).mkdir(parents=True, exist_ok=True)

    def safe(self, file):
        current = self.root
        for part in file.split("/"):
            if part in ("", ".", "..") or "\\" in part or "\0" in part:
                raise Problem("Invalid vault path")
            current = current / part
            if current.is_symlink():
                raise Problem("Symlink excluded")
        return current

    def check(self, file, version):
        target = self.safe(file)
        if not target.is_file() or digest(target.read_bytes()) != version:
            raise Problem(
                "File changed on disk. Copy your edits before reloading.", 409
            )

    def atomic(self, file, source, expected=None):
        target = self.safe(file)
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_name(f".{uuid4()}.tmp")
        try:
            with temp.open("xb") as out:
                out.write(source.encode())
                out.flush()
                os.fsync(out.fileno())
            if expected:
                self.check(file, expected)
                temp.replace(target)
            else:
                try:
                    target.hardlink_to(temp)
                except FileExistsError:
                    raise Problem("Path already exists", 409)
        finally:
            temp.unlink(missing_ok=True)

    def walk(self, folder):
        for item in sorted(self.safe(folder).iterdir()):
            file = folder + "/" + item.name
            if item.is_symlink() or ignored(file):
                continue
            if item.is_dir():
                yield from self.walk(file)
            elif item.is_file():
                yield file

    def sources(self):
        for folder in GROUPS:
            path = self.root / folder
            if not path.is_symlink() and path.is_dir():
                yield from self.walk(folder)
        for item in sorted(self.root.iterdir()):
            if (
                not item.is_symlink()
                and item.is_file()
                and not ignored(item.name)
                and note(item.name)
            ):
                yield item.name


def validate_path(file):
    if (
        not re.fullmatch(r".+\.(md|ya?ml)", file, re.IGNORECASE)
        or not note(file)
        or ignored(file)
        or ("/" in file and file.split("/")[0] not in GROUPS)
        or file.lower() in [x.lower() for x in SPECIAL]
        or file.startswith("memory/journal/")
    ):
        raise Problem("Choose a Markdown or YAML path in a knowledge folder")
