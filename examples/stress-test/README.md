# Browser benchmarks

Run `bun run examples`. Compare results **within** one of these scenes.

| Route | Comparison |
| --- | --- |
| `/stress-test/` | ECSpresso with PixiJS, Phaser Arcade, and Bevy with a custom circle solver compiled to WebAssembly |
| `/stress-test-3D/` | ECSpresso with Three.js and Bevy with a custom WebAssembly sphere solver, each with spatial indexing and brute force |

## Repeat a run

1. Set a ball count and choose the collision setting. Leave collisions on to compare the two 3D detection methods. Use the same column to compare engines or the same row to compare methods.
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

The four 3D runs share the same seeded sphere positions, velocities, colors,
camera and pointer input in a 240-unit cube. Each renderer submits every sphere
as a 12-by-8 UV mesh at the window's CSS pixel dimensions with multisampling
and shadows off. Both engines use radius 0.4, unit mass, drag 0.005, restitution
0.85 and no gravity. The index rebuilds a 4-unit grid after movement and wall
bounces. Brute force tests each unordered pair. Disabling collisions skips
both the grid and pair checks while keeping wall bounces.

These are end-to-end browser measurements. Bevy uses its own renderer and
custom Rust collision systems. Lighting, batching, numeric precision and
contact ordering can differ between engines, so trajectories may diverge.
For paired physics inputs without rendering, see the
[CLI benchmarks](../../bench/README.md).

## Build Bevy

The Bevy adapter loads locally generated WebAssembly files. Before selecting
Bevy, install Rust and the matching wasm-bindgen CLI, then build the adapter:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.106 --locked
bun run examples:build:bevy
```

The build produces separate 2D and 3D modules so the sprite benchmark doesn't
load the 3D renderer. Missing files disable only the corresponding Bevy
choices. Reload the page after building Bevy.

The generated files live in `bevy/pkg/` and are ignored by Git. Rebuild them
after changing the Rust source. `bun scripts/build-examples.ts` copies these
files into the documentation output; build Bevy first when preparing docs
locally. The documentation deployment workflow already builds Bevy before
packaging the examples.

Engine transitions wait for teardown to complete. Failed starts restore the
previous engine and display the failure. Bevy runs in a separate iframe that is
removed on teardown, so its WebAssembly runtime and render loop cannot keep
running alongside another benchmark engine.
