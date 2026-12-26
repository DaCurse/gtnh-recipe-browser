"""Turn the runtime NEI handler registry capture into browser sidecar data.

The capture (BrowserNeiRegistryCapture.java) records every crafting and usage
handler NEI 2.8.176-GTNH registers, in registration order, with the facts NEI
itself uses to build the recipe screen:

* tab order: ``NEIClientConfig.getHandlerOrder`` (handlerordering.csv), then
  serial handlers before parallel ones, each in registration order
  (``RecipeHandlerQuery.getRecipeHandlersParallel`` + stable sort);
* tab icon: ``HandlerInfo`` image, else item stack, else the first two
  characters of ``getRecipeName`` (``GuiRecipeTab.drawForeground``);
* tab tooltip: ``getRecipeTabName``;
* catalysts: ``RecipeCatalysts.getRecipeCatalysts``.

Handlers with no browser pipeline of their own also carry their native pages
(positioned stacks, recipe height and the strings their ``drawForeground``
draws). Those become special records in an ``nei-<handler>`` category.
"""

import hashlib
import re

# Existing sidecar categories and the NEI handler that defines each one.
# Classes from the pinned handler sources; diagrams by NEI Custom Diagram group.
SPECIAL_CATEGORY_HANDLERS = {
    "crop-output": "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHCropHandler",
    "mutation-pool": "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHMutationPoolHandler",
    "crop-breeding": "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHCropstickBreedingHandler",
    "gt-ore-vein": "gtneioreplugin.plugin.gregtech5.PluginGT5VeinStat",
    "gt-small-ore": "gtneioreplugin.plugin.gregtech5.PluginGT5SmallOreStat",
    "meteor-ritual": "WayofTime.alchemicalWizardry.client.nei.NEIMeteorRecipeHandler",
    "loot-bag": "eu.usrv.enhancedlootbags.integration.nei.LootBagRecipeHandler",
    "vending-trade": "com.cubefury.vendingmachine.integration.nei.NeiRecipeHandler",
    "worldgen-loot": "neicustomdiagram.diagramgroup.forge.worldgenloot",
    "gt-ore-processing": "neicustomdiagram.diagramgroup.gregtech.oreprocessing",
    "gt-circuits": "neicustomdiagram.diagramgroup.gregtech.circuits",
    "gt-lenses": "neicustomdiagram.diagramgroup.gregtech.lenses",
    "gt-material-tools": "neicustomdiagram.diagramgroup.gregtech.materialtools",
    "gt-material-parts": "neicustomdiagram.diagramgroup.gregtech.materialparts",
    "mob-info": "com.kuba6000.mobsinfo.nei.MobHandler",
    "infernal-drops": "com.kuba6000.mobsinfo.nei.MobHandlerInfernal",
    "botania-pure-daisy": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerPureDaisy",
    "botania-mana-pool": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerManaPool",
    "botania-petal-apothecary": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerPetalApothecary",
    "botania-runic-altar": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerRunicAltar",
    "botania-elven-trade": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerElvenTrade",
    "botania-brewery": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerBrewery",
    "botania-floating-flowers": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerFloatingFlowers",
    "botania-lexica": "vazkii.botania.client.integration.nei.recipe.RecipeHandlerLexicaBotania",
    "blood-magic-alchemy": "WayofTime.alchemicalWizardry.client.nei.NEIAlchemyRecipeHandler",
    "blood-magic-altar": "WayofTime.alchemicalWizardry.client.nei.NEIAltarRecipeHandler",
    "blood-magic-calcinator": "WayofTime.alchemicalWizardry.client.nei.NEICalcinatorHandler",
    "blood-magic-orb-shaped": "WayofTime.alchemicalWizardry.client.nei.NEIBloodOrbShapedHandler",
    "tinkers-casting-table": "tconstruct.plugins.nei.RecipeHandlerCastingTable",
    "tinkers-smeltery-melting": "tconstruct.plugins.nei.RecipeHandlerMelting",
}

