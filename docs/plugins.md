# Plugins

Organize related systems and resources into reusable plugins:

```typescript
import ECSpresso, { definePlugin } from 'ecspresso';

interface PhysicsComponents {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
}

interface PhysicsResources {
  gravity: { value: number };
}

const physicsPlugin = definePlugin('physics')
  .withComponentTypes<PhysicsComponents>()
  .withResourceTypes<PhysicsResources>()
  .install((world) => {
    world.addSystem('applyVelocity')
      .addQuery('moving', { with: ['position', 'velocity'], mutates: ['position'] })
      .setProcess(({ queries, dt }) => {
        for (const entity of queries.moving) {
          entity.components.position.x += entity.components.velocity.x * dt;
          entity.components.position.y += entity.components.velocity.y * dt;
        }
      });

    world.addSystem('applyGravity')
      .addQuery('falling', { with: ['velocity'], mutates: ['velocity'] })
      .setProcess(({ queries, dt, ecs }) => {
        const gravity = ecs.getResource('gravity');
        for (const entity of queries.falling) {
          entity.components.velocity.y += gravity.value * dt;
        }
      });

    world.addResource('gravity', { value: 9.8 });
  });

// Register plugins with the world — types merge automatically
const game = ECSpresso.create()
  .withPlugin(physicsPlugin)
  .build();
```

## Checked registration names

For public string controls, reuse the same values in the plugin declaration
and installer. A declaration in one category leaves the other categories open.

```typescript
const label = 'track-enemies';
const group = 'simulation';
const query = 'visible-enemies';
const tracker = definePlugin('tracker')
  .withComponentTypes<{ enemy: boolean }>()
  .withLabels(label)
  .withGroups(group)
  .withReactiveQueryNames(query)
  .install(world => {
    world.addSystem(label).inGroup(group).setProcess(trackEnemies);
    world.addReactiveQuery(query, { with: ['enemy'], onEnter: showEnemy });
  });
```

