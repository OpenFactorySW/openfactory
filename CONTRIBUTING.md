<p align="right"><strong>English</strong> · <a href="CONTRIBUTING.es.md">Español</a></p>

# Contributing

Thank you for your interest in OpenFactory.

1. Open an issue before making a large change, so we can agree on the approach.
2. Create a branch from `main` and send a pull request that covers a single topic.
3. Before sending it, run:

   ```bash
   pnpm install
   pnpm typecheck
   pnpm test
   pnpm e2e      # if you changed the admin app or the API it uses
   ```

4. Add tests for what you change. If an API response changes, also check the contract tests (`packages/contract-tests`) and record the difference in [docs/diferencias.md](docs/diferencias.md) (in Spanish).
5. New text in the admin app is written in Spanish in the code and translated in `apps/admin/src/locales`.

**Do not copy code from DreamFactory's commercial packages.** If you adapt third-party open source code, state where it comes from and add it to [NOTICE](NOTICE).

Do not include real keys, passwords or data in code, tests or screenshots. Report vulnerabilities as described in [SECURITY.md](SECURITY.md), never in a public issue.

By contributing, you agree that your contribution will be published under the [Apache 2.0](LICENSE) license.
