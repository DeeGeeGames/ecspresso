# Benchmarks

## Collections

Run `bun bench/collections.bench.ts` from the repository root. See
[choosing a collection](../docs/performance.md#choosing-a-collection) for
the recipes and [#30](https://github.com/DeeGeeGames/ecspresso/issues/30)
for measured results.

The [runner](collections.bench.ts) uses seed 42 and 32, 256 and 1,024 items.
Each update replaces zero, one or a quarter of the items with new objects
and unique positive keys. The edit range starts at a seeded slot and wraps.

- [Order](collection-reads.ts) makes four passes by rank (eight possible
  values), then key. A sole owner can reuse its sorted resource until an
  edit. Both query paths fetch and sort once per update. The registered
  query copies its results first. The other fills a caller-owned buffer
  directly. These compare whole strategies, including different sorting costs.
- [Lookup](collection-reads.ts) requests four or 64 keys with every fourth
  key absent. Compare a scan of the current query with a maintained index.
  Each update includes edits, query work, index maintenance and reads.
- [Replacement](collection-diff.ts) submits the whole list each update,
  rotating the desired order on edited frames. Both implementations build a
  set to validate keys before writing. The indexed diff also builds a map
  from object to entity ID. Both return IDs in the requested order.

Before timing each comparison, the runner checks complete outputs on every
update. The last five columns come from the last verification frame with
[diagnostics](../docs/performance.md#measuring-one-complete-update) enabled.
Rows count matches returned, including changed matches. A changed query
can still visit every member.

Each timed run uses a fresh world with diagnostics off, 12 warmup updates
and 48 measured `world.update(0)` calls. The runner rotates method order
and prints the minimum, median and maximum of five run means in microseconds
per update. Input generation, world setup, initial population, verification,
forced garbage collection and disposal are outside the timer. The median
change in live JavaScriptCore heap after forced collection at both ends
is a process-wide retention proxy. It can be negative and misses transient
allocations. Repeat on an idle machine before making a tradeoff.

## Physics

Run `bun run bench` for collision detection alone, then two separate comparisons
of indexed and brute-force physics. To run a single comparison, use either command.

```sh
bun run bench:ecs --compare --count=1000 --frames=300
bun run bench:ecs3D --compare --count=1000 --frames=300
```

Each dimension keeps its own box, gravity, radius and initial velocities.
Compare the two methods **within** that dimension. The measurements include
integration, collision detection and response, walls, transform propagation,
diagnostics and the index rebuild when enabled. They exclude rendering.

- Both worlds warm up for 30 updates. Each update runs exactly one fixed step
  at `--dt` seconds (default 1/60).
- Before each paired update, the brute-force world receives the indexed world's
  current positions, transforms and velocities. Copying is outside the timers.
  The two methods alternate which runs first.
- The indexed solver visits candidate pairs in direct-scan order. The runner
  checks contact counts after every measured update.
- Times are means over the measured updates. Repeat runs on an idle machine.
  Use `--spatial` (default) or `--no-spatial` instead of `--compare` to profile
  a single free-running world, including its process heap change.

`bun run bench:narrowphase` measures 2D detection against fixed colliders. It
checks the contact count in both modes and excludes grid construction and
collision response. Use the paired benchmarks to include those costs.
See the [browser benchmarks](../examples/stress-test/README.md) for rendering
and engine comparisons.

## Standalone spatial indexes

Run `bun bench/spatial-index.bench.ts` to compare direct scans, standalone
indexes and ECS spatial plugins. Each method checks identical ordered radius
hits before timing. The seed is 42. Both indexed methods use 64-unit cells
for 128 static cover records and 32-unit cells for 512 moving units. Build
cover once, rebuild units every tick and run one search per collection
(quiet) or 64 (busy). Compare methods within each dimension.

Input generation and setup are outside timing. The plugin uses separate
worlds with post-update indexing of supplied world coordinates. Timings
include copying positions, updating the moving world, converting results to
domain IDs and restoring input order. Each output is the median of seven run
means, with 40 warmup and 200 measured ticks per run and rotating method
order. These are synthetic Bun workloads. Measure representative gameplay
before deciding to maintain an index.
