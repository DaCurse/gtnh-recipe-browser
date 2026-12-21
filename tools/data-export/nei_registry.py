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

GENERIC_PREFIX = "nei-"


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
    ids = assign_ids(handlers)
    crafting = ranks(handlers, "crafting")
    usage = ranks(handlers, "usage")
    recipe_types = {}
    for recipe_type, owner in RECIPE_TYPE_HANDLERS.items():
        recipe_types.setdefault(owner, []).append(recipe_type)
    rows = []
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
            "width": entry.get("width", 166),
            "height": entry.get("height", 65),
            "yShift": entry.get("yShift", 0),
            "maxRecipesPerPage": entry.get("maxRecipesPerPage", 1),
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
        if entry.get("iconImage"):
            row["iconImage"] = entry["iconImage"]
        if entry.get("gtRecipeMap"):
            row["gtRecipeMap"] = entry["gtRecipeMap"]
            row["gtCategory"] = entry["gtCategory"]
        if entry["class"] in recipe_types:
            row["recipeTypeIds"] = sorted(recipe_types[entry["class"]])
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
            add_generic_pages(sidecar, row, entry["pages"], category)
        rows.append(row)
    sidecar["neiHandlers"] = rows
    sidecar["neiConfig"] = registry.get("config", {})
    sidecar["gtRecipeCategories"] = registry.get("gtRecipeCategories", [])


def add_generic_pages(sidecar, handler, pages, category):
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
                    {"tank": True, "width": source["width"], "height": source["height"]}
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
                for key in ("text", "x", "y", "color", "shadow")
                if key in text
            }
            for text in page.get("texts", [])
        ]
        payload = {
            "handlerId": handler["id"],
            "artKey": f"{handler['class']}|{handler['name']}",
            "width": handler["width"],
            "height": page.get("height") or handler["height"],
            "slots": slots,
            "texts": texts,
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
