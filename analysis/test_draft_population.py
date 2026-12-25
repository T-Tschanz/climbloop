import json
import unittest

from draft.aggregate import aggregate
from draft.example import row
from draft.ingest import ingest
from draft.population import manifest, summarize

PAGE = "8000-8200-8008-8009-9104-8017-8233-8236-5005-5008-5001"
OTHER = PAGE.replace("8008", "8021")


def real(number, **changes):
    return row(number, **{"source": "authorized", "patch": "16.24", "candidateId": PAGE, **changes})


def lines(*matches):
    return [json.dumps({"match": rows[0]["match"] if rows else "rejected", "rows": rows}) + "\n" for rows in matches]


class PopulationTests(unittest.TestCase):
    def test_statistics_and_shrinkage(self):
        text = lines([real(1)], [], [real(2, won=False)], [real(3, candidateId=OTHER, firstItem=None)],
                     [real(4, patch="16.23")])
        report = summarize(ingest(manifest(text, "na1", "na1-emerald")))
        self.assertEqual(report["matches"], {"16.23": 1, "16.24": 3})
        old, new = report["champions"]
        self.assertEqual((new["wins"], new["games"], new["pickRate"]), (2, 3, 1))
        self.assertAlmostEqual(new["adjusted"], (2 + 20 * 0.5) / 23)
        self.assertTrue(new["lowSupport"])
        self.assertEqual([(k["perkId"], k["games"]) for k in new["keystones"]], [(8008, 2), (8021, 1)])
        # The other keystone won its only game, so that is the prior for the first one.
        self.assertAlmostEqual(new["keystones"][0]["adjusted"], (1 + 20 * 1) / 22)
        self.assertEqual(new["firstItems"][0]["games"], 2)
        # With a single choice there is nothing else to compare against.
        self.assertAlmostEqual(old["pages"][0]["adjusted"], 11 / 21)

    def test_real_rows_reach_existing_aggregation_without_match_keys(self):
        data = ingest(manifest(lines([real(1, lead10=dict(gold=300, cs=-5, xp=0), lead15=None)],
                                      [real(2, candidateId=OTHER)]), "na1", "na1-emerald"))
        pack, _ = aggregate(data, 1_800_000_000_000, "16.24", 222, "BOTTOM")
        self.assertEqual((pack["source"], len(pack["rows"])), ("authorized", 4))  # Two pages, each in the all and dive contexts.
        self.assertNotIn("local-key", json.dumps(summarize(data)))
