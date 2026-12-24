"""Offline normalized cohort boundary. The source adapter supplies an opaque
match grouping key, a candidate ID for an exact complete rune-page match, and
the first completed item after undo resolution. Unknown decisions are null.
The coarsened rank is usable only with a strictly earlier timestamp.
"""
from dataclasses import dataclass
import re


@dataclass(frozen=True)
class Observation:
    match: str
    slot: int
    start: int
    end: int
    patch: str
    champion: int
    role: str
    enemies: tuple[int, ...]
    won: bool
    candidate: str | None
    first_item: int | None
    rank: str | None


@dataclass(frozen=True)
class Cohort:
    source: str
    region: str
    provenance: str
    rows: tuple[Observation, ...]


def positive(n):
    return type(n) is int and 0 < n <= 2**53 - 1


def label(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value)


def ingest(data):
    if (not isinstance(data, dict) or set(data) != {"version", "source", "region", "provenance", "rows"}
            or not positive(data["version"]) or data["version"] != 1
            or data["source"] not in ("fixture", "authorized") or not label(data["region"])
            or not label(data["provenance"]) or not isinstance(data["rows"], list)):
        raise ValueError("Expected a versioned, single-source offline manifest")
    source = data["source"]
    pattern = r"fixture-[0-9]+" if source == "fixture" else r"[1-9][0-9]*\.[0-9]+"
    allowed = {"match", "slot", "start", "end", "patch", "queue", "source", "championId",
               "role", "enemies", "won", "candidateId", "firstItem", "rank", "rankAt",
               # Item paths and lane leads are read by other tools, never by the estimators here.
               "starters", "boots", "items", "lead10", "lead15"}
    rows, games = {}, {}
    for i, raw in enumerate(data["rows"]):
        if not isinstance(raw, dict) or not set(raw) <= allowed:
            raise ValueError(f"Unrecognized fields in row {i}")
        r = raw.get
        enemies = r("enemies")
        if (r("source") != source or r("queue") != 420 or not label(r("match"))
                or not positive(r("slot")) or r("slot") > 10
                or not positive(r("start")) or not positive(r("end")) or r("end") <= r("start")
                or not isinstance(r("patch"), str) or not re.fullmatch(pattern, r("patch"))
                or not positive(r("championId")) or type(r("won")) is not bool
                or r("role") not in ("TOP", "JUNGLE", "MID", "BOTTOM", "SUPPORT")
                or not isinstance(enemies, list) or len(enemies) != 5 or not all(map(positive, enemies))
                or len(set(enemies)) != 5 or r("championId") in enemies
                or (r("candidateId") is not None and not label(r("candidateId")))
                or (r("firstItem") is not None and not positive(r("firstItem")))):
            raise ValueError(f"Invalid ranked evidence in row {i}")
        rank = None
        if positive(r("rankAt")) and r("rankAt") < r("start") and r("rank") in (
                "IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD",
                "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"):
            rank = r("rank")
        row = Observation(r("match"), r("slot"), r("start"), r("end"), r("patch"),
                          r("championId"), r("role"), tuple(sorted(enemies)), r("won"),
                          r("candidateId"), r("firstItem"), rank)
        scope = row.start, row.end, row.patch
        if (games.setdefault(row.match, scope) != scope or
                rows.setdefault((row.match, row.slot), row) != row):
            raise ValueError(f"Conflicting match or slot in row {i}")
    ordered = sorted(rows.values(), key=lambda x: (x.start, x.match, x.slot))
    return Cohort(source, data["region"], data["provenance"], tuple(ordered))


def coverage(data):
    groups = {}
    for r in data.rows:
        key = r.patch, r.champion, r.role
        stats = groups.setdefault(key, dict(patch=r.patch, championId=r.champion, role=r.role,
                                            games=0, ranks=0, pages=0, firstItems=0))
        stats["games"] += 1
        stats["ranks"] += r.rank is not None
        stats["pages"] += r.candidate is not None
        stats["firstItems"] += r.first_item is not None
    return [groups[k] for k in sorted(groups)]
