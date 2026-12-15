"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const release = fs.readFileSync(path.join(root, ".github/workflows/clean-release.yml"), "utf8");
const cleanInstall = fs.readFileSync(path.join(root, ".github/workflows/clean-install-proof.yml"), "utf8");
const distributionSmoke = fs.readFileSync(path.join(root, "scripts/smoke_distribution.mjs"), "utf8");
const repairSmoke = fs.readFileSync(path.join(root, "scripts/smoke_repair_center.mjs"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("release candidate uses scoped permissions and falls back to an ordinary review PR", () => {
  assert.match(release, /prepare-channel-candidate:[\s\S]*?permissions:\s*contents: write\s*pull-requests: write/);
  assert.match(release, /github\.event_name == 'workflow_dispatch'[\s\S]*?github\.ref == 'refs\/heads\/main'/);
  assert.match(release, /gh pr create --repo "\$GITHUB_REPOSITORY" --base main/);
  assert.match(release, /GitHub Actions is not permitted to create or approve pull requests/);
  assert.match(release, /open a normal pull request here/);
  assert.match(release, /compare_url="https:\/\/github\.com\/\$\{GITHUB_REPOSITORY\}\/compare\/main\.\.\.\$\{branch\}\?expand=1"/);
});

test("packages are published only from main after immutable asset read-back verification", () => {
  assert.match(release, /publish-channels:[\s\S]*?github\.event_name == 'push'[\s\S]*?github\.ref == 'refs\/heads\/main'/);
  assert.match(release, /python3 scripts\/check_publication\.py/);
  assert.match(release, /gh release download "\$beta_tag"/);
  assert.match(release, /cmp "\$beta_package" "\$stage\/beta\/readback\//);
  assert.match(release, /git show "\$beta_tag:updates\/packages\//);
  assert.match(release, /cmp "\$stage\/beta\/tag-package\.json" "\$beta_package"/);
  assert.match(release, /test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
  const betaReadback = release.indexOf('cmp "$beta_package" "$stage/beta/readback/');
  const latestFeed = release.indexOf("(site / 'latest.json').write_text");
  const pagesArtifact = release.indexOf("actions/upload-pages-artifact@");
  assert.ok(betaReadback >= 0 && latestFeed > betaReadback && pagesArtifact > latestFeed,
    "public site metadata is generated only after the Beta package read-back matches");
});

test("Pages deploy follows verified channel publication on main with only deployment permissions", () => {
  const uploadAt = release.indexOf("actions/upload-pages-artifact@");
  const deployAt = release.indexOf("  deploy-pages:");
  assert.ok(uploadAt >= 0 && deployAt > uploadAt, "site artifact is built before the Pages deployment job");
  const deploy = release.slice(deployAt);
  assert.match(deploy, /if: github\.event_name == 'push'[\s\S]*?github\.ref == 'refs\/heads\/main'/);
  assert.match(deploy, /needs: publish-channels/);
  assert.match(deploy, /permissions:\s*pages: write\s*id-token: write/);
  assert.match(deploy, /actions\/deploy-pages@/);
  assert.doesNotMatch(deploy, /contents: write|gh release (create|upload)|git push/);
});

test("clean-install proof smoke-checks the local Repair Center without writing Workspace files", () => {
  assert.match(cleanInstall, /node scripts\/smoke_distribution\.mjs/);
  assert.match(distributionSmoke, /smoke_repair_center\.mjs/);
  assert.match(distributionSmoke, /Repair Center Chromium smoke failed/);
  assert.match(repairSmoke, /showDirectoryPicker/);
  assert.match(repairSmoke, /No files were changed or uploaded/);
  assert.doesNotMatch(repairSmoke, /writeFileSync|createWritable|requestPermission/);
  assert.match(html, /href="https:\/\/jhfmoon\.github\.io\/MoonDog-Service-OS-Baseline\/"[^>]*>Open the Service Lane Desk Repair Center/);
  assert.doesNotMatch(html, /jhfmoon\.github\.io\/MoonDog-Service-OS\//,
    "the standalone guide must use the Baseline release site, not the original repository");
});
