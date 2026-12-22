"""Run with python tests/test_nei_export.py from the repository root."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/data-export"))
from nei_handler_data import add_material_diagrams, register_view
from nei_registry import (
    add_generic_pages,
    add_nei_registry,
    add_page_facts,
    follow_native_order,
)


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

    def test_page_facts(self):
        def slot(role, x, y, *goods):
            stacks = [{"goodsId": item, "amount": 1} for item in goods]
            return {"role": role, "x": x, "y": y, "alternatives": stacks}

        def words(*rows):
            return [dict(text=t, x=x, y=y, color=c) for t, x, y, c in rows]

        def vein(name, ore, weight):
            payload = dict(
                layers=[{"role": "primary", "oreGoodsId": ore}],
                minY=20,
                maxY=50,
                weight=weight,
            )
            page = {
                "slots": [slot("output", 3, 18, "raw", ore)],
                "texts": words(
                    (name, 13, 3, 0), ("20-50*", 39, 110, 0), (str(weight), 136, 110, 0)
                ),
            }
            return {"category": "gt-ore-vein", "payload": payload}, page

        tin, tin_page = vein("Tin Vein", "tin", 5)
        rich, rich_page = vein("Rich Tin Vein", "tin", 9)
        mob = {
            "category": "mob-info",
            "title": "Bat",
            "goodsIds": ["a", "b"],
            "payload": {},
            "outputs": [{"goodsId": "a"}, {"goodsId": "b"}],
        }
        mob_page = {
            "slots": [
                slot("input", 38, 44, "vial"),
                slot("output", 7, 95, "b"),
                slot("output", 25, 95, "a"),
                slot("output", 43, 95, "a"),
            ],
            "texts": words(
                ("Bat", 57, 7, 0x555555),
                ("Mod: Minecraft", 57, 17, 0x555555),
                ("Can spawn infernal", 57, 27, 0xFF0000),
                ("Normal drops", 6, 83, 0x555555),
            ),
        }
        add_page_facts(
            [tin, rich, mob],
            [
                {
                    "class": "gtneioreplugin.plugin.gregtech5.PluginGT5VeinStat",
                    "pages": [rich_page, tin_page],
                },
                {"class": "com.kuba6000.mobsinfo.nei.MobHandler", "pages": [mob_page]},
            ],
        )
        self.assertEqual(tin["payload"]["veinName"], "Tin Vein")
        self.assertEqual(rich["payload"]["veinName"], "Rich Tin Vein")
        self.assertEqual([drop["goodsId"] for drop in mob["outputs"]], ["b", "a", "a"])
        self.assertEqual(
            mob["payload"],
            {
                "lines": [
                    {"text": "Mod: Minecraft"},
                    {"text": "Can spawn infernal", "color": 0xFF0000},
                ],
                "soulGoodsIds": ["vial"],
            },
        )
        self.assertIn("vial", mob["goodsIds"])

    def test_special_records_follow_nei_pages(self):
        def bag(name, *drops):
            return {
                "category": "loot-bag",
                "goodsIds": [name, *drops],
                "payload": {"drops": [{"goodsId": goods} for goods in drops]},
            }

        def page(*goods):
            slots = [{"alternatives": [{"goodsId": goods_id}]} for goods_id in goods]
            return {"slots": slots}

        other = {"category": "worldgen-loot", "goodsIds": ["a"], "payload": {}}
        records = [
            bag("rare", "a", "b"),
            other,
            bag("lost", "z"),
            bag("basic", "a", "c"),
        ]
        follow_native_order(
            records,
            [
                {
                    "class": "eu.usrv.enhancedlootbags.integration.nei.LootBagRecipeHandler",
                    "allRecipes": 2,
                    "pages": [page("basic", "c", "a"), page("rare", "b", "a")],
                }
            ],
        )
        self.assertEqual(
            [record["goodsIds"][0] for record in records],
            ["basic", "rare", "lost", "a"],
        )
        self.assertEqual(
            [drop["goodsId"] for drop in records[0]["payload"]["drops"]], ["c", "a"]
        )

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
