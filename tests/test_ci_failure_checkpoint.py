"""Clean-install failures remain reviewable through a bounded proof artifact."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]

class CleanInstallFailureEvidenceTests(unittest.TestCase):
    def test_failed_or_partial_runs_upload_evidence_without_failing_artifact_step(self):
        workflow=(ROOT/".github/workflows/clean-install-proof.yml").read_text(encoding="utf-8")
        self.assertIn("- name: Upload proof artifact",workflow)
        block=workflow.split("- name: Upload proof artifact",1)[1].split("retention-days:",1)[0]
        self.assertIn("if: always()",block)
        self.assertIn("if-no-files-found: error",block)
        self.assertIn("verification-plan.json",block)
        self.assertIn("clean-install-proof",workflow)

    def test_scope_classifier_fails_closed_to_full_verification(self):
        workflow=(ROOT/".github/workflows/clean-install-proof.yml").read_text(encoding="utf-8")
        self.assertIn("No trusted base classifier; full verification required.",workflow)
        self.assertIn("echo 'scope=full'",workflow)
        self.assertIn("steps.scope.outputs.scope == 'full'",workflow)

if __name__=="__main__": unittest.main()