# NESQL recipe types that are not GT recipe maps, by the NEI handler that
# draws them. GT recipe maps are linked by their RecipeCategory instead
# (including GT's Compressor map, which NESQL files as avaritia:Compressor).
RECIPE_TYPE_HANDLERS = {
    "recipeType:minecraft:Crafting%20(Shaped)": "codechicken.nei.recipe.ShapedRecipeHandler",
    "recipeType:minecraft:Crafting%20(Shapeless)": "codechicken.nei.recipe.ShapelessRecipeHandler",
    # NESQL files vanilla smelting under gregtech; NEI draws it with its own handler.
    "recipeType:gregtech:Furnace": "codechicken.nei.recipe.FurnaceRecipeHandler",
    "recipeType:avaritia:Extreme%20Crafting%20(Shaped)": "fox.spiteful.avaritia.compat.nei.ExtremeShapedRecipeHandler",
    "recipeType:avaritia:Extreme%20Crafting%20(Shapeless)": "fox.spiteful.avaritia.compat.nei.ExtremeShapelessRecipeHandler",
    "recipeType:thaumcraft:Crucible": "com.gtnewhorizons.aspectrecipeindex.nei.AlchemyRecipeHandler",
    "recipeType:thaumcraft:Magical%20Crafting%20(Shaped)": "com.gtnewhorizons.aspectrecipeindex.nei.arcaneworkbench.ShapedArcaneRecipeHandler",
    "recipeType:thaumcraft:Magical%20Crafting%20(Shapeless)": "com.gtnewhorizons.aspectrecipeindex.nei.arcaneworkbench.ShapelessArcaneRecipeHandler",
    "recipeType:thaumcraft:Arcane%20Infusion": "com.gtnewhorizons.aspectrecipeindex.nei.InfusionRecipeHandler",
    "recipeType:thaumcraft:Item%20aspects": "com.gtnewhorizons.aspectrecipeindex.nei.ItemsContainingAspectHandler",
}

# GTNH 2.8 has Thaumcraft NEI Additions in place of AspectRecipeIndex.
THAUMCRAFT_NEI_ADDITIONS = "ru.timeconqueror.tcneiadditions.nei."
RECIPE_TYPE_HANDLERS_28 = {
    "recipeType:thaumcraft:Crucible": THAUMCRAFT_NEI_ADDITIONS
    + "TCNACrucibleRecipeHandler",
    "recipeType:thaumcraft:Magical%20Crafting%20(Shaped)": THAUMCRAFT_NEI_ADDITIONS
    + "arcaneworkbench.ArcaneCraftingShapedHandler",
    "recipeType:thaumcraft:Magical%20Crafting%20(Shapeless)": THAUMCRAFT_NEI_ADDITIONS
    + "arcaneworkbench.ArcaneCraftingShapelessHandler",
    "recipeType:thaumcraft:Arcane%20Infusion": THAUMCRAFT_NEI_ADDITIONS
    + "TCNAInfusionRecipeHandler",
    "recipeType:thaumcraft:Item%20aspects": THAUMCRAFT_NEI_ADDITIONS
    + "AspectFromItemStackHandler",
}

# Handlers without loadUsageRecipes(ItemStack): AspectRecipeIndex 1.1.7 opens
# "Items Containing Aspect" for an aspect in Recipes, and lists every aspect in
# the Usages of the handler's catalysts.
RECIPES_ONLY = {"com.gtnewhorizons.aspectrecipeindex.nei.ItemsContainingAspectHandler"}

GENERIC_PREFIX = "nei-"

# Multiblocks are recorded on their own, and before 2.9.0 the mod gives NEI no pages.
MULTIBLOCK_CLASSES = "blockrenderer6343."


def handler_key(entry):
    """NEI's own identity in handlerordering.csv and hiddenhandlers.cfg."""
    return entry.get("orderKey") or entry.get("overlayIdentifier") or entry["handlerId"]


