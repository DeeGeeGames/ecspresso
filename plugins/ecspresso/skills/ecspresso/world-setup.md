# World Setup — Builder Pattern

The builder accumulates types automatically. Never pass explicit type params when the builder can infer them.

```typescript
import ECSpresso from 'ecspresso';

const ecs = ECSpresso.create()
  .withPlugin(somePlugin)                        // merge plugin types
  .withComponentTypes<{                          // type-level only, no runtime cost
    position: { x: number; y: number };
    velocity: { x: number; y: number };
    health: number;
  }>()
  .withEventTypes<{
    playerDied: { playerId: number };
  }>()
  .withResourceTypes<{                           // declare types for resources added later
    score: { value: number };
  }>()
  .withResource('score', { value: 0 })           // add resource with value
  .withResource('config', () => loadConfig())    // or with factory
  .withFixedTimestep(1 / 60)                     // optional, default is 1/60
  .build();

// Derive the world type for use elsewhere
type ECS = typeof ecs;
```

### Builder Methods

| Method | Purpose |
|--------|---------|
| `.withPlugin(plugin)` | Install a plugin, merge its types |
| `.withComponentTypes<T>()` | Declare component types (type-level only) |
| `.withEventTypes<T>()` | Declare event types (type-level only) |
| `.withResourceTypes<T>()` | Declare resource types (type-level only) |
| `.withResource(key, value \| factory)` | Add a resource with value or factory |
| `.withRequired(trigger, required, factory)` | Auto-add component when trigger is present |
| `.withDispose(componentName, callback)` | Register cleanup on component removal |
| `.withAssets(configurator)` | Configure asset loading |
| `.withScreens(configurator)` | Configure screen/state management |
| `.withFixedTimestep(dt)` | Set fixed timestep interval |
| `.build()` | Create the ECSpresso instance |

### Scaling the type registry

The single inline `withComponentTypes<{...}>()` block above is fine for small
projects and examples. For a real game, let canonical `definePlugin()` features
contribute their own types. Application-only registration modules should
consume the final built-world type through `SystemRegistrarOf<W>` instead of
becoming plugins. See [plugin authoring](plugin-authoring.md).

When keeping a central registry (i.e., not using canonical `definePlugin` per feature), prefer per-feature interface files aggregated at the builder, rather than declaring everything inline:

```typescript
// src/turrets/types.ts
export interface TurretComponents {
  turret: TurretComponent;
  beamTurret: BeamTurretComponent;
}
export interface TurretEvents { 'turret:fired': { id: number } }

// src/types.ts
import type { TurretComponents, TurretEvents } from './turrets/types';
import type { HangarComponents } from './hangar/types';

export const builder = ECSpresso.create()
  .withComponentTypes<TurretComponents & HangarComponents>()
  .withEventTypes<TurretEvents>();
```

This keeps `types.ts` a thin aggregator and lets features own their interfaces.

## Initialization Sequence

Register systems on the built world above, then initialize resources, plugins
and hooks. Systems can also be added later. Use seconds for `dt` and ensure
only one loop advances the world.

```typescript
await ecs.initialize();
ecs.spawn({ position: { x: 0, y: 0 }, velocity: { x: 1, y: 0 } });

let previous = performance.now();
function loop() {
  const now = performance.now();
  ecs.update((now - previous) / 1000);
  previous = now;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
```

For screens, pause behavior, screen-scoped entities, and plugin cleanup, read
[lifecycle.md](lifecycle.md).
