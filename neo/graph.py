import posixpath as path
import re
from urllib.parse import unquote

from .records import Problem, valid_date


def stem(name):
    return re.sub(r"\.(md|ya?ml)$", "", name.lower())


def graph_for(records, issues):
    aliases = {}
    ids = {r["id"] for r in records}
    for r in records:
        for name in (r["file"], path.basename(r["file"]), r["title"]):
            if name and aliases.setdefault(stem(name), r["id"]) != r["id"]:
                aliases[stem(name)] = None
    edges = []
    for r in records:

        def resolve(raw, file=r["file"]):
            if not isinstance(raw, str):
                return None
            name = unquote(re.split("[|#]", raw)[0].strip())
            if name in ids:
                return name
            relative = path.normpath(path.join(path.dirname(file), name))
            return aliases.get(stem(relative)) or aliases.get(stem(name))

        def report(message, file=r["file"]):
            issues.append({"file": file, "message": message})

        links = r["meta"].get("relationships")
        if links is None:
            links = []
        if not isinstance(links, list):
            report("Expected a list of relationships")
            links = []
        links = links.copy()
        for wiki, markdown in re.findall(
            r"\[\[([^\]\n]+)\]\]|\[[^\]\n]*\]\(([^)\n]+)\)", r["body"]
        ):
            name = wiki or markdown
            if re.match("(?:[a-z]+:|#)", name, re.IGNORECASE) or (
                re.search(r"\.[a-z0-9]+$", name, re.IGNORECASE)
                and stem(name) == name.lower()
            ):
                continue
            links.append({"target": name})
        for link in links:
            if not isinstance(link, dict):
                link = {}
            target = resolve(link.get("target"))
            origin = resolve(link["source"]) if link.get("source") else r["id"]
            start, end = link.get("valid_from"), link.get("valid_until")
            if not origin or not target:
                report("Unresolved link to " + str(link.get("target", "undefined")))
                continue
            if any(d is not None and not valid_date(d) for d in (start, end)) or (
                start and end and end < start
            ):
                report("Invalid relationship dates")
                continue
            refs = (
                [resolve(item) for item in link["evidence"]]
                if isinstance(link.get("evidence"), list)
                else []
            )
            if None in refs:
                report("Unresolved evidence")
            edges.append(
                {
                    "from": origin,
                    "to": target,
                    "type": link["type"]
                    if isinstance(link.get("type"), str)
                    else "mentions",
                    "valid_from": start,
                    "valid_until": end,
                    "evidence": list(filter(bool, refs)),
                    "record": r["id"],
                }
            )
    return edges


def query(index, day):
    if day and not valid_date(day):
        raise Problem("Invalid date")
    edges = [
        e
        for e in index.edges()
        if not day
        or (
            (not e["valid_from"] or e["valid_from"] <= day)
            and (not e["valid_until"] or day < e["valid_until"])
        )
    ]
    nodes = []
    for r in index.search():
        title = (
            r["title"]
            or r["body"][:40]
            or (r["files"] and r["files"][0]["name"])
            or r["file"]
        )
        nodes.append(
            {"id": r["id"], "title": title, "file": r["file"], "type": r["type"]}
        )
    return {"nodes": nodes, "edges": edges}
