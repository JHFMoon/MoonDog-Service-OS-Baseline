import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_channel_metadata as channel

HISTORY = ROOT / "updates" / "package-history.json"
VERSION = "0.10.17"
STABLE_PATH = ROOT / "updates" / "packages" / f"moondog-{VERSION}.json"
BETA_PATH = ROOT / "updates" / "packages" / "moondog-0.10.18-beta.12.json"


class StableReuseTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.record = channel.read_history(HISTORY)[VERSION]
        cls.minimum = cls.record["minimumCompatibleVersion"]
        cls.original = STABLE_PATH.read_bytes()

    def test_existing_stable_reuses_exact_history_and_tag_despite_new_runtime(self):
        with patch.object(channel, "tagged_stable_package", return_value=self.original) as tag, \
             patch.object(channel, "load_contract", side_effect=AssertionError("do not use today's catalog")):
            stable = channel.inspect_package(STABLE_PATH, "stable", self.minimum, retained=self.record)
        self.assertEqual({**stable, "channel": "stable"}, self.record)
        tag.assert_called_once_with(VERSION)

    def test_retained_stable_rejects_tag_and_history_mismatch(self):
        with patch.object(channel, "tagged_stable_package", return_value=b"changed"):
            with self.assertRaisesRegex(ValueError, "must match both"):
                channel.inspect_package(STABLE_PATH, "stable", self.minimum, retained=self.record)
        with patch.object(channel, "tagged_stable_package", return_value=self.original):
            with self.assertRaisesRegex(ValueError, "must match both"):
                channel.inspect_package(STABLE_PATH, "stable", self.minimum,
                                        retained={**self.record, "sha256": "0" * 64})

    def test_new_stable_and_beta_still_require_exact_current_catalog(self):
        for channel_name, artifact in (("stable", STABLE_PATH), ("beta", BETA_PATH)):
            with self.subTest(channel=channel_name), \
                 patch.object(channel, "load_contract", return_value=("0.10.17", ["index.html", "assets/app.js"])):
                with self.assertRaisesRegex(ValueError, "exactly the reviewed runtime files"):
                    channel.inspect_package(artifact, channel_name, self.minimum)


if __name__ == "__main__":
    unittest.main()
