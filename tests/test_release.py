"""Offline checks for the release gate. No credentials or signing service needed."""
import hashlib
import json
import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from scripts import release


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.archive = self.root / "reference.zip"
        self.unsigned = plistlib.dumps(release.workflow(), fmt=plistlib.FMT_BINARY)
        self.filename = release.SHORTCUT + ".shortcut"
        self.sample = b"AEA1-test-fixture"
        with ZipFile(self.archive, "w") as z:
            z.writestr(self.filename, self.sample)
            z.writestr("old.js.txt", b"stale")

    def test_reject_untrusted_or_changed_workflow(self):
        with self.assertRaisesRegex(ValueError, "Untrusted"):
            release.signed_workflow(self.unsigned, self.archive)
        with self.assertRaisesRegex(ValueError, "Workflow changed"):
            release.signed_workflow(self.unsigned + b"changed", self.archive)
        with patch.object(release, "workflow", return_value={}):
            with self.assertRaisesRegex(ValueError, "Workflow changed"):
                release.signed_workflow(self.unsigned, self.archive)

    def test_release_requires_matching_versions(self):
        source = (release.ROOT / "script.js").read_bytes()
        with self.assertRaisesRegex(ValueError, "Expected release tag"):
            release.versions(source, "v0.0.0-ios.0.0")
        with self.assertRaisesRegex(ValueError, "@version"):
            release.versions(source.replace(b"@version", b"@other"), None)

    def test_only_the_verified_shortcut_is_reused(self):
        build, dest = self.root / "build", self.root / "dist"
        build.mkdir()
        (build / (release.SHORTCUT + ".unsigned.shortcut")).write_bytes(self.unsigned)
        guide = (release.ROOT / "ios" / "安装说明.txt").read_bytes()
        (build / "安装说明.txt").write_bytes(guide)
        source = release.script_source()
        companion = {"name": release.NAME, "script": source}
        (build / (release.NAME + ".scriptable")).write_text(json.dumps(companion), encoding="utf-8")
        (build / (release.NAME + ".js.txt")).write_bytes(source.encode())
        with patch.object(release, "SIGNED_SHA256", hashlib.sha256(self.sample).hexdigest()):
            release.prepare(build, self.archive, dest, None)
        self.assertEqual((dest / release.DESKTOP).read_bytes(), (release.ROOT / "script.js").read_bytes())
        with ZipFile(dest / release.IOS) as result:
            self.assertEqual(set(result.namelist()), {
                self.filename, release.NAME + ".scriptable", release.NAME + ".js.txt", "安装说明.txt"
            })
            self.assertEqual(result.read(self.filename), self.sample)
            self.assertEqual(json.loads(result.read(release.NAME + ".scriptable")), companion)
            self.assertEqual(result.read("安装说明.txt"), guide)