def assign_ids(handlers):
    """Stable, unique IDs. Several handlers share an overlay ID (``crafting``)."""
    by_key = {}
    for entry in handlers:
        by_key.setdefault(handler_key(entry), []).append(entry)
    ids = {}
    for key, group in by_key.items():
        for entry in group:
            candidate = key
            if len(group) > 1:
                simple = entry["class"].rsplit(".", 1)[-1]
                shared = [o for o in group if o["class"].rsplit(".", 1)[-1] == simple]
                owner = simple if len(shared) == 1 else entry["class"]
                candidate = f"{key}@{owner}"
                if sum(1 for other in group if other["class"] == entry["class"]) > 1:
                    candidate += "@" + slug(entry.get("tabName") or "")
            if candidate in ids.values():
                raise ValueError(f"Ambiguous NEI handler identity {candidate}")
            ids[id(entry)] = candidate
    return ids


def slug(value):
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-") or "handler"


def ranks(handlers, direction):
    """Position in NEI's query list: serial handlers first, then parallel ones."""
    listed = [entry for entry in handlers if f"{direction}Index" in entry]
    ordered = sorted(
        listed,
        key=lambda entry: (
            0 if entry.get(f"{direction}Serial") else 1,
            entry[f"{direction}Index"],
        ),
    )
    return {id(entry): rank for rank, entry in enumerate(ordered)}


def glyph(entry):
    # GuiRecipeTab.drawForeground: first two characters of getRecipeName().
    name = entry.get("recipeName") or entry.get("tabName") or "?"
    return name[:2]


def special_category_for(entry):
    for category, owner in SPECIAL_CATEGORY_HANDLERS.items():
        if owner in (
            entry["class"],
            entry.get("overlayIdentifier"),
            entry.get("handlerId"),
        ):
            return category
    return None


def slot_goods(value):
    """Read alternatives from the nested RuntimeSpecialAdapter slot payloads."""
    if isinstance(value, list):
        for item in value:
            yield from slot_goods(item)
    elif isinstance(value, dict):
        if value.get("goodsId"):
            yield value["goodsId"]
        yield from value.get("goodsIds", [])
        for item in value.values():
            if isinstance(item, (list, dict)):
                yield from slot_goods(item)


