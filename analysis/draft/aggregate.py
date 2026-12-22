"""Partial pooling for two separate decisions. Counts are observational.

Run from the repository root with:
python -m analysis.draft.aggregate INPUT.json CUTOFF_MS PATCH CHAMPION_ID ROLE
The CLI emits a JSON object containing the rune pack and a separate report.
Only fixtures can produce distributable packs here. Authorized cohorts remain
offline until a separate review establishes provenance and holdout performance.
"""
import argparse
import json
from pathlib import Path

from .ingest import ingest, positive

if __package__ == "draft":  # unittest discover -s analysis
    from analyze import wilson
else:
    from ..analyze import wilson


PRIOR_STRENGTH = 20  # Fixed pilot hyperparameter, chosen before evaluation.
MIN_SUPPORT = 50


def context(row):
    return "dive" if len({54, 254, 145, 111}.intersection(row.enemies)) >= 3 else "all"


def estimate(pack, candidate, scope):
    counts = next((entry["counts"] for entry in pack["rows"]
                   if entry["candidateId"] == candidate and entry["context"] == scope), None)
    if not counts:
        return dict(counts=None, adjusted=None, wilson95=None, fallback="missing")
    wins, n = counts["wins"], counts["games"]
    remaining = pack["baseline"]["games"] - n
    interval = wilson(wins, n)  # Observed proportion, not an interval for an adjusted estimate.
    if not remaining:
        return dict(counts=counts, adjusted=None, wilson95=interval, fallback="no-complement")
    prior = (pack["baseline"]["wins"] - wins) / remaining
    k = pack["priorStrength"]
    return dict(counts=counts, adjusted=(wins + k * prior) / (n + k), wilson95=interval,
                fallback="low-support" if n < MIN_SUPPORT else None)


def _counts(rows):
    return {"wins": sum(row.won for row in rows), "games": len(rows)}


def _decisions(rows, field, key):
    groups = {}
    for row in rows:
        decision = getattr(row, field)
        if decision is None:
            continue
        for scope in ("all", "dive") if context(row) == "dive" else ("all",):
            groups.setdefault((scope, decision), []).append(row)
    # The importer orders rows chronologically. Preserve first appearance
    # within a scope so the synthetic pack and desktop fixture match exactly.
    return [{key: choice, "context": scope, "counts": _counts(groups[scope, choice])}
            for scope, choice in sorted(groups, key=lambda pair: pair[0])]


def aggregate(data, cutoff, patch, champion, role):
    if not positive(cutoff):
        raise ValueError("Expected a positive prediction cutoff in milliseconds")
    rows = [r for r in data.rows if r.end < cutoff and (r.patch, r.champion, r.role) == (patch, champion, role)]
    pack = dict(version=1, source=data.source, patch=patch, championId=champion, role=role,
                cutoff=cutoff, priorStrength=PRIOR_STRENGTH, baseline=_counts(rows),
                rows=_decisions(rows, "candidate", "candidateId"))
    pages = [dict(candidateId=r["candidateId"], context=r["context"],
                  **estimate(pack, r["candidateId"], r["context"])) for r in pack["rows"]]
    items = _decisions(rows, "first_item", "itemId")
    for item in items:
        item["wilson95"] = wilson(**item["counts"])
    report = dict(region=data.region, provenance=data.provenance, queue=420,
                  pages=pages, firstItems=items, fallback=None if pages else "missing")
    return pack, report


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    group = cli.add_mutually_exclusive_group(required=True)
    group.add_argument("--example", action="store_true", help="run a synthetic pilot without an input file")
    group.add_argument("input", type=Path, nargs="?")
    cli.add_argument("cutoff", type=int, nargs="?")
    cli.add_argument("patch", nargs="?")
    cli.add_argument("champion", type=int, nargs="?")
    cli.add_argument("role", nargs="?")
    args = cli.parse_args()
    if args.example:
        from .example import CUT, example
        data = ingest(example())
        pack, report = aggregate(data, CUT, "fixture-1", 222, "BOTTOM")
    else:
        if args.role is None:
            cli.error("File input requires CUTOFF_MS PATCH CHAMPION_ID ROLE")
        data = ingest(json.loads(args.input.read_text(encoding="utf-8")))
        pack, report = aggregate(data, args.cutoff, args.patch, args.champion, args.role)
    print(json.dumps({"pack": pack if data.source == "fixture" and pack["rows"] else None,
                      "report": report}, indent=2))


if __name__ == "__main__":
    main()
