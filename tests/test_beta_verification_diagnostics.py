"""Current release proof is repeatable, exact-head scoped, and fails closed."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]

class ReleaseProofContractTests(unittest.TestCase):
    def test_clean_install_uses_exact_candidate_and_uploads_evidence(self):
        workflow=(ROOT/".github/workflows/clean-install-proof.yml").read_text(encoding="utf-8")
        self.assertIn("github.event.pull_request.head.sha",workflow)
        self.assertIn("git rev-parse \"${GITHUB_SHA}^2\"",workflow)
        self.assertIn("scope=full",workflow)
        self.assertIn("if: always()",workflow)
        self.assertIn("clean-install-proof",workflow)
        self.assertIn("verify_distribution_vendor.py",workflow)

    def test_repeatable_release_publishes_only_after_verified_candidate(self):
        workflow=(ROOT/".github/workflows/clean-release.yml").read_text(encoding="utf-8")
        self.assertIn("workflow_dispatch:",workflow)
        self.assertIn("build_source_update.py",workflow)
        self.assertIn("verify_distribution_release.py",workflow)
        self.assertIn("fetch-depth: 0",workflow)
        self.assertIn("deploy-pages:",workflow)
        self.assertIn("github.ref == 'refs/heads/main'",workflow)
        self.assertIn("refusing to replace it",workflow)
        self.assertIn("ordinary review and branch-protection process",workflow)
        self.assertNotIn("prepare-beta-package.yml",workflow)

if __name__=="__main__": unittest.main()
