"""Run with python tests/test_nei_export.py from the repository root."""

import base64
import importlib
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/data-export"))
from nei_handler_data import add_material_diagrams, register_view
from nei_registry import (
    add_generic_pages,
    add_nei_registry,
    add_page_facts,
    follow_native_order,
)

mob_info = importlib.import_module("mob-info")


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
        add_generic_pages(data, handler, [page], "nei-bee", (166, 84))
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

        def ore(block, damage):
            return f"i:gregtech:gt.blockores{block}:{damage}"

        def vein(name, weight, planet="moon"):
            lines = name.split("\n")
            wrapped = 5 * (len(lines) - 1)
            payload = dict(
                layers=[{"role": "primary", "goodsIds": ["raw", ore(2, 57)]}],
                dimensionGoodsIds={"World": planet},
                minY=20,
                maxY=50,
                weight=weight,
            )
            page = {
                "slots": [
                    slot("output", 3, 18 + wrapped, ore(6, 4057)),
                    slot("input", 3, 130, planet),
                ],
                "texts": words(
                    *((line, 13, 3 + 10 * row, 0) for row, line in enumerate(lines)),
                    ("Primary", 21, 18 + wrapped, 0),
                    ("20-50*", 39, 110, 0),
                    (str(weight), 136, 110, 0),
                ),
            }
            return {"category": "gt-ore-vein", "payload": payload}, page

        tin, tin_page = vein("Tin Vein", 5)
        rich, rich_page = vein("Rich Tin\nVein", 9)
        far, far_page = vein("Far Tin Vein", 5, "mars")
        boss = {
            "category": "mob-info",
            "id": "mob-info:mi~m~HEE~Eye",
            "title": "Kaga, the Ender Eye",
            "goodsIds": ["i:a:b:0:11"],
            "payload": {},
            "outputs": [{"goodsId": "i:a:b:0:11"}],
        }
        boss_page = {
            "slots": [slot("output", 7, 95, "i:a:b:0:22")],
            "texts": words(
                ("Rakamo, the Ender", 57, 7, 0x555555),
                (" Eye", 57, 17, 0x555555),
                ("Mod: Hardcore Ender Expansion", 57, 27, 0x555555),
                ("Normal drops", 6, 83, 0x555555),
            ),
        }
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
            [tin, rich, far, mob, boss],
            [
                {
                    "class": "gtneioreplugin.plugin.gregtech5.PluginGT5VeinStat",
                    "pages": [rich_page, far_page, tin_page],
                },
                {
                    "class": "com.kuba6000.mobsinfo.nei.MobHandler",
                    "pages": [mob_page, boss_page],
                },
            ],
        )
        self.assertEqual(tin["payload"]["veinName"], "Tin Vein")
        self.assertEqual(rich["payload"]["veinName"], "Rich Tin Vein")
        self.assertEqual(far["payload"]["veinName"], "Far Tin Vein")
        self.assertEqual(tin["payload"]["oreBlocks"], {"primary": [ore(6, 4057)]})
        # Bosses get a new first name in every game session, and long names wrap.
        self.assertEqual(boss["title"], "Kaga, the Ender Eye")
        self.assertEqual(
            boss["payload"]["lines"], [{"text": "Mod: Hardcore Ender Expansion"}]
        )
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

    def test_a_mob_page_without_its_drops_is_found_by_name_and_health(self):
        def mob(health):
            return {
                "category": "mob-info",
                "title": "Bat",
                "goodsIds": ["a"],
                "payload": {"health": health},
                "outputs": [{"goodsId": "a"}],
            }

        texts = (
            ("Bat", 57, 7),
            ("Mod: Minecraft", 57, 17),
            ("Max health: 6.0", 57, 27),
            ("Spawns everywhere", 57, 37),
            ("Normal drops", 6, 83),
        )
        page = {
            "slots": [],
            "texts": [
                {"text": text, "x": x, "y": y, "color": 0x555555}
                for text, x, y in texts
            ],
        }
        bat, other = mob(6.0), mob(20.0)
        add_page_facts(
            [bat, other],
            [{"class": "com.kuba6000.mobsinfo.nei.MobHandler", "pages": [page]}],
        )
        self.assertIn({"text": "Spawns everywhere"}, bat["payload"]["lines"])
        self.assertEqual(bat["outputs"], [{"goodsId": "a"}])
        self.assertNotIn("lines", other["payload"])

    def test_mobs_have_a_model_or_a_picture(self):
        def insert(table, *values):
            return f"INSERT INTO {table} VALUES({','.join(values)})\n"

        keys = ["mi~m~HEE~Bat", "mi~m~minecraft~Skeleton", "mi~m~minecraft~Skeleton~ab", "mi~m~HEE~aEye"]
        rows = [
            insert("ITEM", "'bone'", "", "'bone'", "0", "", "", "", "", "'mc'", "")
        ]
        for key in keys:
            mob = ["20", "", "'eye.png'", "'Mob'", "", "", "", "'Game'", ""]
            rows += [
                insert("MOB", f"'{key}'", "", *mob),
                insert("MOB_INFO", f"'{key}'", *["TRUE"] * 4, f"'{key}'"),
                insert(
                    "MOB_INFO_DROPS",
                    *(f"'{key}'", "'bone'", "TRUE", "FALSE", "0.5", "1", "'NORMAL'"),
                ),
            ]
        picture = bytes.fromhex("89504e470d0a1a0a")
        figure = {"width": 20, "height": 40, "bottom": 50, "parts": ["mob:Skeleton"]}
        with TemporaryDirectory() as folder:
            script = Path(folder) / "script.sql"
            script.write_text("".join(rows), encoding="utf-8")
            with ZipFile(Path(folder) / "images.zip", "w") as images:
                images.writestr("eye.png", picture)
                figures = {
                    name: figure
                    for name in ("Skeleton", "witherSkeleton", "HEE.a:Eye")
                }
                payloads = [
                    entry["payload"]
                    for entry in mob_info.records(script, images, figures)
                ]
                with self.assertRaisesRegex(ValueError, "Models of mobs"):
                    list(mob_info.records(script, images, {"Gone": figure}))
        self.assertEqual(
            [(shown.get("figure"), shown.get("portraitPng")) for shown in payloads],
            [
                (None, base64.b64encode(picture).decode("ascii")),
                (figure, None),
                (figure, None),
                (figure, None),
            ],
        )

    def test_pages_keep_what_their_handler_draws(self):
        data = {
            key: []
            for key in (
                "records",
                "categories",
                "serviceIconIds",
                "serviceIcons",
                "specialViewTypes",
            )
        }
        handler = dict({"class": "nasa"}, id="n", name="NASA", lookup="roles")

        def stack(item):
            return [{"goodsId": item, "amount": 40}]

        tank = dict(
            role="output", x=1, y=2, tank=True, width=16, height=40, capacity=80
        )
        gauge = dict(x=0, y=0, width=8, height=60, level=0.5, note="100 RF")
        pages = [
            {
                "slots": [
                    dict(role="input", x=x, y=0, alternatives=stack(item))
                    for x, item in enumerate(items)
                ]
                + [tank | {"alternatives": stack("f:oil"), "fromTop": True}],
                "gauges": [gauge],
                "icons": [],
            }
            for items in (["a"], ["b", "c"])
        ]
        add_generic_pages(data, handler, pages, "nei-n", (166, 80), own_slots=True)
        payload = data["records"][0]["payload"]
        self.assertEqual(payload["slots"][1]["capacity"], 80)
        self.assertTrue(payload["slots"][1]["fromTop"])
        self.assertEqual(payload["gauges"], [gauge])
        self.assertNotIn("icons", payload)
        # A page without the second slot still shows where it is.
        self.assertEqual(payload["slotPositions"], [(0, 0), (1, 0), (1, 2)])

    def test_details_from_the_matching_page(self):
        def slots(role, *goods):
            return [
                {"role": role, "x": 0, "y": 0, "alternatives": [{"goodsId": item}]}
                for item in goods
            ]

        trade = {
            "category": "vending-trade",
            "goodsIds": ["coin", "log", "gem"],
            "payload": {
                "fromCurrency": [{"goodsId": "coin"}],
                "fromItems": [{"goodsId": "log"}],
            },
        }
        bag = {"category": "loot-bag", "goodsIds": ["bag"], "payload": {}}
        follow_native_order(
            [trade, bag],
            [
                {
                    "class": "com.cubefury.vendingmachine.integration.nei.NeiRecipeHandler",
                    "allRecipes": 1,
                    "pages": [
                        {
                            "slots": slots("input", "log", "coin")
                            + slots("output", "gem")
                        }
                    ],
                },
                {
                    "class": "eu.usrv.enhancedlootbags.integration.nei.LootBagRecipeHandler",
                    "allRecipes": 1,
                    "pages": [
                        {
                            "slots": slots("input", "bag"),
                            "texts": [
                                {"text": "Also has loot from:"},
                                {"text": "Junk"},
                            ],
                        }
                    ],
                },
            ],
        )
        self.assertEqual(trade["payload"]["inputOrder"], ["log", "coin"])
        self.assertEqual(bag["payload"]["lootGroup"], "Junk")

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

    def test_multiblock_tabs_without_pages(self):
        def handler(name, **extra):
            return {
                "class": name,
                "handlerId": name,
                "tabName": "Multiblock Structure",
                "order": 0,
                **extra,
            }

        multiblocks = "blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler"
        data = {"records": []}
        add_nei_registry(
            data,
            {
                "schemaVersion": 1,
                "handlers": [handler(multiblocks, pages=[]), handler("other.Empty")],
            },
        )
        tab, empty = data["neiHandlers"]
        self.assertEqual(tab["specialViewTypeId"], f"nei-{multiblocks}")
        self.assertNotIn("specialViewTypeId", empty)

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
