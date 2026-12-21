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

## Choosing a collection

**Ordered traversal.** If one operation owns a list, keep it in a
[resource](systems.md#keeping-a-domain-step-in-one-place) and reuse its
sorted view until the order or membership changes. For entities with
independent lifetimes, copy the registered query into your own array or
fill it with `entityManager.getEntitiesWithQueryInto`. Sort that array
once before repeated reads. Use a unique, stable domain key to break
ties, for example `a.rank - b.rank || a.key - b.key`. An item returning
with the same rank and key then returns to the same relative position.
Leave the system's result array and default query order alone.

**Lookup by key.** Start with a scan. Many reads between edits can pay
for maintaining two maps, one from key to entity ID and one from ID to
the previous key. Frequent edits with few reads can cost more than the
scans they replace. For the [indexed example](https://github.com/DeeGeeGames/ecspresso/blob/master/bench/collection-reads.ts),
the writer owns unique positive integer keys and the reader treats an
absent key as a miss.

1. Ensure the first refresh sees all existing items. The example uses
   default change tracking and registers before the first update, so it
   sees the spawn marks. Seed a late index from current matches. A
   [reactive exit](queries.md#reactive-queries) removes
   both entries on departure. Replacing a component or editing its key
   can leave membership unchanged.
2. Run a [changed query](change-detection.md#changed-query-filter) after
   writers and before readers. Remove the previous keys of the entire
   changed batch before inserting the current ones so two items can swap
   keys. Use `mutateComponent` for in-place edits. A mark can mean a
   no-op or a partial edit that threw.
3. Read the index only after a successful refresh. The example rejects
   invalid or duplicate keys. Correct bad data and rerun the refresh before
   reading. A write after refresh waits until the next pass. When a writer
   needs the new value immediately, update the index there or scan instead.

**Replacing a list.** Reject duplicate keys before mutating the world.
For short lists, scan by identity. For larger lists, map each existing
object to its entity ID. Walk the desired list in order,
taking retained IDs out of the map and spawning new objects. Remove each
leftover once. In [this example](https://github.com/DeeGeeGames/ecspresso/blob/master/bench/collection-diff.ts)
a new object with an old key counts as a replacement. Choose the key as
the map identity instead if updates should preserve IDs across copies.
Keep the desired order in your own ID list.

Immediate changes fire membership callbacks during the operation and
reach subsequent queries in the same phase. [Queued changes](command-buffer.md)
and their callbacks wait for playback, in submission order. Build the
final ID list after playback if it needs IDs from queued spawns.

Run `bun bench/collections.bench.ts` from the checkout to compare those
choices. The [workload description](https://github.com/DeeGeeGames/ecspresso/blob/master/bench/README.md#collections)
explains the timing and memory figures.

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
