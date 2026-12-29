# ECSpresso maintainer workflow

This document is the repository-wide guide for humans and coding agents that
change ECSpresso itself. Application developers should use the consumer skill
under `skills/ecspresso/` instead.

## Start with the public contract

Translate the requested change into the public surfaces it may affect:

- runtime behavior in `src/`;
- inferred and exported types;
- system ordering, command playback, and change detection;
- package entry points and optional peer dependencies;
- documentation, examples, and the bundled consumer skill.

Inspect the implementation and its closest tests before editing. Search for the
public symbol, its internal representation, and all documentation examples.
Treat current source and tests as evidence; treat comments, generated output,
and prior behavior descriptions as claims to verify.

## Preserve runtime and type contracts together

Many ECSpresso APIs have coupled runtime and compile-time behavior. When
changing a query, builder, plugin, callback, or resource API:

1. Identify the runtime implementation and the types that expose it.
2. Check inference for both inline and reusable definitions.
3. Add or update runtime tests for observable behavior.
4. Add compile-time assertions for meaningful guarantees and rejected misuse.
5. Confirm public exports from `src/index.ts` and any package subpath export.

Do not make the type surface more permissive merely to make an implementation
compile. Use runtime validation at untyped boundaries and keep unavoidable
internal casts narrow and explained.

## Reason about system changes

For changes involving systems, map the affected boundary before coding:

- `with`, `optional`, and `changed` identify component values a query consumes;
- `without` and `parentHas` add membership or hierarchy dependencies;
- `mutates` declares writes to required components and publishes change marks;
- resources expose shared state but do not distinguish reads from writes;
- phase and priority determine when other systems can observe effects;
- events and command-buffer operations create additional producer/consumer
  paths;
- screens, groups, and required assets determine whether processing runs.

Declarations are an inspection index, not a complete dependency graph.
Query reads are readonly by default. Methods and retained aliases can still
mutate data, and
the callback's world reference can reach beyond declared queries and resources.
Inspect the processing code and its immediate producers and consumers.

Prefer extending the system that already owns a responsibility. Add a system
when the behavior has a distinct phase, lifecycle, gating rule, or independently
testable responsibility. Keep domain calculations in pure helpers when they do
not require ECS lifecycle access.

## Validate proportionally

Choose the smallest validation that exercises the affected contract:

- pure unit tests for calculations and data transformations;
- small-world simulation tests for queries, ordering, events, change marks, and
  command-buffer behavior;
- type tests for inference and rejected API misuse;
- focused plugin tests for integrations and lifecycle behavior;
- example or browser checks only when presentation, input feel, or a real
  adapter boundary changed.

Small-world tests should register the immediate producer and consumer, use
known time steps, and initialize the world when resources, plugins, assets, or
hooks require it. Fixed-update tests should configure the fixed timestep and
advance enough accumulated time to make the expected number of steps explicit.

Run `bun run check` before handoff. Run `bun run build` when changing exports,
build behavior, generated declarations, or packaging. Inspect a package tarball
when changing the npm file allowlist or published artifacts.

## CI and merge requirements

The CI workflow runs independent `test`, `typecheck`, and `build` jobs on pull
requests to `master`, pushes to `master`, and merge-group events. The `build`
job runs `bun run check:examples:consumer` to build the package and check the
examples against its emitted declarations with source aliases disabled.
It then runs the packaged ordering consumer on Node.js 26 using that same
build. To run the ordering check locally from a clean checkout, use
`bun run check:ordering:consumer` with Node.js 26 or later on your PATH.

All three checks must pass before human merges. The active repository ruleset
requires checks from GitHub Actions and an up-to-date branch, with no human
or admin bypass. The ruleset is configured in GitHub repository settings,
separately from workflow YAML.

The release workflow uses the write-enabled `ECSpresso automated releases`
deploy key through the `RELEASE_DEPLOY_KEY` Actions secret to push its version
commit and tag. It runs tests, typechecking, and the build before pushing.
GitHub's deploy-key bypass applies to all repository deploy keys, so review
this exception before adding another write-enabled key. To rotate the release
key, replace the deploy key and Actions secret together. Other release API
operations continue to use `GITHUB_TOKEN`.

## Chrome compatibility

`.browserslistrc` selects stable desktop Chrome milestones released in the
preceding 18 months. Run `bun run browserslist` after installing dependencies.
The last line is the oldest supported milestone. The cutoff advances with
the date. Release dates come from the locked `caniuse-lite` package.
Refresh the data monthly with `bunx update-browserslist-db@latest` for
`bun.lock` and `npm update --package-lock-only caniuse-lite` for
`package-lock.json`. Review and commit both lockfile changes together.

`bun run build` checks the syntax and recognized ECMAScript features of all
emitted JavaScript with ES-Check against that window. While Chrome versions
before 145 are supported, it also checks for both Map insertion methods by
name because minification can hide the receiver type. CI runs a plugin
that registers component and event handlers against the built core, using
Chrome for Testing at the oldest milestone and current Stable. Stable is
resolved independently of the lockfiles. To repeat the runtime check locally
after building, pass installed Chrome executables to
`bun run check:chrome:consumer /path/to/oldest/chrome /path/to/stable/chrome`.
Exercise additional affected browser APIs directly when changing a plugin.

## Keep documentation and distributions aligned

After editing either skill, run `bun run sync:skill` to refresh both mirrors.
Run `bun test scripts/skill-documentation.test.ts` for a focused distribution,
link and example check. Keep linked files inside the skill and reachable from
`SKILL.md`. Use simple, stable headings for section links.

The source directories are `skills/ecspresso/` for feature development and
`skills/ecspresso-audit/` for evaluating an application's integration.
Their distributable copies live under `plugins/ecspresso/skills/`. Keep each
skill's links within its own directory or use stable public URLs. The npm
package ships `dist` and `CHANGELOG.md` separately from the coding assistant
plugin.

The built-in plugin catalog must use exact subpaths from `package.json` exports.
When adding, moving, or removing a plugin, update the implementation, package
exports, TypeDoc entry points, source docs, examples where relevant, changelog,
and both consumer-skill copies.
