# Browser benchmarks

Run `bun run examples`. Compare results **within** one of these scenes.

| Route | Comparison |
| --- | --- |
| `/stress-test/` | ECSpresso with PixiJS, Phaser Arcade, and Bevy with a custom circle solver compiled to WebAssembly |
| `/stress-test-3D/` | ECSpresso with Three.js, using either a spatial index or brute-force collision detection in the same volume |

## Repeat a run

1. Set a ball count and choose the collision setting. Leave collisions on to compare the two 3D detection methods.
2. Press **Set** to restart with the same seed and camera, even if the count is unchanged. Wait for 30 warmup frames and the 120-frame sample.
3. Switch engines or detection methods. This restarts the seeded scene with the current count and collision setting. Repeat in reverse order to check for drift.

Live FPS counts frames submitted by the active engine. The sample shows mean
wall time between frame submissions, including browser scheduling and refresh
limits. Each frame advances one 1/60-second simulation step. An overloaded
engine slows down in simulated time instead of doing extra catch-up work.
If all runs reach the display refresh limit, increase the load before drawing
conclusions. Keep the same browser, machine and viewport.

Hold the pointer to add balls. In 2D, use WASD or the arrow keys to pan and
the wheel to zoom. In 3D, drag to orbit and use the wheel to dolly. Interaction,
changing collisions or resizing invalidates the sample. Press **Set** to
repeat it. Append `?timings` to either route for ECSpresso system profiling.
Leave profiling off when comparing engines.

## What is matched

The 2D adapters share the initial positions, velocities, colors, six-pixel
sprite, camera and pointer scatter. All three submit the full population to
WebGL at 1920×1080 with multisampling off. They use equal masses, unit bounce,
matching per-step damping and the same walls. Turning collisions off skips
both ball contacts and rebuilding the spatial index. Wall bounces continue.

This measures complete browser implementations. Rendering pipelines, numeric
precision, indexing and contact resolution differ. Positions can diverge after
contacts. The 3D scene keeps its own sphere sizes, velocities and camera, and
renders at the window size. For paired physics inputs without rendering, see
the [CLI benchmarks](../../bench/README.md).

## Build Bevy

The Bevy adapter loads locally generated WebAssembly files. Before selecting
Bevy, install Rust and the matching wasm-bindgen CLI, then build the adapter:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.106 --locked
bun run examples:build:bevy
```

The Bevy button is disabled when its generated files are absent, leaving the
other engines usable. Reload the page after building Bevy.

The generated files live in `bevy/pkg/` and are ignored by Git. Rebuild them
after changing the Rust source. `bun scripts/build-examples.ts` copies these
files into the documentation output; build Bevy first when preparing docs
locally. The documentation deployment workflow already builds Bevy before
packaging the examples.

Engine transitions wait for teardown to complete. Failed starts restore the
previous engine and display the failure. Bevy runs in a separate iframe that is
removed on teardown, so its WebAssembly runtime and render loop cannot keep
running alongside another benchmark engine.