def add_nei_registry(sidecar, registry):
    if registry.get("schemaVersion") != 1:
        raise ValueError("Unsupported NEI registry capture schema")
    native_scenes = set()
    bags = {}
    for entry in registry["handlers"]:
        for seed, bag_ids in entry.get("seedBags", {}).items():
            for bag in bag_ids:
                bags.setdefault(bag, set()).add(seed)
    soils = {
        record["payload"]["cropId"]: record["payload"].get("soils", [])
        for record in sidecar["records"]
        if record["category"] == "crop-output" and "cropId" in record["payload"]
    }
    for record in sidecar["records"]:
        payload = record["payload"]
        if payload.get("nativeScene"):
            native_scenes.add(record["category"])
        if record["category"] == "loot-bag" and payload.get("bagGoodsId"):
            record["usageGoodsIds"] = [payload["bagGoodsId"]]
            record["productionGoodsIds"] = sorted(
                {drop["goodsId"] for drop in payload["drops"] if drop.get("goodsId")}
                | bags.get(payload["bagGoodsId"], set())
            )
            if payload["bagGoodsId"] in bags:
                record["goodsIds"] = sorted(
                    set(record["goodsIds"]) | bags[payload["bagGoodsId"]]
                )
        elif record["category"] == "crop-output":
            record["productionGoodsIds"] = sorted(
                {drop["goodsId"] for drop in payload["drops"] if drop.get("goodsId")}
            )
            record["usageGoodsIds"] = sorted(
                set(record["goodsIds"]) - set(record["productionGoodsIds"])
            )
        elif record["category"] in ("gt-ore-vein", "gt-small-ore") and payload.get(
            "dimensionGoodsIds"
        ):
            # PluginGT5VeinStat and PluginGT5SmallOreStat.loadUsageRecipes
            # both require ItemDimensionDisplay.getDimension(stack).
            displays = set(payload["dimensionGoodsIds"].values())
            record["productionGoodsIds"] = sorted(set(record["goodsIds"]) - displays)
            record["usageGoodsIds"] = sorted(displays)
        elif record["category"] == "vending-trade":
            # vendingmachine 0.4.105 NeiRecipeHandler.loadCraftingRecipes
            # checks toItems. loadUsageRecipes checks fromItems and currency.
            record["productionGoodsIds"] = sorted(set(slot_goods(payload["toItems"])))
            record["usageGoodsIds"] = sorted(
                set(slot_goods([payload["fromItems"], payload["fromCurrency"]]))
            )
        elif record["category"] == "mutation-pool" and payload.get("memberSeeds"):
            # CropsNH 2.0.142 NEICropsNHMutationPoolHandler delegates usage
            # to crafting, resolving a crop card rather than its harvest.
            members = sorted(set(slot_goods(payload["memberSeeds"])))
            record["productionGoodsIds"] = members
            record["usageGoodsIds"] = members
        elif record["category"] == "crop-breeding" and payload.get("outputSeed"):
            record["productionGoodsIds"] = [payload["outputSeed"]["goodsId"]]
            # CachedBreedingRecipe uses the output card's soils and the
            # mutation's own subsoils. Both slots must be materialized.
            payload["soils"] = soils.get(payload["outputCrop"], [])
            # NEICropsNHCropstickBreedingHandler.loadUsageRecipesDo checks
            # parents, the output's soil list and under-block requirements.
            used = set(
                slot_goods(
                    [
                        payload["parents"],
                        payload["soils"],
                        payload.get("blocksUnder", payload.get("underBlocks", [])),
                    ]
                )
            )
            record["usageGoodsIds"] = sorted(used)
            record["goodsIds"] = sorted(set(record["goodsIds"]) | used)
    handlers = registry["handlers"]
    add_page_facts(sidecar["records"], handlers)
    follow_native_order(sidecar["records"], handlers)
    ids = assign_ids(handlers)
    crafting = ranks(handlers, "crafting")
    usage = ranks(handlers, "usage")
    recipe_types = {}
    for owners in (RECIPE_TYPE_HANDLERS, RECIPE_TYPE_HANDLERS_28):
        for recipe_type, owner in owners.items():
            recipe_types.setdefault(owner, []).append(recipe_type)
    rows = []
    looks = [(entry["class"], entry.get("tabName")) for entry in handlers]
    for entry in handlers:
        handler_id = ids[id(entry)]
        row = {
            "id": handler_id,
            "class": entry["class"],
            "key": handler_key(entry),
            "name": entry.get("tabName") or entry.get("recipeName") or handler_id,
            "recipeName": entry.get("recipeName") or "",
            "order": entry["order"],
            "hidden": bool(entry.get("hidden")),
            "glyph": glyph(entry),
            "allRecipes": max(entry.get("allRecipes", -1), -1),
            "catalystGoodsIds": sorted(
                {stack["goodsId"] for stack in entry.get("catalysts", []) if stack}
            ),
        }
        if id(entry) in crafting:
            row["craftingRank"] = crafting[id(entry)]
        if id(entry) in usage:
            row["usageRank"] = usage[id(entry)]
        if entry.get("icon"):
            row["iconGoodsId"] = entry["icon"]["goodsId"]
        if entry.get("gtRecipeMap"):
            if entry.get("seedRecipeInputs"):
                row["seedRecipeInputs"] = sorted(set(entry["seedRecipeInputs"]))
            row["gtRecipeMap"] = entry["gtRecipeMap"]
            row["gtCategory"] = entry["gtCategory"]
        if entry["class"] in recipe_types:
            row["recipeTypeIds"] = sorted(recipe_types[entry["class"]])
        if entry["class"] in RECIPES_ONLY:
            row["recipesOnly"] = True
        category = special_category_for(entry)
        if category:
            row["specialViewTypeId"] = category
            if category in native_scenes:
                row["lookup"] = "native"
        elif entry.get("pages") and not entry.get("sampleOnly"):
            category = GENERIC_PREFIX + re.sub(r"[^A-Za-z0-9._@-]+", "-", handler_id)
            if category in {row.get("specialViewTypeId") for row in rows}:
                raise ValueError(f"Generic NEI category collision {category}")
            row["specialViewTypeId"] = category
            row["lookup"] = entry.get("lookup", "roles")
            # Tabs that look alike to the browser, such as the eight rocket tiers,
            # cannot share one background picture. They list their own slots.
            alike = looks.count((entry["class"], entry.get("tabName"))) > 1
            size = (entry.get("width", 166), entry.get("height", 65))
            add_generic_pages(sidecar, row, entry["pages"], category, size, alike)
        elif entry["class"].startswith(MULTIBLOCK_CLASSES):
            row["specialViewTypeId"] = GENERIC_PREFIX + handler_id
            row["lookup"] = "native"
        rows.append(row)
    sidecar["neiHandlers"] = rows
    sidecar["neiConfig"] = registry.get("config", {})
    sidecar["gtRecipeCategories"] = registry.get("gtRecipeCategories", [])
    sidecar["unlistedGoods"] = registry.get("unlistedGoods", [])
    for name in ("itemSubtypes", "itemBlocks"):
        if name in registry:
            sidecar[name] = registry[name]


