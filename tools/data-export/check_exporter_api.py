"""Prove that the compiled exporter links against the exact mods of a release.

The exporter is compiled against published development jars, which can differ
from the jars inside the client. A missing method would otherwise surface as a
NoSuchMethodError deep into a game run. This reads the constant pools of the
exporter classes and looks up every referenced mod member in the real jars.
"""

import json
import struct
import sys
import zipfile
from pathlib import Path


class ClassFile:
    """Names only: superclass, interfaces, members and outgoing references."""

    def __init__(self, data):
        self.pool = [None]
        offset = 8
        (count,) = struct.unpack_from(">H", data, offset)
        offset += 2
        while len(self.pool) < count:
            tag = data[offset]
            offset += 1
            if tag == 1:
                (size,) = struct.unpack_from(">H", data, offset)
                self.pool.append(data[offset + 2 : offset + 2 + size])
                offset += 2 + size
            elif tag in (5, 6):
                self.pool += [None, None]
                offset += 8
            elif tag in (7, 8, 16, 19, 20):
                self.pool.append((tag, *struct.unpack_from(">H", data, offset)))
                offset += 2
            elif tag == 15:
                self.pool.append(None)
                offset += 3
            else:
                self.pool.append((tag, *struct.unpack_from(">HH", data, offset)))
                offset += 4
        _, _, parent, interfaces = struct.unpack_from(">HHHH", data, offset)
        offset += 8
        self.parents = [self.class_name(parent)] if parent else []
        for _ in range(interfaces):
            (index,) = struct.unpack_from(">H", data, offset)
            self.parents.append(self.class_name(index))
            offset += 2
        self.members = set()
        for _ in range(2):
            (members,) = struct.unpack_from(">H", data, offset)
            offset += 2
            for _ in range(members):
                _, name, kind, attributes = struct.unpack_from(">HHHH", data, offset)
                offset += 8
                self.members.add((self.text(name), self.text(kind)))
                for _ in range(attributes):
                    (size,) = struct.unpack_from(">I", data, offset + 2)
                    offset += 6 + size

    def text(self, index):
        return self.pool[index].decode("utf-8", "replace")

    def class_name(self, index):
        return self.text(self.pool[index][1])

    def references(self):
        for entry in self.pool:
            if isinstance(entry, tuple) and entry[0] in (9, 10, 11):
                _, owner, signature = entry
                _, name, kind = self.pool[signature]
                yield self.class_name(owner), self.text(name), self.text(kind)


class Mods:
    def __init__(self, directory):
        self.owners = {}
        self.classes = {}
        for path in sorted(Path(directory).glob("*.jar")):
            jar = zipfile.ZipFile(path)
            for name in jar.namelist():
                if name.endswith(".class"):
                    self.owners.setdefault(name[:-6], jar)
        self.packages = {name.rpartition("/")[0] for name in self.owners}

    def get(self, name):
        if name not in self.classes:
            jar = self.owners.get(name)
            self.classes[name] = ClassFile(jar.read(name + ".class")) if jar else None
        return self.classes[name]

    def has(self, owner, member):
        """True or False, or None when an ancestor lives outside the mod jars."""
        found = self.get(owner)
        if found is None:
            return None
        if member in found.members:
            return True
        results = [self.has(parent, member) for parent in found.parents]
        if True in results:
            return True
        outside = any(
            result is None and parent != "java/lang/Object"
            for parent, result in zip(found.parents, results, strict=True)
        )
        return None if outside else False


# Provided by the game itself; some mods bundle a few extra classes in these packages.
GAME = ("net/minecraft/", "net/minecraftforge/", "cpw/mods/fml/", "org/lwjgl/")
# Members every class inherits from java.lang.Object.
OBJECT = {
    "getClass",
    "hashCode",
    "equals",
    "toString",
    "notify",
    "notifyAll",
    "wait",
    "clone",
}


def check(exporter, directory):
    mods = Mods(directory)
    missing = set()
    checked = 0
    with zipfile.ZipFile(exporter) as jar:
        for entry in jar.namelist():
            if not entry.endswith(".class"):
                continue
            for owner, name, kind in ClassFile(jar.read(entry)).references():
                if owner.startswith("[") or name in OBJECT:
                    continue
                if owner not in mods.owners:
                    if owner.rpartition("/")[
                        0
                    ] in mods.packages and not owner.startswith(
                        ("com/github/dcysteine/", *GAME)
                    ):
                        missing.add(f"{owner} (class), used by {entry[:-6]}")
                    continue
                checked += 1
                if mods.has(owner, (name, kind)) is False:
                    missing.add(f"{owner}.{name}{kind}, used by {entry[:-6]}")
    return {"checked": checked, "missing": sorted(missing)}


if __name__ == "__main__":
    json.dump(check(sys.argv[1], sys.argv[2]), sys.stdout)
