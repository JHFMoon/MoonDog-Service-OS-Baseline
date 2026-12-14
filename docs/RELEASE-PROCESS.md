# Baseline Stable and Beta release process

The `Repeatable sanitized release` workflow builds a channel candidate from reviewed source. It writes candidate metadata and app-only update packages on a new branch; it does not commit those changes directly to `main`. If the Actions token cannot open a pull request, the run summary provides a compare link for a normal pull request.

Review the generated Stable/Beta versions, package inventory, compatibility floor, and checksums in that candidate. A merge to `main` triggers the publisher to verify or create immutable release assets and deploy the Repair Center. The publisher refuses to replace existing release tags or assets.

Stable and Beta use separate release identities. A Beta candidate does not promote Stable. Stable version changes require an explicit release decision and review of the clean-install package. The manifest and package history are the source for what clients can fetch; a local build or candidate branch is not a published update.

New installs contain an empty Workspace. Updates and repairs change only application files; rollback restores the prior application without replacing Workspace data.
