"""Current clean-install packaging must use exact source and verified vendor inputs."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]

class CleanInstallPackagingContractTests(unittest.TestCase):
    def test_clean_install_builds_exact_checkout_with_pinned_vendor_and_synthetic_workspace(self):
        workflow=(ROOT/".github/workflows/clean-install-proof.yml").read_text(encoding="utf-8")
        self.assertIn("scripts/prepare_distribution_vendor.sh", workflow)
        self.assertIn("scripts/verify_distribution_vendor.py", workflow)
        self.assertIn("scripts/build_distribution.py", workflow)
        self.assertIn("cmp dist/Service-Operations-Dashboard.zip dist/reproducibility-check.zip",workflow)
        self.assertIn("scripts/smoke_distribution.mjs",workflow)
        self.assertIn("scripts/smoke_overdrive.mjs",workflow)
        self.assertIn("scripts/smoke_beta_package.mjs",workflow)
        self.assertNotIn("prepare-beta-package.yml",workflow)
        self.assertNotIn("scripts.build_beta_package",workflow)

if __name__=="__main__": unittest.main()
