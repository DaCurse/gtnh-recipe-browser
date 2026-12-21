"""Prepare a disposable NEI parity capture client from a validated direct export.

Copies only the client runtime (mods, configs, assets) and the patched exporter
sources into a new workspace below .export-work, adds BrowserNeiParityExporter
and rebuilds the exporter jar. Saves, credentials and player files are never
copied. The ShadowTheAge submodules are not touched.
"""

import argparse
import json
import os
import shutil
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--prepared-export", type=Path, required=True)
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--java-home", type=Path, default=None)
parser.add_argument("--shadow-ui", type=Path, default=None)
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
source = args.prepared_export.resolve()
target = args.output.resolve()
workspace = root / ".export-work"
if (
    not source.is_relative_to(workspace)
    or not target.is_relative_to(workspace)
    or target == workspace
):
    raise ValueError(
        "Both workspaces must be below this repository .export-work directory"
    )
if target.exists():
    raise ValueError("Capture workspace must be new")
session = json.loads((source / "export-session.json").read_text(encoding="utf-8"))
target.mkdir(parents=True)
(target / "export-session.json").write_text(
    json.dumps(session, indent=2), encoding="utf-8"
)
build = target / "nesql-exporter"
shutil.copytree(
    source / "nesql-exporter",
    build,
    ignore=shutil.ignore_patterns("build", ".gradle", ".git", "run"),
)
package = build / "src/main/java/com/github/dcysteine/nesql/exporter/main"
for name in [
    "BrowserNeiParityExporter.java",
    "BrowserNeiRegistryCapture.java",
    "BrowserOreDiagramExporter.java",
]:
    shutil.copy2(root / "tools/machine-ui-export" / name, package / name)
main = package / "Main.java"
text = main.read_text(encoding="utf-8")
anchor = "ExportAutomationController.install();"
if text.count(anchor) != 1:
    raise ValueError("Exporter controller entry point changed")
main.write_text(
    text.replace(anchor, anchor + "\n        BrowserNeiParityExporter.install();"),
    encoding="utf-8",
    newline="\n",
)
instance = target / "client-instance"
instance.mkdir()
for name in ["mmc-pack.json", "instance.cfg", "patches", "libraries"]:
    src = source / "client-instance" / name
    if src.is_dir():
        shutil.copytree(src, instance / name)
    else:
        shutil.copy2(src, instance / name)
game = instance / ".minecraft"
game.mkdir()
for name in [
    "mods",
    "config",
    "scripts",
    "resourcepacks",
    "assets",
    "fonts",
    "angelica",
    "coretweaks",
    "falsepattern",
    "options.txt",
    "optionsnf.txt",
]:
    src = source / "client-instance/.minecraft" / name
    if src.is_dir():
        shutil.copytree(src, game / name)
    elif src.exists():
        shutil.copy2(src, game / name)
# Fixed GUI scale so screenshots are comparable between runs.
options = game / "options.txt"
lines = options.read_text(encoding="utf-8").splitlines() if options.exists() else []
lines = [
    line
    for line in lines
    if not line.startswith(("guiScale:", "pauseOnLostFocus:", "resourcePacks:"))
]
lines += ["guiScale:2", "pauseOnLostFocus:false"]
if args.shadow_ui:
    # Pinned in assets/source/machine-ui/shadow-ui-provenance.json; the browser's UI art.
    shutil.copy2(args.shadow_ui, game / "resourcepacks" / args.shadow_ui.name)
    lines.append(f'resourcePacks:["{args.shadow_ui.name}"]')
options.write_text("\n".join(lines) + "\n", encoding="utf-8")
env = dict(os.environ)
if args.java_home:
    env["JAVA_HOME"] = str(args.java_home)
    env["PATH"] = str(args.java_home / "bin") + os.pathsep + env["PATH"]
gradle = [str(build / "gradlew.bat")] if os.name == "nt" else ["sh", "gradlew"]
subprocess.run(
    gradle + ["--no-daemon", "--offline", "build", "-x", "test"],
    cwd=build,
    check=True,
    env=env,
)
for name in [session["exporter"]["mainJar"], session["exporter"]["dependenciesJar"]]:
    shutil.copy2(build / "build/libs" / name, game / "mods" / name)
print("Prepared NEI parity capture client:", instance)