def ore_material(goods_id):
    """GregTech stores the material of an ore in the last three digits of its damage."""
    if goods_id.startswith("i:gregtech:"):
        return int(goods_id.split(":")[3]) % 1000
    return goods_id


def mob_name(title):
    # Hardcore Ender Expansion bosses get a random first name at every start.
    return re.sub(r"^\w+(?=, the )|\s", "", title)


def plain_item(goods_id):
    """An item's ID without the hash of its data."""
    return ":".join(goods_id.split(":")[:4])


def page_facts(record, page, item=str):
    """What a captured page prints about a record, or None for another record's page."""
    payload = record["payload"]
    texts = page["texts"]
    first = [
        (slot, {stack["goodsId"] for stack in slot["alternatives"]})
        for slot in page["slots"]
        if slot["alternatives"]
    ]
    if record["category"] == "gt-ore-vein":
        # The four layers sit in one column, the vein's planets below them.
        # NEI shows each ore in the stone of those planets, so veins that share
        # their ores, height and weight still differ in planets.
        rows = {slot["y"]: slot for slot, _ in first if slot["x"] == 3}
        planets = {
            goods_id for slot, goods in first if slot["y"] >= 130 for goods_id in goods
        }
        if planets != set(payload["dimensionGoodsIds"].values()):
            return None
        # A name too long for one line moves the layers down.
        primary = next(i for i, text in enumerate(texts) if text["text"] == "Primary")
        wrapped = texts[primary]["y"] - 18
        blocks = {}
        for layer in payload["layers"]:
            y = {"primary": 18, "secondary": 40, "between": 62, "sporadic": 84}[
                layer["role"]
            ]
            drawn = [
                stack["goodsId"]
                for stack in rows.get(y + wrapped, {}).get("alternatives", [])
            ]
            forms = {ore_material(goods_id) for goods_id in layer["goodsIds"]}
            if forms.isdisjoint(map(ore_material, drawn)):
                return None
            blocks[layer["role"]] = drawn
        printed = {text["text"].rstrip("*") for text in texts}
        height = f"{payload['minY']}-{payload['maxY']}"
        if height not in printed or str(payload["weight"]) not in printed:
            return None
        name = " ".join(text["text"] for text in texts[:primary])
        return {"veinName": name, "oreBlocks": blocks}
    # Some mods never translate their entity. NEI falls back to its plain name.
    names = [record["title"]]
    if untranslated := re.fullmatch(r"entity\.(.+)\.name", record["title"]):
        names = [untranslated.group(1), ".".join(record["id"].split("~")[2:])]
    # A long name wraps onto lines that start with a space, even inside a word.
    start = next(
        (i for i, text in enumerate(texts) if text["text"].startswith("Mod: ")), 1
    )
    printed = mob_name("".join(text["text"] for text in texts[:start]))
    title = next((name for name in names if mob_name(name) == printed), None)
    if title is None:
        return None
    drops = [
        {item(goods_id) for goods_id in goods}
        for slot, goods in first
        if slot["role"] == "output"
    ]
    known = {item(output["goodsId"]) for output in record["outputs"]}
    if not drops and any(text["text"].endswith(" drops") for text in texts):
        # In GTNH 2.8 the drops scroll, so NEI does not know them.
        if f"Max health: {payload['health']}" not in {text["text"] for text in texts}:
            return None
    elif not all(goods & known for goods in drops) or known - set().union(*drops):
        return None
    end = next(i for i, text in enumerate(texts) if text["x"] < texts[0]["x"])
    soul = next(
        (
            [stack["goodsId"] for stack in slot["alternatives"]]
            for slot, _ in first
            if slot["role"] == "input"
        ),
        None,
    )
    facts = {
        "lines": [
            {"text": text["text"]}
            # The default ink follows the panel's own theme.
            | ({} if text.get("color") == 0x555555 else {"color": text["color"]})
            for text in texts[start:end]
        ],
        "order": drops,
        "title": title,
    }
    if soul:
        # Spawners, vials and eggs that hold this mob, in the slot's own cycle.
        facts["soulGoodsIds"] = soul
    return facts


