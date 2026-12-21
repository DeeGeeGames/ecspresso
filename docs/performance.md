# Performance Tips

- Use `changed` query filters to skip unchanged entities in render sync, transform propagation, and similar systems
- Call `markChanged` after in-place mutations so downstream systems can detect the change
- If your world has zero `changed:` filters anywhere (e.g. headless simulations, benches), call `.disableChangeTracking()` on the builder to skip the per-mark sequence stamp entirely. Worlds with at least one `changed:` filter get the same skip automatically for any component nothing consumes — no opt-in needed
- Extract business logic into testable helper functions using query type utilities
- Group related systems into plugins for better organization and reusability
- Use system phases to separate concerns (physics in `fixedUpdate`, rendering in `render`) and priorities for ordering within a phase
- Use resource factories for expensive initialization (textures, audio, etc.)
- Consider component callbacks for immediate reactions to state changes
- Minimize the number of components in queries when possible to leverage indexing
- Install `createSpatialIndexPlugin()` alongside `createCollisionPlugin()` or `createPhysics2DPlugin()` whenever you have more than a handful of colliders — without it, collision detection falls back to O(N²) brute-force pair testing (the library will log a warn-once above ~50 colliders)

## Measuring one complete update

For headless use, call `world.enableDiagnostics(true)` before the update and
read `world.diagnosticsFrame` after it returns. The diagnostics plugin enables
the same collection on initialization by default. With the plugin installed,
import `createDiagnosticsOverlay` from `ecspresso/plugins/debug/diagnostics`
and call `const stop = createDiagnosticsOverlay(world)` in the browser.
Call `stop()` when hiding the overlay. Uninstall and disposal also remove it.

A snapshot is null until a measured update completes, including render, command
playback and resource notifications. A reader during an update sees the previous
snapshot. You can keep earlier snapshots across frames. A thrown update leaves
the previous snapshot intact and subsequent measurements start fresh, even
if some simulation steps already finished. Disabling diagnostics resets the
snapshot and timings. Re-enable to sample from the next update. Disposal
clears the snapshot. The plugin's FPS and average frame time use a separate
wall-clock window sampled by its render system. Disabling that system's group
pauses those readings. Use `enableDiagnostics(false)` to stop core collection.

- `tick` is the completed frame number. `screen` and `disabledGroups` describe
  the start of the frame. Group gates can change during the update.
- `fixedSteps` counts completed world steps, even while gameplay is paused.
  `remainingTime` is the accumulator in seconds. `discardedTime` records
  the entire remainder dropped when the catch-up limit leaves a full step due.
- Each entry in `systems` totals `calls` and `totalMs` for one process label,
  including repeated fixed steps. Missing labels did no process work. Timing
  excludes query matching and entry callbacks. The existing `systemTimings`
  map still holds last samples. Phase durations include fixed playback inside
  the step loop and exclude playback after each non-fixed phase.
- `queries` counts entity-manager query calls, including empty queries and
  singleton searches. `rows` counts all returned matches before singleton
  selection. The counters combine framework and application calls. They
  exclude cache maintenance and reactive notifications.
- `created` and `removed` count actual entities including command playback
  and cascades. `changeMarks` counts sequence stamps after subscription
  filtering. A declared write can stamp an unchanged value.
- `publications` includes events with no subscribers. `handlers` counts bus
  callback invocations. A system wrapper may still gate its own callback.

Compare the same warmed query workload with `bun bench/query-walk.bench.ts
--runs=5 --diagnostics=off` and `--diagnostics=on`. The heap delta is a
coarse live-heap proxy affected by garbage collection. Frame data contains
counts, timings and names only. Collection adds no per-row allocation.