The installer checks string registrations, including registrations made
through `systemScope`. Existing type arguments still work. These declarations
describe possible names, so a conditional system may be absent at runtime.
For a dynamic registration, pass a [reference](systems.md#controlling-application-systems)
directly and share it with the caller.

System plugins infer a custom string group from `systemGroup`. A type argument
alone cannot set a custom runtime group. If you supply earlier type arguments
such as timer slots, use a shared group reference to avoid repeating a string
type argument. TypeScript uses defaults for omitted trailing type arguments,
so the default string may remain in the type in this case. Only the supplied
reference controls the group at runtime.

## State per installation

The same plugin object can be installed into multiple worlds. Allocate mutable
runtime state inside `install`, so each world owns its resources, caches,
listeners, and cleanup closures. Keep reusable configuration outside the
callback:

```typescript
function createCounterPlugin(initialCount = 0) {
  return definePlugin('counter')
    .withResourceTypes<{ counter: { value: number } }>()
    .install((world) => {
      world.addResource('counter', { value: initialCount });
    });
}
```

Built-in plugins follow this rule for state they create. Objects supplied by
the caller, such as a navigation grid, renderer, scene, or asset, retain their
existing ownership and identity. Supply separate objects when those external
objects also need to be independent.

## Plugin System Defaults

When every system installed by a plugin shares a phase, priority, or screen
gate, declare it once with `setSystemDefaults`:

```typescript
const visualEffectsPlugin = definePlugin('visual-effects')
  .setSystemDefaults({ phase: 'render', priority: -100 })
  .install((world) => {
    world.addSystem('update-particles').setProcess(() => { /* ... */ });
    world.addSystem('update-trails').setProcess(() => { /* ... */ });
  });
```

Defaults apply to `addSystem` calls made through the installation's world view.
They do not affect systems registered elsewhere or systems installed
by other plugins. Per-system builder calls override a default.

For application-owned modules that only group system registration, use
[`SystemRegistrarOf<W>` and `world.systemScope(defaults)`](./systems.md#application-registration-modules)
instead of creating a plugin. Plugins are for reusable features that contribute
or require types, need installation identity, or own cleanup.

This distinction matters for pause screens. Gating application systems through
a `playing` registrar does not pause separately installed timer, tween,
coroutine, physics, or animation plugins. If those clocks must freeze, disable
their system groups from screen lifecycle hooks and enable them again when
gameplay enters or resumes. Keep input and overlay-navigation groups enabled.

## Plugin Cleanup

The `install` function receives a second argument, `onCleanup`, for registering disposers that run when the plugin is uninstalled or the world is torn down. Use it to remove event listeners, cancel timers, or release any external resources the plugin acquired.

```typescript
const inputPlugin = definePlugin('input')
  .install((world, onCleanup) => {
    const handler = (e: KeyboardEvent) => { /* ... */ };
    window.addEventListener('keydown', handler);
    onCleanup(() => window.removeEventListener('keydown', handler));

    world.on('someEvent', () => { /* automatically disconnected */ });
  });
```

Disposers run in reverse registration order. They may be synchronous or
return a promise. A failing disposer does not prevent later cleanup from
running; `await world.dispose()` rejects after the remaining world teardown is
complete. Each disposer receives a `CleanupControl`. If cleanup needs to start
world disposal, call `cleanup.requestDisposal()` rather than awaiting
`world.dispose()` from inside the callback:

```typescript
onCleanup(async (cleanup) => {
  await stopWorker();
  cleanup.requestDisposal();
});
```

The request is non-blocking because complete teardown includes the callback
making it. Calls to `world.dispose()` made outside cleanup remain pending on
the complete world-teardown barrier and receive any cleanup failure. This
explicit control has the same semantics in browsers, Bun, and Node.

### Uninstalling plugins at runtime

```typescript
const removed = await world.uninstallPlugin('input');
if (removed) world.installPlugin(inputPlugin);
await world.dispose();
```

**Migration.** Await `uninstallPlugin(id)` before branching on the result or
reinstalling. It now returns `Promise<boolean>`. An absent ID resolves to
`false`, and concurrent calls join the same removal. Reinstalling during
removal throws. Previously, uninstall ran cleanup callbacks and left systems
installed. It now disconnects registrations immediately after validation,
waits for in-flight initialization and system detachment, runs cleanup in
reverse registration order and releases owned resources in reverse dependency
order. A failed release rejects the promise after the remaining cleanup runs.
World disposal joins pending removals and also reports earlier cleanup errors.
For installations still present at full world disposal, cleanup retains the
existing reverse installation order.

Each installation receives its own registration view of the world. Keep that
reference for later registration, including after an `await`. System
initializers and resource factories also receive it. Registration ownership
does not follow arbitrary references to the original world. Process callbacks
continue to receive the ordinary world and run synchronously.

| Registration | Lifetime |
|---|---|
| Systems, pending builders, system scopes and system event handlers | Removed together. A surviving system's `before` or `after` reference can block removal. |
| Change filters | Shared readers keep their subscriptions. Removing the final reader restores the world’s original tracking mode. |
| Event, component, resource, screen and post-update subscriptions | Unsubscribed before detach. Existing unsubscribe handles remain safe to call. |
| Reactive queries and required-component rules | Removed for future changes. Existing components remain on their entities. |
| Component disposers | Remove affected components first. Uninstall rejects while a live component needs its disposer. |
| Resources | The installation owns the registration. Register an `onDispose` callback only for work the plugin owns. A borrowed object remains the caller's responsibility. |
| Nested plugins | An exclusively nested provider leaves with its final user. An independently installed provider survives. |
| Builder asset and screen definitions | Definitions incorporated into world managers live until world disposal. Runtime screen subscriptions are removable. |

Plugin registration rejects conflicting resource, reactive query or component
disposer keys. Use `getResource` to borrow an existing resource. World types
describe keys that may be registered. After removal `getResource` throws for
a missing key, and `tryGetResource` returns `undefined`.

Use `.requires<MovementRequires>('transform', 'input')` to declare runtime
providers in addition to compile-time requirements. Install them first.
Removal checks these IDs, nested installs, declared resource dependencies,
`withResources` and system ordering before changing the world. A type-only
`.requires<MovementRequires>()` cannot identify providers at runtime. Declare
dependencies accessed through closures or direct world reads explicitly.

### Installation failure and retry

```typescript
import { PluginInstallationError } from 'ecspresso';

try {
  world.installPlugin(inputPlugin);
} catch (error) {
  if (error instanceof PluginInstallationError) await error.rollback;
  throw error;
}
```

Keep installers synchronous. A thrown installer immediately loses its
registrations and identity. Its `PluginInstallationError` retains the failure
in `cause` and exposes a `rollback` promise for cleanup completion or errors.
A failed `build()` also disposes earlier installations in the unreachable
world. If an owned factory or system initializer rejects during
`await world.initialize()`, initialization rejects after rollback. Correct
the failure, reinstall the plugin and initialize again. Rollback also removes
dependent installations identified by runtime IDs. For live components, the
old disposer stays attached only to the preexisting value until its first
replacement or removal. Initialization of a late system during an update
keeps the existing asynchronous error reporting
through `console.error` after rollback.

Rollback covers registrations. Entity mutations, DOM listeners and external
allocations need explicit cleanup. Register that work immediately with
`onCleanup`. A callback that initiates disposal
must use its cleanup control so it cannot wait on itself.

## Choosing Plugins or Application Registration

| Need | API |
|---|---|
| Reusable feature contributing or requiring types | `definePlugin()` |
| Application system with no shared defaults | Function receiving `SystemRegistrarOf<W>`; pass the world |
| Application systems sharing defaults | `world.systemScope(defaults)` |
| Non-system world initialization | Explicit full-world dependency |

Canonical plugins are the only plugin category. Application registration
functions operate against the final built-world schema without taking on
plugin identity, duplicate-install protection, or cleanup semantics.

## Plugin Requirements

Use slot-specific config helpers when a plugin requires existing world types but does not provide them itself. This avoids spelling empty `WorldConfigFrom` slots just to reach resources, assets, events, or screens.

```typescript
import {
  definePlugin,
  type ComponentsConfig,
  type ResourcesConfig,
  type ScreensConfig,
  type ScreenDefinition,
} from 'ecspresso';

type TransformComponents = {
  worldTransform: { x: number; y: number };
};

type InputResources = {
  input: { isPressed(action: string): boolean };
};

type RequiredScreens = {
  playing: ScreenDefinition<{ level: number }>;
};

type MovementRequires =
  ComponentsConfig<TransformComponents>
  & ResourcesConfig<InputResources>
  & ScreensConfig<RequiredScreens>;

export const movementPlugin = definePlugin('movement')
  .requires<MovementRequires>()
  .install((world) => {
    world.addSystem('movement')
      .inScreens(['playing'])
      .setProcess(({ ecs }) => {
        const input = ecs.getResource('input');
        if (!input.isPressed('right')) return;
      });
  });
```

Available helpers are `ComponentsConfig<T>`, `EventsConfig<T>`,
`ResourcesConfig<T>`, `AssetsConfig<T>`, and `ScreensConfig<T>`. Requirement
values are checked for mutual compatibility across all five slots because the
world passed to `install` is writable. If a dependency has an application-
specific union (for example, collision layers or input action names), make
the plugin factory generic and pass the same union to the provider and
consumer rather than widening the requirement. Use `WorldConfigFrom` directly
when a type naturally spans several slots and the positional form is still
clearer.

## Required Components

Plugins can declare that certain components depend on others. When an entity gains a trigger component, any required components that aren't already present are auto-added with default values:

```typescript
const transformPlugin = definePlugin('transform')
  .withComponentTypes<TransformComponents>()
  .install((world) => {
    world.registerRequired('localTransform', 'worldTransform', () => ({
      x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1,
    }));
  });

const world = ECSpresso.create()
  .withPlugin(transformPlugin)
  .build();

// worldTransform is auto-added with defaults
const entity = world.spawn({
  localTransform: { x: 100, y: 200, rotation: 0, scaleX: 1, scaleY: 1 },
});

// Explicit values always win — no auto-add if already provided
const entity2 = world.spawn({
  localTransform: { x: 100, y: 200, rotation: 0, scaleX: 1, scaleY: 1 },
  worldTransform: { x: 50, y: 50, rotation: 0, scaleX: 2, scaleY: 2 }, // used as-is
});
```

Requirements can also be registered via the builder or at runtime:

```typescript
// Builder
const world = ECSpresso.create()
  .withComponentTypes<Components>()
  .withRequired('rigidBody', 'velocity', () => ({ x: 0, y: 0 }))
  .withRequired('rigidBody', 'force', () => ({ x: 0, y: 0 }))
  .build();

// Runtime
world.registerRequired('position', 'velocity', () => ({ x: 0, y: 0 }));
```

### Behavior

- Enforced at insertion time (`spawn`, `addComponent`, `addComponents`, `spawnChild`, command buffer)
- Removal is unrestricted — removing a required component does not cascade
- Transitive requirements resolve automatically (A requires B, B requires C → all three added)
- Circular dependencies are detected and rejected at registration time
- Auto-added components are marked as changed and trigger reactive queries
- Component names and factory return types are fully type-checked

### Built-in Requirements

The Transform plugin registers `localTransform` → `worldTransform`. The Physics 2D plugin registers `rigidBody` → `velocity` and `rigidBody` → `force`.
