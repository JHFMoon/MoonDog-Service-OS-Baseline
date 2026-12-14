# Engineering guidance

- Use synthetic examples only. Never commit Workspace contents, dealership operations, customer or employee information, credentials, or private identity data.
- Keep store identity and operational data local to each Workspace. New installs must start with an empty Workspace.
- Preserve update verification, app-only repair, recovery, rollback, and store-isolation safeguards.
- Make release feed changes through the existing Baseline candidate and publisher workflow. Do not import foreign Git history or historical packages.
- Before commits, verify the approved privacy-safe Git author and committer, inspect the exact staged diff, and run the repository's publication checks.
