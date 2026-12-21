# Three.js views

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
