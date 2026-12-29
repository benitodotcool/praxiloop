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

Every change goes through a pull request, and is merged once CI is green. No review is required: what must not break has a test.

A merged branch is deleted at once, on GitHub and locally. Only the branches of work in progress stay.

## Releases

Maintainers only. Versions follow [Semantic Versioning](https://semver.org). While in `0.x`, breaking changes bump the minor.

1. Move the `Unreleased` notes of `CHANGELOG.md` under the new version.
2. `npm version patch|minor|major -m "chore(release): v%s"`.
3. `git push --follow-tags`. The `Publish` workflow tests, publishes to npm and creates the GitHub release.

### The first release

npm only trusts a workflow for a package that already exists, so the first version is published from a computer:

1. Steps 1 and 2 above, on an up to date `main` with green CI. Remove the "Not on npm yet" note of `README.md` too.
2. `npm login`, then `npm publish --access public`. npm asks for the second factor.
3. `git push --follow-tags`: the workflow sees the version on npm, skips the publish and creates the GitHub release.

Then, right before the second release, in the package's settings on npmjs.com, add a **Trusted Publisher**: GitHub Actions, organization `brun-network`, repository `praxi`, workflow `publish.yml`, and allow `npm publish` (only `npm stage publish` is by default). It expires if nothing is published within two days.
