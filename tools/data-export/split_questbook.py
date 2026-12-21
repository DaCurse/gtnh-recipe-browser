"""Project BetterQuesting's compressed database into a disposable quest tree."""

import gzip
import json
import sys
from pathlib import Path
from uuid import UUID


def entries(database):
    if not isinstance(database, dict):
        raise ValueError("Expected a typed BetterQuesting list")
    for index in range(len(database)):
        yield database[f"{index}:10"]


def identity(record, prefix):
    parts = [record[f"{prefix}ID{part}:4"] for part in ("High", "Low")]
    return UUID(bytes=b"".join(part.to_bytes(8, "big", signed=True) for part in parts))


def write(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(data, output, ensure_ascii=False, allow_nan=False)


def split(source, root):
    # Python integers preserve both signed UUID halves and item NBT longs.
    with gzip.open(source, "rt", encoding="utf-8") as stream:
        book = json.load(stream)
    quests = list(entries(book["questDatabase:9"]))
    chapters = sorted(entries(book["questLines:9"]), key=lambda row: row["order:3"])
    if not quests or not chapters:
        raise ValueError("Empty BetterQuesting database")
    root.mkdir()
    (root / "Quests").mkdir()
    (root / "QuestLines").mkdir()
    write(root / "QuestSettings.json", book["questSettings:10"])
    for quest in quests:
        write(root / "Quests" / f"{identity(quest, 'quest')}.json", quest)
    order = []
    for chapter in chapters:
        key = str(identity(chapter, "questLine"))
        directory = root / "QuestLines" / key
        directory.mkdir()
        order.append(key)
        placements = chapter.pop("quests:9")
        write(directory / "QuestLine.json", chapter)
        for index, placement in enumerate(entries(placements)):
            write(directory / f"{index:06}.json", placement)
    (root / "QuestLinesOrder.txt").write_text("\n".join(order) + "\n", encoding="utf-8")
    print(f"Read {len(quests)} quests and {len(chapters)} chapters")


if __name__ == "__main__":
    split(Path(sys.argv[1]), Path(sys.argv[2]))
