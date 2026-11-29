import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

from tools import common


SVG = "{http://www.w3.org/2000/svg}"
DRAWING = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
  <style>rect { fill: blue }</style>
  <defs><linearGradient id="bread"><stop offset="0" stop-color="#b87932"/></linearGradient></defs>
  <g data-component-id="1"><!-- mouth -->
    <rect width="20" height="20" fill="url(#bread)" style="opacity:.5" onload="unused"/>
    <image href="https://example.invalid/reference.png"/>
  </g>
</svg>"""


class AssetSafetyTests(unittest.TestCase):
    def test_passive_art_and_labels_survive(self):
        drawing = common.sanitize_svg(DRAWING)
        tree = ET.fromstring(drawing)
        rect = tree.find(f".//{SVG}rect")
        self.assertEqual(rect.get("fill"), "url(#gradient-0)")
        self.assertEqual(rect.get("width"), "20")
        self.assertNotIn("style", rect.attrib)
        self.assertNotIn("onload", rect.attrib)
        self.assertIsNone(tree.find(f".//{SVG}style"))
        self.assertIsNone(tree.find(f".//{SVG}image"))
        self.assertIn("<!--mouth-->", drawing)

    def test_asset_paths_and_atomic_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            with patch.object(common, "ASSETS", root / "assets"):
                for file in ("notes.txt", "assets/.hidden/fixture.svg", "assets/CON.svg", "assets/a:fixture.svg"):
                    with self.subTest(file=file), self.assertRaises(ValueError):
                        common.safe_path(file)
                rel = "assets/demo/fixture.svg"
                with self.assertRaises(ValueError):
                    common.write_svg("assets/demo/fixture.js", DRAWING)
                common.write_svg(rel, DRAWING)
                output = root / rel
                self.assertEqual(output.read_text(encoding="utf-8"), common.sanitize_svg(DRAWING))
                with self.assertRaises(ValueError):
                    common.write_svg(rel, "<html/>")
                self.assertEqual(sorted(p.name for p in output.parent.iterdir()), [output.name])

    def test_linked_assets_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / "shared").mkdir()
            (root / "assets").mkdir()
            link = root / "assets" / "linked"
            if os.name == "nt":
                # Windows junctions exercise the reparse-point guard without symlink privileges.
                subprocess.run(["powershell", "-NoProfile", "-Command",
                                "New-Item -ItemType Junction -Path $env:TEST_ASSET_LINK -Target $env:TEST_ASSET_TARGET | Out-Null"],
                               env={**os.environ, "TEST_ASSET_LINK": str(link), "TEST_ASSET_TARGET": str(root / "shared")},
                               check=True, capture_output=True)
            else:
                link.symlink_to(root / "shared", target_is_directory=True)
            with patch.object(common, "ASSETS", root / "assets"), self.assertRaises(ValueError):
                common.safe_path("assets/linked/fixture.svg")
