"""Build the standalone ShuntAI source distribution from its explicit file list."""

import json
import re
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZipInfo


REQUIRED_FILES = {"build.py", "distribution.json", "LICENSE", "README.md", "llms.txt"}


def input_file(root, name):
    parts = name.split("/")
    regular_name = all(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._-]*", part) for part in parts)
    if not regular_name and name not in {".gitattributes", ".gitignore"}:
        raise ValueError(f"Expected a relative source file: {name!r}")
    path = root.joinpath(*parts)
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError(f"Expected a regular file inside the distribution: {name!r}")
    return path


def manifest_paths(root):
    manifest = json.loads(input_file(root, "distribution.json").read_text(encoding="utf-8"))
    if manifest["schemaVersion"] != 1:
        raise ValueError("Unsupported distribution manifest version")
    for component in manifest["components"].values():
        directory = component["root"]
        for entry in component["files"]:
            yield entry if directory == "." else f"{directory}/{entry}"


def release_inputs(root):
    files = {}
    seen = set()
    for name in manifest_paths(root):
        if name.casefold() in seen:
            raise ValueError(f"Duplicate distribution path: {name!r}")
        files[name] = input_file(root, name)
        seen.add(name.casefold())
    missing = REQUIRED_FILES.difference(files)
    if missing:
        raise ValueError(f"Missing required release files: {sorted(missing)}")
    return files


def build(root):
    root = root.resolve(strict=True)
    files = release_inputs(root)
    output = root / "dist"
    if output.resolve() != output:
        raise ValueError("Expected a local dist directory")
    output.mkdir(exist_ok=True)
    archive = output / "shuntai-source.zip"
    with tempfile.TemporaryDirectory(dir=output) as staging:
        candidate = Path(staging) / archive.name
        with ZipFile(candidate, "w") as bundle:
            for name in sorted(files):
                # Stable timestamp and permissions across operating systems.
                info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                bundle.writestr(info, files[name].read_bytes())
        candidate.replace(archive)
    return archive


if __name__ == "__main__":
    print(build(Path(__file__).parent))
