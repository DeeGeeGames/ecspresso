# Three.js views

Run `bun run examples` and open [the live example](http://localhost:3000/renderer-3d/).
Use a WebGL2 browser with `DisposableStack` and `AsyncDisposableStack` support.
Pause, replace A and remove B. The canvas keeps drawing the frozen pose until
you teleport or resume. Reset to spawn a fresh pair.

## From fixed steps to pixels

[The application](./renderer-3d.ts) supplies the scene, camera and renderer.
It runs the only animation loop and passes elapsed seconds to `world.update`.
[The presentation systems](./presentation.ts) sample the simulation at 8 Hz
while drawing at the browser's refresh rate.

1. Each `fixedUpdate` keeps the last two simulation poses in a resource, even
   when several steps run together. No step means the same two poses remain.
2. In `postUpdate`, interpolate position and yaw using `interpolationAlpha`.
   `atan2(sin(delta), cos(delta))` gives the shortest signed angle. Interpolating
   between two known samples puts the display one fixed interval (125 ms)
   behind the simulation clock. This avoids predicting future motion.
3. Declare `mutates: ['localTransform3D']` on A's display query and schedule
   it with `.before(transform3DSystems.propagate)`. The child inherits A's
   interpolated pose. Neither simulation sample receives display writes.
4. With `startLoop: false`, `renderFrame` receives the synchronized matrices
   once per frame. It renders into the offscreen target, then uses Three.js
   `OutputPass` to draw that texture to the canvas. The application owns and
   disposes both passes' resources. Watch the three counters stay in sync.

Pausing stops pose sampling and interpolation. The world still completes
steps and updates alpha. Resume seeds both samples from the current simulation
pose, so the display can snap forward by the remainder of a step. Teleport
seeds both samples from its destination. Reset removes both display entities
and restarts at the initial pose.

Run `bun run check:examples:consumer` to check package imports. Follow the
[browser harness instructions](../../browser-tests/README.md) for matrix,
draw count, release and failed-setup checks. At half a step, a move from x=0
to 10 with yaw from 350° to 10° draws A at 5 facing 0° and B at 8.

## Who releases each object

[ownership.ts](./ownership.ts) uses the browser's native `DisposableStack` and
`using`. A stable `group` belongs to each display entity. ECSpresso attaches
and detaches it. The application owns its contents through a separate
`viewAssets` component. Keep the renderer's disposer on `group` intact.
Registering another disposer for that key would replace it.

```ts
using parts = createParts('cube');
parts.mount(groupA, 0x47dcca, assets => world.addComponent(a.id, 'viewAssets', assets));
parts.mount(groupB, 0xffae52, assets => world.addComponent(b.id, 'viewAssets', assets));
```

Leaving the setup scope releases the creator's reference. Each view now holds
one reference to the same geometry and texture. Mount a gem with fresh parts
on A to replace its ownership component. This removes the old mesh, disposes
only A's old material, and drops A's reference. B can still draw. Removing B
releases its material and the shared pair. Disposing the world releases the
gem. The caller can still render with the supplied scene, camera and renderer.

Each acquired value gets a cleanup immediately. The stack runs the callbacks
in reverse order, attempts the rest after a failure and ignores repeat disposal.
Failed setup releases the unassigned view. Dispose the world in a failure path
to release earlier mounts too. The example plugin owns its registration.
Remove all live `viewAssets` before awaiting `world.uninstallPlugin('view-ownership')`.
If installation throws `PluginInstallationError`, await its `rollback` before
reinstalling. Neither operation releases unrelated GPU objects.

Treat objects obtained from the asset manager as borrowed unless the application
explicitly transfers ownership. Loading or attaching an asset grants no right
to dispose it. A cache that owns a texture releases it after its final user
leaves. For a pool, replace destruction with a callback that detaches the mesh,
resets its transforms, material overrides and listeners and returns it once.
The pool owner disposes the GPU resources when retiring the pool.
