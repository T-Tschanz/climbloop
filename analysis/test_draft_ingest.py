import json
import unittest

from draft.ingest import coverage, ingest
from draft.example import row, corpus


class IngestTests(unittest.TestCase):
    def test_dedup_coverage_rank_and_privacy(self):
        sample = row(rank="GOLD", rankAt=row()["end"])
        other = row(2, firstItem=None, candidateId=None, rank="SILVER", rankAt=row()["start"])
        data = ingest(corpus(sample, sample, other))
        self.assertEqual([None, "SILVER"], [r.rank for r in data.rows])
        self.assertEqual(coverage(data), [
            {"patch": "fixture-1", "championId": 222, "role": "BOTTOM", "games": 2,
             "ranks": 1, "pages": 1, "firstItems": 1}])
        self.assertNotIn("local-key", json.dumps(coverage(data)))

    def test_conflicting_duplicates_and_malformed_sources_fail_closed(self):
        for change in ({"won": False}, {"queue": 490}, {"championId": True},
                       {"end": row()["start"]}, {"patch": ""}, {"slot": 11},
                       {"slot": 2, "start": row()["start"] + 1}, {"puuid": "sentinel"},
                       {"source": "demo"}, {"enemies": [1, 2, 3, 4, 4]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ingest(corpus(row(), row(**change)))
        for bad in ({"source": "demo"}, {"source": "authorized"}, {"provenance": ""},
                    {"source": "authorized", "rows": [row(source="authorized")]}):
            with self.assertRaises(ValueError):
                ingest(dict(corpus(row()), **bad))

    def test_authorized_rows_cannot_mix_with_test_data(self):
        real = row(patch="16.23", source="authorized")
        manifest = dict(corpus(real), source="authorized")
        self.assertEqual(ingest(manifest).source, "authorized")
        with self.assertRaises(ValueError):
            ingest(dict(manifest, rows=[real, row(2)]))
