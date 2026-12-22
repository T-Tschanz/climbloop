"""Synthetic corpus shared by tests and the offline CLI. No game data."""
import json


CUT = 1_800_000_000_000


def row(number=1, **changes):
    start = 1_700_000_000_000 + number * 3_600_000
    return dict({
        "match": f"local-key-{number}", "slot": 1, "queue": 420, "patch": "fixture-1",
        "source": "fixture", "start": start, "end": start + 1_800_000,
        "championId": 222, "role": "BOTTOM", "enemies": [54, 254, 134, 145, 111],
        "won": True, "candidateId": "sustained", "firstItem": 3031,
    }, **changes)


def corpus(*rows):
    return {"version": 1, "source": "fixture", "region": "na1",
            "provenance": "pilot-v1", "rows": list(rows)}


def pilot():
    rows = []
    for page, wins in [("sustained", 35), ("survival", 65)]:
        for dive, count in [(True, wins), (False, 100 - wins)]:
            for i in range(100):
                rows.append(row(len(rows), won=i < count, candidateId=page,
                                enemies=row()["enemies"] if dive else [516, 113, 61, 81, 40]))
    return rows


def example():
    # Deliberately scripted labels to check arithmetic, never measure skill.
    holdout = []
    for i in range(100):
        start = CUT + i * 3_600_000
        candidate = "survival" if i % 2 else "sustained"
        holdout.append(row(401 + i, start=start, end=start + 1_800_000,
                           candidateId=None if i % 11 == 0 else candidate,
                           won=(i // 2) % 10 < (6 if i % 2 else 4)))
    return corpus(*pilot(), *holdout)


if __name__ == "__main__":
    print(json.dumps(example()))