def add_page_facts(records, handlers):
    """Copy text and slots that only the native page knows into its record."""
    for category in ("gt-ore-vein", "mob-info"):
        pages = [
            page
            for entry in handlers
            if special_category_for(entry) == category
            for page in entry.get("pages", [])
            if page.get("texts") and not page.get("error")
        ]
        missing = 0
        for record in records if pages else ():
            if record["category"] != category:
                continue
            # Two captures may write the same item data in another order, so items
            # that differ only in their data still identify a page.
            for item in (str, plain_item):
                found = [
                    facts for page in pages if (facts := page_facts(record, page, item))
                ]
                if found:
                    break
            if not found or any(facts != found[0] for facts in found):
                missing += 1
                continue
            facts = dict(found[0])
            if soul := facts.get("soulGoodsIds"):
                record["goodsIds"] = sorted({*record["goodsIds"], *soul})
            if title := facts.pop("title", None):
                record["title"] = title
            if order := facts.pop("order", None):
                # NEI keeps the order the mod registered the drops in, and shows
                # identical drops twice. The table stores those once.
                left = list(record["outputs"])
                arranged = []
                for goods in order:

                    def shows(drop, goods=goods, item=item):
                        return item(drop["goodsId"]) in goods

                    source = left if any(map(shows, left)) else arranged
                    drop = next(filter(shows, source))
                    if source is left:
                        left.remove(drop)
                    arranged.append(dict(drop))
                record["outputs"] = arranged + left
            record["payload"].update(facts)
        if missing:
            print(f"{category}: no single native page for {missing} records")


def record_goods(record):
    goods = set(record["goodsIds"])
    for side in ("inputs", "outputs"):
        goods.update(slot_goods(record.get(side) or []))
    for blocks in record["payload"].get("oreBlocks", {}).values():
        goods.update(blocks)
    return goods


def follow_native_order(records, handlers):
    """Sort special records, and the drops they list, the way NEI pages show them.

    The adapters read mod registries whose own order is not always NEI's. A page
    belongs to the record that shares the largest part of its goods.
    """
    pages = {}
    for entry in handlers:
        category = special_category_for(entry)
        if category and len(entry.get("pages", [])) == entry.get("allRecipes"):
            pages[category] = [page for page in entry["pages"] if not page.get("error")]
    places = {}
    for category, natives in pages.items():
        known = {
            index: record_goods(record)
            for index, record in enumerate(records)
            if record["category"] == category
        }
        owners = {}
        for index, goods in known.items():
            for goods_id in goods:
                owners.setdefault(goods_id, set()).add(index)
        for place, page in enumerate(natives):
            slots = [
                {stack["goodsId"] for stack in slot["alternatives"]}
                for slot in page["slots"]
                if slot["alternatives"]
            ]
            shown = set().union(*slots)
            shared = {}
            for goods_id in shown:
                for index in owners.get(goods_id, ()):
                    shared[index] = shared.get(index, 0) + 1
            # Prefer a record without a page: identical goods can appear on two.
            best = max(
                shared,
                key=lambda index: (
                    shared[index] / len(shown | known[index]),
                    index not in places,
                    -index,
                ),
                default=None,
            )
            if best is None or best in places:
                continue
            places[best] = place
            order = {}
            for slot, goods in enumerate(slots):
                for goods_id in goods:
                    order.setdefault(goods_id, slot)
            follow_slots(records[best], order)
            follow_page(records[best], page, shown)
        missing = sum(index not in places for index in known)
        if missing:
            print(f"{category}: {missing} of {len(known)} records have no native page")
    last = len(records)
    first = {}
    for index, record in enumerate(records):
        first.setdefault(record["category"], index)
    order = sorted(
        range(last),
        key=lambda i: (first[records[i]["category"]], places.get(i, last), i),
    )
    records[:] = [records[index] for index in order]


