"""Extract recipe backgrounds that the captured NEI handler atlas cannot hold."""

import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

PINNED_VERSIONS = {"Botania": {"1.13.37-GTNH", "1.13.42-GTNH", "1.13.44-GTNH"}}

# Source UV rectangles from the native drawBackground methods. Every other
# background is in the captured handler atlas; the mana bar's fill changes with
# the recipe, so the browser draws it over its own copy.
CROPS = {
    "Botania": {
        "botania-mana-bar": ("botania/textures/gui/manaHud.png", (0, 0, 102, 5)),
    },
}

parser = argparse.ArgumentParser()
parser.add_argument(
    "--mods", type=Path, required=True, help="Pinned client mod directory"
)
args = parser.parse_args()
destination = Path("public/assets/machine-ui")
for mod, resources in CROPS.items():
    (jar,) = args.mods.glob(f"{mod}-*.jar")
    if jar.stem.removeprefix(f"{mod}-") not in PINNED_VERSIONS[mod]:
        raise ValueError(f"Unsupported origin for native NEI backgrounds: {jar.name}")
    with ZipFile(jar) as archive:
        for name, (resource, rectangle) in resources.items():
            with Image.open(BytesIO(archive.read(f"assets/{resource}"))) as image:
                x, y, width, height = rectangle
                if x + width > image.width or y + height > image.height:
                    raise ValueError(
                        f"{jar.name}: {resource} is smaller than the source UV area"
                    )
                crop = image.crop((x, y, x + width, y + height)).convert("RGBA")
                crop.save(destination / f"{name}-nei.png", optimize=True)
            print(f"{jar.name}: {resource} -> {name}-nei.png")
