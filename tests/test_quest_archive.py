"""Exercise the 2.9.3 single-file BetterQuesting source format."""

import gzip
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/data-export"))
from split_questbook import split


class QuestArchiveTest(unittest.TestCase):
    def test_order_and_long_ids(self):
        quest = {"questIDHigh:4": -1, "questIDLow:4": 9223372036854775807}
        line = {
            "questLineIDHigh:4": 0,
            "questLineIDLow:4": 1,
            "order:3": 0,
            "quests:9": {"0:10": {**quest, "x:3": 4}},
        }
        book = {
            "questSettings:10": {},
            "questDatabase:9": {"0:10": quest},
            "questLines:9": {
                "0:10": {**line, "order:3": 1, "questLineIDLow:4": 2},
                "1:10": line,
            },
        }
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "DefaultQuests.json.gz"
            root = Path(directory) / "DefaultQuests"
            source.write_bytes(gzip.compress(json.dumps(book).encode()))
            split(source, root)
            order = (root / "QuestLinesOrder.txt").read_text().splitlines()
            self.assertEqual([key[-1] for key in order], ["1", "2"])
            path = root / "Quests/ffffffff-ffff-ffff-7fff-ffffffffffff.json"
            self.assertEqual(json.loads(path.read_text()), quest)
            placement = root / "QuestLines" / order[0] / "000000.json"
            self.assertEqual(json.loads(placement.read_text()), {**quest, "x:3": 4})
            with self.assertRaises(FileExistsError):
                split(source, root)


if __name__ == "__main__":
    unittest.main()
