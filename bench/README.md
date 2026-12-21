# Physics benchmarks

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
- Contact counts can differ because each contact immediately corrects positions
  and velocities, and the two methods can visit pairs in different orders.
  Synchronizing inputs prevents those differences from accumulating.
- Times are means over the measured updates. Repeat runs on an idle machine.
  Use `--spatial` (default) or `--no-spatial` instead of `--compare` to profile
  a single free-running world, including its process heap change.

`bun run bench:narrowphase` measures 2D detection against fixed colliders. It
checks the contact count in both modes and excludes grid construction and
collision response. Use the paired benchmarks to include those costs.
See the [browser benchmarks](../examples/stress-test/README.md) for rendering
and engine comparisons.