def follow_page(record, page, shown):
    """Copy what only the matching native page tells about a record."""
    payload = record["payload"]
    texts = [text["text"] for text in page.get("texts", [])]
    if record["category"] == "loot-bag" and len(texts) > 1:
        # "Also has loot from:" is followed by the group's own name.
        payload["lootGroup"] = texts[1]
    elif record["category"] == "gt-small-ore":
        # The ore and the stone dust it drops follow the planets it generates on.
        rows = {}
        for slot in page["slots"]:
            if slot["alternatives"]:
                rows.setdefault(slot["y"], []).append(
                    [stack["goodsId"] for stack in slot["alternatives"]]
                )
        # A name that wraps moves everything below it down.
        top = min(rows)
        payload["oreBlocks"] = rows[top][0]
        payload["dropSlots"] = rows.get(top + 34, [])
    elif record["category"] == "vending-trade":
        # NEI does not always list coins before items.
        inputs = [
            slot["alternatives"][0]["goodsId"]
            for slot in page["slots"]
            if slot["role"] == "input" and slot["alternatives"]
        ]
        listed = [
            goods
            for key in ("fromCurrency", "fromItems", "nonConsumedItems")
            for goods in slot_goods(payload.get(key) or [])
        ]
        if inputs != listed:
            payload["inputOrder"] = inputs
    elif record["category"] == "meteor-ritual":
        # NEI leaves out filler blocks that the meteor's radius never reaches.
        for owner in (payload, record):
            if owner.get("outputs"):
                owner["outputs"] = [
                    output
                    for output in owner["outputs"]
                    if output.get("role") != "filler" or output["goodsId"] in shown
                ]


def follow_slots(record, order):
    """List a record's drops or members in the order of the page's slots."""

    def place(goods):
        return min((order.get(i, len(order)) for i in slot_goods(goods)), default=0)

    payload = record["payload"]
    if record["category"] in ("loot-bag", "meteor-ritual"):
        for key in ("drops", "outputs"):
            if payload.get(key):
                payload[key] = sorted(payload[key], key=place)
        if record.get("outputs"):
            record["outputs"] = sorted(record["outputs"], key=place)
    elif record["category"] == "mutation-pool" and payload.get("memberSeeds"):
        payload["memberSeeds"] = sorted(payload["memberSeeds"], key=place)


