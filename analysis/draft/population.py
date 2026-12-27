"""Champion, rune and first-item statistics from collected real matches.

python -m analysis.draft.population outputs/population/na1-diamond-emerald

Writes cohort.json (input for aggregate.py and evaluate.py) and report.json next to the
collected matches. Everything here describes what players chose and how those games ended.
It does not show that a choice caused a win. First items carry an extra bias: only players
who lived to finish one are counted. The report never feeds the live app; that needs review.
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path

from .aggregate import MIN_SUPPORT, PRIOR_STRENGTH
from .ingest import coverage, ingest, label

if __package__ == "draft":  # unittest discover -s analysis
    from analyze import wilson
else:
    from ..analyze import wilson

TOP = 10


def manifest(lines, region, provenance):
    rows = [row for line in lines if line.strip() for row in json.loads(line)["rows"]]
    return dict(version=1, source="authorized", region=region, provenance=provenance, rows=rows)


def _stat(wins, games, prior):
    return dict(wins=wins, games=games, winRate=wins / games,
                adjusted=(wins + PRIOR_STRENGTH * prior) / (games + PRIOR_STRENGTH),
                wilson95=wilson(wins, games), lowSupport=games < MIN_SUPPORT)


def _choices(rows, choose, key):
    """Rank one decision by popularity, shrinking towards the champion's other recorded choices."""
    groups = defaultdict(lambda: [0, 0])
    for row in rows:
        choice = choose(row)
        if choice is not None:
            groups[choice][0] += row.won
            groups[choice][1] += 1
    wins, games = (sum(g[i] for g in groups.values()) for i in (0, 1))
    result = []
    for choice, (w, n) in sorted(groups.items(), key=lambda g: (-g[1][1], str(g[0])))[:TOP]:
        prior = (wins - w) / (games - n) if games > n else 0.5
        result.append({key: choice, "share": n / games, **_stat(w, n, prior)})
    return result


def keystone(row):
    return int(row.candidate.split("-")[2]) if row.candidate else None


def summarize(data):
    scopes = defaultdict(list)
    matches = defaultdict(set)
    for row in data.rows:
        scopes[row.patch, row.champion, row.role].append(row)
        matches[row.patch].add(row.match)
    champions = []
    for (patch, champion, role), rows in sorted(scopes.items()):
        # Each match has one winning team, so 50% is the exact average over all slots.
        champions.append(dict(
            patch=patch, championId=champion, role=role,
            pickRate=len(rows) / len(matches[patch]),
            **_stat(sum(r.won for r in rows), len(rows), 0.5),
            keystones=_choices(rows, keystone, "perkId"),
            pages=_choices(rows, lambda r: r.candidate, "candidateId"),
            firstItems=_choices(rows, lambda r: r.first_item, "itemId")))
    return dict(version=1, region=data.region, provenance=data.provenance, queue=420,
                matches={patch: len(found) for patch, found in sorted(matches.items())},
                priorStrength=PRIOR_STRENGTH, minSupport=MIN_SUPPORT, champions=champions)


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("folder", type=Path)
    folder = cli.parse_args().folder
    region = folder.name.split("-")[0]
    if not label(folder.name):
        cli.error("Pass the folder the collector created, such as outputs/population/na1-diamond-emerald")
    with (folder / "matches.jsonl").open(encoding="utf-8") as lines:
        cohort = manifest(lines, region, folder.name)
    data = ingest(cohort)
    if not data.rows:
        cli.error("No usable matches collected yet")
    report = summarize(data)
    (folder / "cohort.json").write_text(json.dumps(cohort), encoding="utf-8")
    (folder / "report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    groups = coverage(data)
    print(f"Matches by patch: {report['matches']}")
    print(f"{len(groups)} champion-role-patch groups, "
          f"{sum(g['games'] >= MIN_SUPPORT for g in groups)} with at least {MIN_SUPPORT} games")
    for name, title in (("pages", "rune page"), ("firstItems", "first item")):
        print(f"{sum(g[name] for g in groups) / len(data.rows):.1%} of player slots have a {title}")


if __name__ == "__main__":
    main()
