import json
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build import build


class DistributionTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.public = Path(temporary.name) / "public"
        ignore = shutil.ignore_patterns("dist", "__pycache__", ".git", ".venv", "node_modules")
        shutil.copytree(ROOT, self.public, ignore=ignore, symlinks=True)
        self.manifest_path = self.public / "distribution.json"
        self.manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        self.components = self.manifest["components"]

    def test_release_layout(self):
        self.assertEqual(self.manifest["githubOwner"], "popantonio")
        self.assertEqual(self.manifest["license"], "MIT")
        self.assertIn("Permission is hereby granted", (self.public / "LICENSE").read_text())
        self.assertEqual(self.components["typescript-sdk"]["name"], "@shuntai/sdk")
        self.assertEqual(self.components["python-sdk"]["name"], "shuntai")
        self.assertTrue({"local-cli", "docker", "examples", "http-contract"} <= self.components.keys())
        self.assertTrue({"README.md", "llms.txt"} <= set(self.components["documentation"]["files"]))

    def test_documentation_links_target_packaged_files(self):
        with ZipFile(build(self.public)) as bundle:
            files = set(bundle.namelist())
            for entrypoint in ("README.md", "llms.txt"):
                document = bundle.read(entrypoint).decode("utf-8")
                links = re.findall(r"\[[^\]\n]+\]\(([^)\s]+)\)", document)
                self.assertTrue(links, entrypoint)
                for link in links:
                    target = urlsplit(link)
                    if not target.scheme and not target.netloc:
                        path = posixpath.normpath(unquote(target.path) or entrypoint)
                        self.assertIn(path, files, f"{entrypoint} links to {link}")

    def test_archive_rebuilds_from_its_own_inputs(self):
        for name in (".env", "packages/typescript/debug.txt", "billing/infra.json", "wrangler.jsonc", "../private.txt"):
            path = self.public / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("unlisted fixture", encoding="utf-8")
        expected = {(Path(c["root"]) / f).as_posix() for c in self.components.values() for f in c["files"]}
        archive = build(self.public)
        extracted = self.public.parent / "extracted"
        with ZipFile(archive) as bundle:
            self.assertCountEqual(bundle.namelist(), expected)
            bundle.extractall(extracted)
        subprocess.run([sys.executable, "-I", "build.py"], cwd=extracted, check=True, capture_output=True)
        self.assertEqual(archive.read_bytes(), (extracted / "dist" / archive.name).read_bytes())
        demo = subprocess.check_output([sys.executable, "-I", "examples/read_decision.py"], cwd=extracted, text=True)
        self.assertIn("HTTP 429 shunt_budget_exceeded", demo)

    def test_invalid_input_preserves_last_good_archive(self):
        archive = build(self.public)
        original = archive.read_bytes()
        for entry in ("../private.txt", "/outside.txt", "C:/outside.txt", "dir\\file", "*.py",
                      "absent.txt", "contracts", "README.md", "readme.md"):
            with self.subTest(entry=entry):
                self.components["test-input"] = {"root": ".", "files": [entry]}
                self.manifest_path.write_text(json.dumps(self.manifest), encoding="utf-8")
                with self.assertRaises((ValueError, FileNotFoundError)):
                    build(self.public)
                self.assertEqual(original, archive.read_bytes())

    def test_release_requires_its_license(self):
        del self.components["license"]
        self.manifest_path.write_text(json.dumps(self.manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "LICENSE"):
            build(self.public)

    def test_public_fixtures_match_the_http_contract(self):
        contracts = self.public / self.components["http-contract"]["root"]
        http = json.loads((contracts / "http-v1.json").read_text(encoding="utf-8"))
        fixtures = json.loads((contracts / "fixtures-v1.json").read_text(encoding="utf-8"))
        auth = http["authentication"]
        self.assertEqual(fixtures["version"], http["version"])
        self.assertEqual(fixtures["headers"][auth["header"]], "${" + auth["environment"] + "}")
        self.assertTrue(set(auth["scopeHeaders"]) <= fixtures["headers"].keys())
        statuses = http["responses"]["localErrors"]["statusByCode"]
        for case in fixtures["cases"].values():
            self.assertIn(case["request"], fixtures["requests"])
            response = case["response"]
            code = response.get("body", {}).get("error", {}).get("code", "")
            if code.startswith("shunt_"):
                self.assertEqual(statuses[code], response["status"])

    def test_external_symlink_is_rejected(self):
        outside = self.public.parent / "outside.txt"
        outside.write_text("private fixture", encoding="utf-8")
        link = self.public / "examples" / "read_decision.py"
        link.unlink()
        try:
            link.symlink_to(outside)
        except OSError as error:
            self.skipTest(f"Creating symlinks requires OS permission: {error}")
        with self.assertRaises(ValueError):
            build(self.public)


if __name__ == "__main__":
    unittest.main()
