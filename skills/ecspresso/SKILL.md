---
name: ecspresso
description: Build or change TypeScript applications that consume the ECSpresso ECS library. Use for application systems, queries, resources, events, screens, and built-in plugins; do not use for maintaining the ECSpresso library repository itself.
---

# ECSpresso — ECS Library Skill

ECSpresso is a type-safe Entity-Component-System library for TypeScript. This
skill covers application development against its published API. When changing
ECSpresso itself, use the repository's `ecspresso-maintainer` skill instead.

## Check the application first

Identify the installed version before using an unfamiliar feature. For a
mismatch or upgrade, check the application's
lockfile, installed declarations and installed `CHANGELOG.md`. The npm package
omits repository docs. A newer skill alone is no reason to upgrade a game.

ECSpresso 0.29.0 requires `Map.prototype.getOrInsert` and
`Map.prototype.getOrInsertComputed`. Version 0.29.1 removes that requirement
and supports stable desktop Chrome releases from the preceding 18 months.
Check embedded webview versions separately. Both releases require Node.js 26+
when running in Node, including for headless simulations and tests.

For a read-only check, run the [installation inspector](scripts/inspect-installation.ts)
from the consuming package root with Bun. Substitute this skill's directory
for `$SKILL_DIR`. No project dependencies or network access are required by the tool.

```sh
bun "$SKILL_DIR"/scripts/inspect-installation.ts
bun "$SKILL_DIR"/scripts/inspect-installation.ts --plugin renderer3D
bun "$SKILL_DIR"/scripts/inspect-installation.ts --symbol mutateComponent
```

The inspector reads local Bun text or npm lock data when available. Check
workspace locks separately. Symbol hits locate declarations. Confirm public
availability through the relevant entry point and the application's typecheck.

## Choosing an architecture

[Choose the parts that save work](recipes.md#incremental-adoption) before
creating a world. A plain loop, standalone query, single ordered resource,
independent entities or a mix can each be appropriate. Preserve domain
identity, update order and custom rendering when those already work.

## Working on an existing feature

Start with the requested player-observable outcome and the game state needed to
assess it. For presentation or interaction changes, reach that state through
normal controls when practical and inspect the baseline before editing.

1. Establish completion criteria: deterministic state assertions, plus rendered
   evidence and actual play when the outcome requires them. A compact brief can
   stay in working context or an existing task/PR: outcome, scenario/setup,
   material behavior decision, owner/interactions, mechanical evidence, and
   presentation/play evidence. No new document is required.
2. Locate the owning system or handler and its immediate producers, consumers,
   activation gates, inherited defaults, and presentation path. Use
   [project-inspection.md](project-inspection.md) when that boundary is unclear.
   Record consequential assumptions; ask about material behavior choices rather
   than routine implementation details.
3. Extend the owner. Add a system only for a distinct phase, lifecycle, gate, or
   testable responsibility. Update relevant declarations, ordering, resources,
   and handlers alongside the implementation. Do not widen `mutates` merely to
   silence a type error; first determine where the write belongs.
4. Finish the requested outcome before discretionary polish. A polish or feel
   request is itself a valid outcome; it does not require inventing a mechanic.
5. Validate the affected interactions using [testing.md](testing.md). Report
   evidence as passed, failed, or unmeasured. Required presentation that was not
   observed leaves its acceptance criterion unmet: hand off partial verification
   rather than claiming completion from passing simulation checks.

One agent working on one mechanic is the normal case. Expand inspection only
when observed dependencies warrant it; exhaustive architecture maps, delegation,
and persistent planning artifacts are not prerequisites.

### Suggest upstream improvements

When a game needs substantial low-level code that other games could reuse,
check whether the installed ECSpresso version already provides a supported
solution. If there is a gap, suggest filing an issue in the
[ECSpresso repository](https://github.com/DeeGeeGames/ecspresso/issues). Describe
the concrete workaround and explain whether the capability fits an extension
to an existing plugin, a new plugin, or a core library feature. Keep the game
task moving and file the issue only when the user asks.

### Task routing

Read only the references or recipe sections relevant to the task.

| Task | Inspect first |
|---|---|
| Create a world or organize types | [World setup and initialization](world-setup.md) |
| Register a system or query | [Systems](systems.md) and [explicit ordering](api-reference.md#explicit-system-processing-order) |
| Work with entities, resources, events, hierarchies or assets | [API reference](api-reference.md) |
| Author or uninstall a plugin | [Plugin authoring](plugin-authoring.md) |
| Diagnose input, controller switching or reconnects | [Input ownership](recipes.md#input-ownership) |
| Customize the Three.js draw | [Custom rendering](recipes.md#custom-rendering) |
| Diagnose time drift or fixed steps | [Simulation clocks](recipes.md#simulation-clocks) |
| Change movement, steering, collision, or transforms | Owner and immediate physics/spatial interactions; [plugins.md](plugins.md); [project-inspection.md](project-inspection.md) if the boundary is unclear |
| Change query or component mutation behavior | Downstream consumers; [change-tracking.md](change-tracking.md) and [writers feeding changed consumers](recipes.md#writers-feeding-changed-consumers) when marks matter |
| Change event-driven combat | Publishers, handlers, damage/death policy and command visibility; [project-inspection.md](project-inspection.md) and [testing.md](testing.md#combat-crossing-boundaries) |
| Fix pause, overlays, or screen-owned entities | [lifecycle.md](lifecycle.md) and [pause consistency](recipes.md#pause-consistency) |
| Change rendered feedback or interaction feel | Presentation adapter and relevant game state; [presentation ownership](recipes.md#presentation-ownership), [transient responses](recipes.md#transient-responses) when temporary effects are involved, and [testing.md](testing.md#completion-evidence) |
| Change a built-in plugin integration or import | [plugins.md](plugins.md) |
| Add regression coverage | [testing.md](testing.md) |

## Essential contracts

- Let the builder infer types. Derive the application type from the built world.
  Register systems and await `initialize()` before starting gameplay.
- Use the callback context, declared resources and queries. Pass the world
  into helpers. Keep processing synchronous.
- System query data is readonly by default in 0.26. Declare required writes
  in `mutates`. For selected entities use `mutateComponent`. A system's
  `changed` filter observes marks since its previous run.
- Check screen, group, asset and empty-query gates. An overlay alone does
  not pause other systems. Keep game screens authoritative for view lifecycle.

### Frame Lifecycle

```
preUpdate -> fixedUpdate (0..N times) -> update -> postUpdate -> render
```

Explicit ordering constraints take precedence over priority. Among eligible
systems, higher priority runs first, then registration order breaks ties.
Events are synchronous. Prefer `ecs.commands` for structural edits during
processing. Commands play back FIFO between phases and after each fixed step.
Ordering two systems in the same phase does not insert a flush.