def add_generic_pages(sidecar, handler, pages, category, size, own_slots=False):
    icon = f"service:{category}"
    sidecar["categories"].append(category)
    sidecar["serviceIconIds"].append(icon)
    sidecar["serviceIcons"].append(
        {
            "id": icon,
            "label": handler["name"],
            **({"goodsId": handler["iconGoodsId"]} if "iconGoodsId" in handler else {}),
            "searchable": False,
        }
    )
    sidecar["specialViewTypes"].append(
        {"id": category, "label": handler["name"], "serviceIconId": icon}
    )
    # A page leaves out the slots its recipe does not need.
    places = own_slots and sorted(
        {(slot["x"], slot["y"]) for page in pages for slot in page["slots"]}
    )
    seen = {}
    for index, page in enumerate(pages):
        if page.get("error"):
            raise ValueError(f"{handler['id']} page {index} failed: {page['error']}")
        slots = [
            {
                "role": source["role"],
                "x": source["x"],
                "y": source["y"],
                **(
                    {
                        key: source[key]
                        for key in ("tank", "width", "height", "capacity", "fromTop")
                        if key in source
                    }
                    if source.get("tank")
                    else {}
                ),
                "goodsIds": [stack["goodsId"] for stack in source["alternatives"]],
                "amounts": [stack["amount"] for stack in source["alternatives"]],
                **(
                    {"alternativeCount": source["alternativeCount"]}
                    if "alternativeCount" in source
                    else {}
                ),
            }
            for source in page["slots"]
            if source["alternatives"]
        ]
        texts = [
            {
                key: text[key]
                for key in ("text", "x", "y", "color", "shadow", "scale", "small")
                if key in text
            }
            for text in page.get("texts", [])
        ]
        # GTNH 2.8 names one height for all pages, and some are longer.
        bottom = max(
            (slot["y"] + slot.get("height", 16) + 1 for slot in slots), default=0
        )
        payload = {
            "handlerId": handler["id"],
            "artKey": f"{handler['class']}|{handler['name']}",
            "width": size[0],
            "height": page.get("height") or max(size[1], bottom),
            "slots": slots,
            "texts": texts,
            **{key: page[key] for key in ("lines", "icons", "gauges") if page.get(key)},
            **({"slotPositions": places} if own_slots else {}),
        }
        identity = repr(sorted(payload.items(), key=lambda item: item[0]))
        record_id = f"{category}:{hashlib.sha256(identity.encode()).hexdigest()[:20]}"
        if handler["lookup"] == "native":
            # What the handler's own getRecipeHandler / getUsageHandler returned.
            produced = set(page["recipesFor"])
            used = set(page["usagesFor"])
            # NEIAddons 1.18.8 BaseProduceRecipeHandler.loadCraftingRecipes
            # searches every product. The queried one can move into the first
            # result slot, defeating the position-based page signature.
            if handler["class"] == "net.bdew.neiaddons.forestry.bees.BeeProduceHandler":
                produced.update(
                    goods_id
                    for slot in slots
                    if slot["role"] in ("output", "auxiliary")
                    for goods_id in slot["goodsIds"]
                )
            # Gendustry encodes species and genes in NBT. Older captures matched
            # all variants sharing the same damage value to every page.
            if handler["class"].startswith("net.bdew.gendustry.nei."):
                exact = {g for slot in slots for g in slot["goodsIds"]}
                produced.intersection_update(exact)
                used.intersection_update(exact)
            produced = sorted(produced)
            used = sorted(used)
        else:
            # Budget fallback, labelled in the registry: results lead to
            # Recipes, every other positioned stack to Usages.
            produced = sorted(
                {
                    g
                    for slot in slots
                    if slot["role"] == "output"
                    for g in slot["goodsIds"]
                }
            )
            used = sorted(
                {
                    g
                    for slot in slots
                    if slot["role"] != "output"
                    for g in slot["goodsIds"]
                }
            )
        shown = {g for slot in slots for g in slot["goodsIds"]}
        if record_id in seen:
            previous = seen[record_id]
            for key, ids in (
                ("productionGoodsIds", produced),
                ("usageGoodsIds", used),
                ("goodsIds", [*produced, *used]),
            ):
                previous[key] = sorted(set(previous[key]).union(ids))
            continue
        sidecar["records"].append(
            {
                "id": record_id,
                "category": category,
                "title": handler["name"],
                "searchText": " ".join(
                    [
                        handler["name"],
                        *(text["text"] for text in texts),
                        *produced,
                        *used,
                    ]
                ),
                "serviceIconId": icon,
                "goodsIds": sorted({*produced, *used, *shown}),
                "productionGoodsIds": produced,
                "usageGoodsIds": used,
                "recipesLookupId": f"special:{record_id}:recipes",
                "usagesLookupId": f"special:{record_id}:usages",
                "pageIndex": index,
                "payload": payload,
            }
        )
        seen[record_id] = sidecar["records"][-1]
