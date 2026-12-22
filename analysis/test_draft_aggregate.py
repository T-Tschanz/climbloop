import json
from pathlib import Path
import unittest

from draft.aggregate import aggregate, estimate
from draft.ingest import ingest
from draft.example import CUT, corpus, example, row


class AggregateTests(unittest.TestCase):
    def test_golden_pack_matches_desktop(self):
        golden = Path(__file__).resolve().parents[1] / "tests/fixtures/packs/example.json"
        pack, report = aggregate(ingest(example()), CUT, "fixture-1", 222, "BOTTOM")
        self.assertEqual(pack, json.loads(golden.read_text(encoding="utf8")))
        self.assertAlmostEqual(estimate(pack, "sustained", "dive")["adjusted"], 0.38333333333333)
        self.assertAlmostEqual(estimate(pack, "survival", "dive")["adjusted"], 0.61666666666667)
        self.assertEqual(report["firstItems"][0]["counts"], {"wins": 200, "games": 400})
        self.assertNotIn("local-key", json.dumps([pack, report]))
        self.assertNotIn("3031", json.dumps(pack))

    def test_sparse_zero_win_and_missing(self):
        prior, _ = aggregate(ingest(corpus(row(won=False))), CUT, "fixture-1", 222, "BOTTOM")
        self.assertIsNone(estimate(prior, "sustained", "all")["adjusted"])
        pack, _ = aggregate(ingest(corpus(row(won=False), row(2, candidateId="survival"))),
                            CUT, "fixture-1", 222, "BOTTOM")
        result = estimate(pack, "sustained", "all")
        self.assertEqual(result["counts"], {"wins": 0, "games": 1})
        self.assertEqual(result["adjusted"], 20 / 21)
        self.assertEqual(result["fallback"], "low-support")
        self.assertLess(result["wilson95"][0], result["wilson95"][1])
        self.assertEqual(estimate(pack, "absent", "all")["fallback"], "missing")

    def test_cutoff_is_exclusive_and_scope_is_exact(self):
        def fit(*extra):
            return aggregate(ingest(corpus(row(), *extra)), CUT, "fixture-1", 222, "BOTTOM")
        self.assertEqual(fit(), fit(row(2, end=CUT), row(3, end=CUT+1, won=False),
                                    row(4, patch="fixture-2"), row(5, championId=777)))
