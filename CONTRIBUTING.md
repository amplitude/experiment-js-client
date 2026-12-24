## Local Development

### Setup

Use Yarn Classic with Node 22.12+ on the 22.x line or Node 24 LTS for this
workspace. The published packages keep their existing runtime requirements.

Run `yarn install` once. This installs dependencies and configures git hooks
automatically (via husky).

### Lint and format hooks

This repo enforces lint, formatting, and commit message format locally via git
hooks:

- **On commit**: `lint-staged` runs `eslint --fix` and `prettier --write` on
  staged files. Most formatting issues are fixed silently.
- **On commit message**: `commitlint` enforces
  [conventional commit](https://www.conventionalcommits.org/en/v1.0.0/) format
  (for example, `feat:`, `fix:`, `chore:`). This matches what
  [semantic-release](#release) expects.
- **On push**: `yarn lint` runs across all packages. This is the same command CI
  runs, so if it passes locally it will pass in CI.

Run `yarn build && yarn typecheck` to type-check each package's source
`tsconfig.json` (the Typecheck CI workflow runs the same steps).

If you need to bypass hooks in an emergency, use `git commit --no-verify` or
`git push --no-verify`. CI will still enforce the check on the PR.

### Bundle size (experiment-tag)

CI enforces a gzipped size cap on `experiment-tag-min.js` via
[`size-limit`](https://github.com/andresz1/size-limit) (same pattern as
Amplitude-TypeScript). Limits live in `.size-limit.js`. After building
experiment-tag:

```bash
yarn build:experiment-tag
yarn check:bundle-size
```

If a size increase is intentional, bump the limit in `.size-limit.js` in the
same PR.

#### Archive tooling

Run `yarn test:tar` after changing Lerna, pacote, node-gyp or tar. The scoped
Yarn resolutions route these tools through `tools/tar-compat` because they use
Node streams and tar 8 uses web streams and promises. Remove each resolution
when that consumer supports tar 8 directly. Keep the adapter's prerelease
version distinct from the upstream tar version so Yarn Classic installs both.

#### Editor setup (recommended)

VS Code / Cursor users: when prompted, install the workspace-recommended
extensions (`esbenp.prettier-vscode` and `dbaeumer.vscode-eslint`).
Format-on-save and ESLint fix-on-save are preconfigured in
`.vscode/settings.json`.

---

### PR Commit Title Conventions

PR titles should follow
[conventional commit standards](https://www.conventionalcommits.org/en/v1.0.0/).
This helps automate the [release](#release) process.

#### Commit Types ([related to release conditions](#release))

- **Special Case**: Any commit with `BREAKING CHANGES` in the body: Creates
  major release
- `feat(<optional scope>)`: New features (minimum minor release)
- `fix(<optional scope>)`: Bug fixes (minimum patch release)
- `perf(<optional scope>)`: Performance improvement
- `docs(<optional scope>)`: Documentation updates
- `test(<optional scope>)`: Test updates
- `refactor(<optional scope>)`: Code change that neither fixes a bug nor adds a
  feature
- `style(<optional scope>)`: Code style changes (e.g. formatting, commas,
  semi-colons)
- `build(<optional scope>)`: Changes that affect the build system or external
  dependencies (e.g. Yarn, Npm)
- `ci(<optional scope>)`: Changes to our CI configuration files and scripts
- `chore(<optional scope>)`: Other changes that don't modify src or test files
- `revert(<optional scope>)`: Revert commit

### Release [Amplitude Internal]

Releases are managed by
[semantic-release](https://github.com/semantic-release/semantic-release). It is
a tool that will scan commits since the last release, determine the next
[semantic version number](https://semver.org/), publish, and create changelogs.

#### Release Conditions [Amplitude Internal]

- `BREAKING CHANGES` in the body will do a major release

  ```
  feat(cookies): Create new cookie format

  BREAKING CHANGES: Breaks old cookie format
  ```

- Else `feat` in title will do a `minor` release `feat(cookies): some changes`
- Else `fix` or `perf` in title will do a `patch` release `fix: null check bug`
- Else no release `docs: update website`
