"""Run with python tests/test_nei_export.py from the repository root."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/data-export"))
from nei_handler_data import add_material_diagrams, register_view
from nei_registry import add_generic_pages, add_nei_registry


class NeiExportTest(unittest.TestCase):
    def test_reordered_bee_products(self):
        data = dict(
            records=[],
            categories=[],
            serviceIconIds=[],
            serviceIcons=[],
            specialViewTypes=[],
        )
        handler = {
            "id": "bee",
            "name": "Bee Produce",
            "class": "net.bdew.neiaddons.forestry.bees.BeeProduceHandler",
            "lookup": "native",
            "width": 166,
            "height": 84,
        }
        page = {
            "recipesFor": ["comb"],
            "usagesFor": ["queen"],
            "texts": [],
            "slots": [
                {
                    "role": role,
                    "x": i * 18,
                    "y": 0,
                    "alternatives": [{"goodsId": item, "amount": 1}],
                }
                for i, (role, item) in enumerate(
                    [("input", "queen"), ("output", "flesh"), ("auxiliary", "comb")]
                )
            ],
        }
        add_generic_pages(data, handler, [page], "nei-bee")
        self.assertEqual(data["records"][0]["productionGoodsIds"], ["comb", "flesh"])
        self.assertEqual(data["records"][0]["usageGoodsIds"], ["queen"])

    def test_directional_queries(self):
        def record(category, **payload):
            return {"category": category, "payload": payload, "goodsIds": ["harvest"]}

        crop = record(
            "crop-output",
            cropId="crop",
            drops=[{"goodsId": "harvest"}],
            soils=[[{"goodsId": "soil"}]],
        )
        pool = record("mutation-pool", memberSeeds=[{"goodsId": "seed"}])
        breeding = record(
            "crop-breeding",
            outputCrop="crop",
            outputSeed={"goodsId": "seed"},
            parents=[{"goodsId": "parent"}],
            blocksUnder=[{"goodsId": "rock"}],
        )
        trade = record(
            "vending-trade",
            toItems=[{"goodsIds": ["result"]}],
            fromItems=[{"goodsIds": ["input"]}],
            fromCurrency=[{"goodsIds": ["coin"]}],
            displayItem={"goodsIds": ["display"]},
        )
        ore = record("gt-ore-vein", dimensionGoodsIds={"Moon": "moon"})
        ore["goodsIds"] = ["moon", "copper"]
        add_nei_registry(
            {"records": [crop, pool, breeding, trade, ore]},
            {"schemaVersion": 1, "handlers": []},
        )
        self.assertEqual(pool["usageGoodsIds"], ["seed"])
        self.assertEqual(pool["productionGoodsIds"], ["seed"])
        self.assertEqual(breeding["usageGoodsIds"], ["parent", "rock", "soil"])
        self.assertEqual(breeding["payload"]["soils"], crop["payload"]["soils"])
        self.assertEqual(breeding["productionGoodsIds"], ["seed"])
        self.assertEqual(trade["usageGoodsIds"], ["coin", "input"])
        self.assertEqual(trade["productionGoodsIds"], ["result"])
        self.assertEqual(ore["productionGoodsIds"], ["copper"])
        self.assertEqual(ore["usageGoodsIds"], ["moon"])

    def test_native_scenes_replace_legacy_records(self):
        for category in ("worldgen-loot", "gt-ore-processing"):
            data = dict(
                records=[{"category": category}],
                categories=[],
                serviceIconIds=[],
                serviceIcons=[],
                specialViewTypes=[],
            )
            icon = register_view(data, category, "legacy", "old")
            add_material_diagrams(
                data,
                category,
                {
                    "label": "native",
                    "icon": "new",
                    "matches": {
                        "CRAFTING": {"output": ["scene"]},
                        "USAGE": {"input": ["scene"]},
                    },
                    "scenes": {"scene": {"labels": [], "groups": []}},
                },
            )
            (row,) = data["records"]
            self.assertEqual(row["serviceIconId"], icon)
            self.assertEqual(row["productionGoodsIds"], ["output"])
            self.assertEqual(row["usageGoodsIds"], ["input"])
            self.assertEqual(data["serviceIcons"][0]["goodsId"], "new")


if __name__ == "__main__":
    unittest.main()
