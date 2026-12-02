"""Reproducible descriptive analysis of ClimbLoop exports; Python 3.10+, stdlib only."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import platform

FIELDS = ("playedAt", "champion", "role", "patch", "won", "goldDiffAt10", "deathsBefore10")
Z = 1.959963984540054


def wilson(wins, games):
    if not games:
        return None
    p = wins / games
    denominator = 1 + Z * Z / games
    center = (p + Z * Z / (2 * games)) / denominator
    half = Z * math.sqrt(p * (1 - p) / games + Z * Z / (4 * games * games)) / denominator
    return [max(0, center - half), min(1, center + half)]


def parse_date(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("playedAt requires a timezone")
    return parsed.astimezone(timezone.utc)


def load_dataset(path):
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or payload.get("schemaVersion") not in (1, 2) or payload.get("source") not in ("demo", "riot"):
        raise ValueError("Expected a version 1 or 2 ClimbLoop analysis export with demo or riot source")
    rows = payload.get("matches")
    if not isinstance(rows, list):
        raise ValueError("matches must be an array")
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict) or any(key not in row for key in FIELDS):
            raise ValueError(f"Row {index}: missing fields")
        if any(not isinstance(row[key], str) or not row[key].strip() for key in ("playedAt", "champion", "role", "patch")):
            raise ValueError(f"Row {index}: invalid text field")
        parse_date(row["playedAt"])
        if row["role"] not in ("TOP", "JUNGLE", "MID", "BOTTOM", "SUPPORT") or type(row["won"]) is not bool:
            raise ValueError(f"Row {index}: invalid role or result")
        for key in ("goldDiffAt10", "deathsBefore10"):
            value = row[key]
            if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
                raise ValueError(f"Row {index}: invalid numeric evidence")
        early = row["deathsBefore10"]
        if early is not None and (early < 0 or early != int(early)):
            raise ValueError(f"Row {index}: early deaths must be a nonnegative integer or null")
    baselines = None
    if payload["schemaVersion"] == 2:
        metadata = payload.get("roleBaselines")
        filters = payload.get("filters")
        if not isinstance(metadata, list) or not isinstance(filters, dict) or any(
                not isinstance(filters.get(key), str) for key in ("champion", "role", "patch", "from", "to")):
            raise ValueError("Version 2 requires filter metadata and role-baseline counts")
        for key in ("from", "to"):
            if filters[key]:
                datetime.strptime(filters[key], "%Y-%m-%d")
        baselines = {}
        for item in metadata:
            if (not isinstance(item, dict) or item.get("role") not in ("TOP", "JUNGLE", "MID", "BOTTOM", "SUPPORT")
                    or type(item.get("games")) is not int or item["games"] < 1
                    or type(item.get("wins")) is not int or not 0 <= item["wins"] <= item["games"]
                    or item["role"] in baselines):
                raise ValueError("Invalid role-baseline counts")
            baselines[item["role"]] = {"games": item["games"], "wins": item["wins"]}
        selected_counts = defaultdict(lambda: {"games": 0, "wins": 0})
        for row in rows:
            day = parse_date(row["playedAt"]).date().isoformat()
            if (any(filters[key] and row[key] != filters[key] for key in ("champion", "role", "patch"))
                    or (filters["from"] and day < filters["from"])
                    or (filters["to"] and day > filters["to"])):
                raise ValueError("Exported row contradicts its filter metadata")
            counts = selected_counts[row["role"]]
            counts["games"] += 1
            counts["wins"] += row["won"]
        for role, selected in selected_counts.items():
            reference = baselines.get(role)
            if (reference is None or selected["wins"] > reference["wins"]
                    or selected["games"] - selected["wins"] > reference["games"] - reference["wins"]):
                raise ValueError("Reference cohort cannot contain the selected results")
    return payload["source"], [{key: row[key] for key in FIELDS} for row in rows], baselines


def summarize(rows):
    n = len(rows)
    wins = sum(row["won"] for row in rows)
    gold = [row["goldDiffAt10"] for row in rows if row["goldDiffAt10"] is not None]
    timing = [row for row in rows if row["deathsBefore10"] is not None]
    early = sum(row["deathsBefore10"] > 0 for row in timing)
    return {"games": n, "wins": wins, "win_rate": wins / n if n else None,
            "wilson_95": wilson(wins, n), "gold_games": len(gold),
            "mean_gold_at_10": sum(gold) / len(gold) if gold else None,
            "timing_games": len(timing), "early_death_rate": early / len(timing) if timing else None}


def analyze(rows, role_baselines=None):
    groups, roles = defaultdict(list), defaultdict(list)
    for row in rows:
        groups[(row["role"], row["champion"])].append(row)
        roles[row["role"]].append(row)
    comparisons = []
    for (role, champion), group in sorted(groups.items()):
        summary = summarize(group)
        reference = role_baselines[role] if role_baselines is not None else {
            "games": len(roles[role]), "wins": sum(row["won"] for row in roles[role])}
        baseline = reference["wins"] / reference["games"]
        comparisons.append({"champion": champion, "role": role, **summary,
                            "role_baseline": baseline,
                            "adjusted_rate": (summary["wins"] + 10 * baseline) / (summary["games"] + 10)})
    ordered = sorted(rows, key=lambda row: parse_date(row["playedAt"]))
    blocks = [{"first_game": start + 1, "last_game": min(start + 10, len(ordered)),
               **summarize(ordered[start:start + 10])} for start in range(0, len(ordered), 10)]
    return {"schema": {"playedAt": "timezone-aware timestamp", "champion": "string", "role": "role category",
                       "patch": "string", "won": "boolean", "goldDiffAt10": "number or null",
                       "deathsBefore10": "nonnegative integer or null"},
            "row_count": len(rows), "missingness": {key: sum(row[key] is None for row in rows) for key in FIELDS},
            "patch_counts": dict(sorted(Counter(row["patch"] for row in rows).items())),
            "summary": summarize(rows), "champions": comparisons, "chronological_blocks": blocks}


def percent(value):
    return "Unavailable" if value is None else f"{value * 100:.1f}%"


def markdown(report):
    summary = report["summary"]
    lines = ["# ClimbLoop descriptive analysis", "",
             "Illustrative fixture; not observed player results." if report["source"] == "demo" else "Derived personal match evidence; review before sharing.", "",
             f"Input SHA-256: `{report['input_sha256']}`", f"Python: {report['python_version']}; standard library only.", "",
             "## Data audit", "", f"Rows: {report['row_count']}. Patches: {json.dumps(report['patch_counts'], sort_keys=True)}.", "",
             "| Field | Type | Missing |", "| --- | --- | ---: |"]
    lines.extend(f"| {key} | {kind} | {report['missingness'][key]} |" for key, kind in report["schema"].items())
    lines += ["", "## Descriptive results", "",
              f"Observed win rate: {percent(summary['win_rate'])} ({summary['wins']}/{summary['games']}).",
              "95% Wilson interval: " + (" to ".join(percent(x) for x in summary["wilson_95"]) if summary["wilson_95"] else "Unavailable") + ".",
              f"Mean gold difference at 10: {summary['mean_gold_at_10']} (n={summary['gold_games']}).",
              f"Games with an early death: {percent(summary['early_death_rate'])} (n={summary['timing_games']}).", "",
              "| Champion | Role | Games | Observed | Role baseline | Adjusted | 95% Wilson interval |",
              "| --- | --- | ---: | ---: | ---: | ---: | --- |"]
    def label(value):
        return value.replace("|", "\\|").replace("\n", " ").replace("\r", " ").replace("<", "&lt;").replace(">", "&gt;")
    for row in report["champions"]:
        interval = " to ".join(percent(x) for x in row["wilson_95"])
        lines.append(f"| {label(row['champion'])} | {row['role']} | {row['games']} | {percent(row['win_rate'])} | {percent(row['role_baseline'])} | {percent(row['adjusted_rate'])} | {interval} |")
    lines += ["", "## Interpretation and limits", "",
              "Adjusted rate = (wins + 10 * role baseline) / (games + 10). Version 2 exports preserve the browser's reference-cohort counts; version 1 derives baselines from the input rows. "
              "This is descriptive shrinkage using an empirical reference, not a trained or validated win predictor.", "",
              "Null gold and early-death values are excluded from their own denominators. No missing evidence is imputed as zero. "
              "Wilson intervals assume binomial trials; repeated-player dependence, patch changes and selection can violate that assumption. "
              "Subgroups and repeated comparisons can be misleading when small. No hypothesis testing or causal effect is claimed.", "",
              "The chronological blocks in summary.json are descriptive. No predictive model is fitted and there is no training/test split. "
              "A future recommendation backtest must calculate all baselines and transformations from earlier games only. "
              "The fixture demonstrates reproducibility, not coaching effectiveness.", ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=Path(__file__).with_name("demo-matches.json"))
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "outputs" / "analysis")
    args = parser.parse_args()
    outputs = [args.output / "summary.json", args.output / "report.md"]
    if args.input.resolve() in [path.resolve() for path in outputs]:
        parser.error("Output must not overwrite the input dataset")
    source, rows, baselines = load_dataset(args.input)
    report = {"source": source, "input_sha256": hashlib.sha256(args.input.read_bytes()).hexdigest(),
              "python_version": platform.python_version(), "role_baselines": baselines, **analyze(rows, baselines)}
    args.output.mkdir(parents=True, exist_ok=True)
    outputs[0].write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    outputs[1].write_text(markdown(report), encoding="utf-8")
    print(f"Analyzed {len(rows)} rows ({source}). Reports: {args.output}")


if __name__ == "__main__":
    main()
