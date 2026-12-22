"""Copy the research pictures that captured NEI pages draw into the machine-ui assets."""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

SIZE = 32
ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", type=Path, required=True)
    parser.add_argument("--mods", type=Path, required=True)
    args = parser.parse_args()
    registry = json.loads(args.capture.read_text(encoding="utf-8"))["neiRegistry"]
    wanted = sorted(
        {
            icon["texture"]
            for handler in registry["handlers"]
            for page in handler["pages"]
            for icon in page.get("icons", [])
            if icon.get("texture")
        }
    )
    sources = {}
    for jar in sorted(args.mods.glob("*.jar")):
        with ZipFile(jar) as archive:
            names = set(archive.namelist())
            for texture in wanted:
                domain, path = texture.split(":", 1)
                if f"assets/{domain}/{path}" in names:
                    sources[texture] = archive.read(f"assets/{domain}/{path}")
    missing = [texture for texture in wanted if texture not in sources]
    if missing:
        raise SystemExit(f"No mod has {', '.join(missing)}")
    sheet = Image.new("RGBA", (SIZE * len(wanted), SIZE))
    for index, texture in enumerate(wanted):
        with Image.open(BytesIO(sources[texture])) as image:
            scale = (
                Image.Resampling.NEAREST
                if image.width <= SIZE
                else Image.Resampling.LANCZOS
            )
            sheet.paste(
                image.convert("RGBA").resize((SIZE, SIZE), scale), (SIZE * index, 0)
            )
    output = BytesIO()
    sheet.save(output, "PNG", optimize=True)
    # The name follows the bytes, so an installed app never mixes two sheets.
    name = f"research-icons-{hashlib.sha256(output.getvalue()).hexdigest()[:20]}.png"
    assets = ROOT / "public/assets/machine-ui"
    for old in assets.glob("research-icons-*.png"):
        old.unlink()
    (assets / name).write_bytes(output.getvalue())
    (ROOT / "src/lib/special/researchIcons.json").write_text(
        json.dumps({"sheet": name, "icons": wanted}, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )


if __name__ == "__main__":
    main()
