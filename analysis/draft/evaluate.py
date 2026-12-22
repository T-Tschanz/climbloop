"""Walk-forward check of observed rune choices, not a counterfactual win claim.

python -m analysis.draft.evaluate INPUT.json HOLDOUT_START_MS
"""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path

from .aggregate import context, estimate, MIN_SUPPORT, PRIOR_STRENGTH
from .ingest import ingest, positive


# Frozen pilot criteria. Passing can nominate a cohort for separate review only.
RULE = dict(minMatches=200, minCoverage=0.8, maxEceIncrease=0.01,
            maxLogLossIncrease=0, brierUpperBoundBelow=0, minSupport=MIN_SUPPORT,
            priorStrength=PRIOR_STRENGTH)


def metrics(pairs):
    """Brier, clipped log loss and expected calibration error in ten equal bins."""
    if not pairs:
        return None
    bins = [0.0] * 10
    brier = log_loss = 0
    for p, won in pairs:
        bins[min(int(p * 10), 9)] += p - won
        brier += (p - won) ** 2
        log_loss -= math.log(max(1e-15, p if won else 1 - p))
    n = len(pairs)
    return dict(brier=brier / n, logLoss=log_loss / n, ece10=sum(map(abs, bins)) / n)


def _summary(predictions, eligible, source):
    baseline = metrics([(a, win) for _, a, _, win in predictions])
    composition = metrics([(b, win) for _, _, b, win in predictions])
    n = len(predictions)
    coverage = n / eligible
    interval = None
    groups = defaultdict(float)
    status = "inconclusive"
    if n:
        # Cluster-robust standard error of paired Brier differences. Keep all
        # slots in a game together, including games with partial page coverage.
        mean = composition["brier"] - baseline["brier"]
        for match, a, b, won in predictions:
            groups[match] += (b - won) ** 2 - (a - won) ** 2 - mean
        g = len(groups)
        if g > 1:
            se = math.sqrt(g / (g - 1) * sum(v*v for v in groups.values())) / n
            interval = [mean - 1.96 * se, mean + 1.96 * se]
        if g >= RULE["minMatches"] and coverage >= RULE["minCoverage"]:
            passed = (interval[1] < RULE["brierUpperBoundBelow"] and
                      composition["logLoss"] - baseline["logLoss"] <= RULE["maxLogLossIncrease"] and
                      composition["ece10"] - baseline["ece10"] <= RULE["maxEceIncrease"])
            status = "manual-review" if passed else "hold"
    return dict(eligible=eligible, matches=len(groups), abstained=eligible - n,
                coverage=coverage, baseline=baseline, composition=composition,
                brierDifference95=interval, status="fixture-only" if source == "fixture" else status)


def _scope(row):
    return row.patch, row.champion, row.role


def _increment(counts, won):
    counts["games"] += 1
    counts["wins"] += int(won)


def evaluate(data, holdout):
    if not positive(holdout):
        raise ValueError("Expected a positive holdout start in milliseconds")
    finished = iter(sorted(data.rows, key=lambda row: row.end))
    pending = next(finished, None)
    totals = defaultdict(lambda: dict(wins=0, games=0))
    counts = defaultdict(lambda: dict(wins=0, games=0))
    predictions = defaultdict(list)
    eligible = defaultdict(int)
    for row in data.rows:  # Sorted by start. Same match slots have identical cutoffs.
        if row.start < holdout:
            continue
        eligible[row.patch] += 1
        while pending is not None and pending.end < row.start:
            key = _scope(pending)
            _increment(totals[key], pending.won)
            if pending.candidate is not None:
                _increment(counts[key, pending.candidate, "all"], pending.won)
                if context(pending) == "dive":
                    _increment(counts[key, pending.candidate, "dive"], pending.won)
            pending = next(finished, None)
        if row.candidate is None:
            continue
        scope = _scope(row)
        pack = dict(priorStrength=PRIOR_STRENGTH, baseline=totals[scope], rows=[
            dict(context=c, candidateId=row.candidate, counts=counts[scope, row.candidate, c])
            for c in ("all", "dive") if (scope, row.candidate, c) in counts
        ])
        baseline = estimate(pack, row.candidate, "all")
        composed = estimate(pack, row.candidate, context(row))
        if baseline["fallback"] or composed["fallback"]:
            continue
        predictions[row.patch].append((row.match, baseline["adjusted"], composed["adjusted"], row.won))
    return dict(holdout=holdout, source=data.source, rule=RULE.copy(), patches={
        patch: _summary(predictions[patch], count, data.source)
        for patch, count in sorted(eligible.items())
    })


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--example", action="store_true", help="run a synthetic pilot")
    group.add_argument("input", type=Path, nargs="?")
    parser.add_argument("holdout", type=int, nargs="?")
    args = parser.parse_args()
    if args.example:
        from .example import CUT, example
        args.holdout = CUT
        cohort = ingest(example())
    elif args.holdout is None:
        parser.error("File input requires a holdout timestamp")
    else:
        cohort = ingest(json.loads(args.input.read_text(encoding="utf-8")))
    print(json.dumps(evaluate(cohort, args.holdout), indent=2))
