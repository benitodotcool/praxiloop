# Contributing

Thanks for helping. Issues and pull requests are welcome, in English.

## Setup

Node 22 or later, and ffmpeg for the tests of the CLI.

```sh
npm install
npx playwright install chromium   # once
npm test               # rules and CLI, in Node
npm run test:browser   # the player, in Chromium
npm run demo           # a page to try it
npm run check          # everything, plus the package lint
```

## Ground rules

- **No runtime dependency.**
- **A standard player.** It behaves and names things as the HTML `video` does. Its controls are optional, and the page can restyle or replace them.
- **A default, never a wall.** praxi is a part others build with: what a page may want otherwise is an option.
- **Rules are pure.** What to load and what to drop is decided in `src/plan.ts`, and tested there.
- **A browser workaround says what it was seen on.** Test on a real iPhone before removing one: Chromium does not show those bugs.

Read [docs/architecture.md](./docs/architecture.md) first.

## Commits

Conventional commits: `type(scope): what changed`, imperative, lowercase, no period. Types: feat, fix, refactor, perf, style, docs, test, build, ci, chore, revert.

One logical change per commit, and no AI signature in the message. CI checks the new commits of every pull request with `scripts/check-commits.sh`, which also runs by hand: `scripts/check-commits.sh origin/main..HEAD`. `.claude/settings.json` keeps Claude Code from adding its signature.

## Branches

A branch is named like a commit: `type/short-summary`, lowercase with hyphens, with the same types and no mention of Claude (`feat/quality-settings`). CI checks the name on every pull request.

## Merging

Every change goes through a pull request, and is merged once CI is green. No review is required: what must not break has a test. Only the owner can merge into `main`, and nobody can force-push or delete it.

A merged branch is deleted at once, on GitHub and locally. Only the branches of work in progress stay.

## Releases

Maintainers only. Versions follow [Semantic Versioning](https://semver.org). A `feat` bumps the minor and anything else the patch. While in `0.x`, breaking changes bump the minor.

A change that users can notice adds a line to the `Unreleased` section of `CHANGELOG.md`, in the same pull request.

Every merge is published: the default branch and npm always hold the same version.

1. At the end of a pull request, run `npm run release` and push its commit. It picks the version from the commits, dates the changelog and makes the `chore(release): vX.Y.Z` commit. Without a `feat`, `fix`, `perf` or breaking change, it writes the notes itself. Add `-- major` to go to `1.0.0`. CI refuses a pull request that does not raise the version.
2. Merge it. The `Publish` workflow tests, tags the version, publishes to npm with provenance and creates the GitHub release. If it fails, re-run its failed jobs: it publishes the version already tagged.

When another pull request was merged first, drop the release commit, rebase, and run `npm run release` again. The same goes for a commit added after it.

A contributor from outside can leave the version out: a maintainer adds it before the merge.

npm accepts the workflow through the **Trusted Publisher** of the package's settings on npmjs.com: GitHub Actions, organization `brun-network`, repository `praxi`, workflow `publish.yml`, with `npm publish` allowed. No token is stored. Renaming the repository or the workflow file means updating it there first.
