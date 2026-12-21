# Authoring ECSpresso plugins

## Defining Plugins

Plugins group reusable systems, resources, and component types. Canonical
`definePlugin()` is the only plugin definition API. Application modules that
only organize system registration should use `SystemRegistrarOf<W>` and
`world.systemScope(defaults)` instead.

### Canonical `definePlugin`

This runnable example combines plugin type inference, declared writes and
[explicit ordering](api-reference.md#explicit-system-processing-order). The
second update checks change publication after the initial spawn.

```typescript
import { expect, test } from 'bun:test';
import ECSpresso, { definePlugin, defineSystemRef } from 'ecspresso';

test('observe the plugin write even when the observer has higher priority', async () => {
	const moved = defineSystemRef('movement.integrate');
	const movement = definePlugin('movement')
		.withComponentTypes<{ position: { x: number }; speed: number }>()
		.install(world => {
			world.addSystem('integrate').withRef(moved)
				.setProcessEach(
					{ with: ['position', 'speed'], mutates: ['position'] },
					({ entity, dt }) => {
						entity.components.position.x += entity.components.speed * dt;
					},
				);
		});
	const world = ECSpresso.create().withPlugin(movement).build();
	const observed: number[] = [];
	world.addSystem('observe').after(moved).setPriority(100)
		.setProcessEach({ with: ['position'], changed: ['position'] }, ({ entity }) => {
			observed.push(entity.components.position.x);
		});
	try {
		await world.initialize();
		world.spawn({ position: { x: 0 }, speed: 20 });
		world.update(0.05);
		world.update(0.05); // A second observation needs a mark beyond the spawn.
		expect(observed).toEqual([1, 2]);
	} finally {
		await world.dispose();
	}
});
```

`install` receives `(world, onCleanup)`. `onCleanup(fn)` registers a
sync or async disposer that runs (in reverse order) when
`world.uninstallPlugin(id)` or `world.dispose()` is called. Declaring just
`(world) => { ... }` is still valid — the second parameter is optional.
Each disposer receives a `CleanupControl`; use `cleanup.requestDisposal()` if
the disposer itself must initiate world teardown.

Await `world.uninstallPlugin(id)` before reinstalling or testing the boolean
result. Missing IDs resolve to `false`. Removal detaches owned systems,
handlers and subscriptions before releasing dependencies. The promise waits
for cleanup and rejects on failure. World disposal joins pending removals
and reports cleanup errors. Keep per-frame processing synchronous.

Register through the world received by the installer or initializer, including
after an `await`. The normal process context exposes the application world.
Use `onCleanup` for external listeners and allocations. Borrow shared resources
with `getResource` and leave their disposal to the owner. After removal,
`getResource` throws for a missing key and `tryGetResource` returns undefined.
Remove live components that need owned disposers before uninstall. Remove
dependent systems and plugins first. Explicit runtime provider IDs in
`.requires<Config>('provider')` allow the framework to reject unsafe removal.
Independently installed nested plugins survive removal of a user.

Synchronous installation and builder failures expose cleanup completion on
`PluginInstallationError.rollback`. Await it before retrying. A rejected
`world.initialize()` waits for rollback of the failed installation. See
[lifecycle](lifecycle.md) for teardown ordering.

The builder mirrors `ECSpresso.create()`:
- `.withComponentTypes<T>()`, `.withEventTypes<T>()`, `.withResourceTypes<T>()`, `.withAssetTypes<T>()`, `.withScreenTypes<T>()` — declare types this plugin provides
- `.withLabels(...labels)`, `.withGroups(...groups)`, `.withReactiveQueryNames(...names)` infer string names for controls and check the installer's registrations.
- `.requires<W>()` — declare dependency on another plugin's `WorldConfig` type (e.g., `TransformWorldConfig`)
- `.setSystemDefaults({ phase?, priority?, inScreens?, excludeScreens? })` — defaults applied to every `world.addSystem(...)` called inside `install`. Per-system builder calls (`.inPhase`, `.setPriority`, `.inScreens`, `.excludeScreens`) override. Calling again replaces wholesale.
- `.install(fn)` — terminal, returns the finalized `Plugin` object

Reuse constants such as `const label = 'integrate'` in both
`.withLabels(label)` and `world.addSystem(label)`. Apply the same pattern to
groups and reactive queries. The existing type-argument forms also check
installer strings. For dynamic names, share the [original references](api-reference.md#system-groups)
instead of maintaining another name list.

Pass an actual `systemGroup` option for a custom group. For example,
`createTimerPlugin({ systemGroup: 'gameplay' })` infers the string. If you
specify the timer slot type, share a group reference in
`createTimerPlugin<Slot>({ systemGroup: gameplay })`. TypeScript uses defaults
for omitted trailing type arguments, so the default name may remain in the
type. Use the supplied reference for controls.

Screen and resource callbacks configured on a builder see the names declared
up to that point. Register the relevant plugins earlier in the chain.

Requirements are checked for mutual compatibility across components, events,
resources, assets, and screens because the world passed to `install` is
writable. If a dependency varies by an application's union (such as collision
layers or input action names), make the plugin factory generic and pass the
same union to the provider and consumer instead of widening the requirement.

### Plugin-level system defaults

When every system in a plugin shares the same gating, hoist it onto the plugin instead of repeating it per system:

```typescript
const combat = definePlugin('combat')
  .withComponentTypes<{ projectile: { speed: number } }>()
  .withScreenTypes<{ playing: { initialState: () => {} } }>()
  .setSystemDefaults({ inScreens: ['playing'], phase: 'update' })
  .install((world) => {
    // Both systems inherit inScreens: ['playing'] and phase: 'update'
    world.addSystem('projectile-integrate').setPriority(300)
      .addQuery('projectiles', { with: ['projectile'], mutates: [] })
      .setProcess(() => { /* ... */ });

    // Per-system calls override the default for that system only
    world.addSystem('damage-numbers-hud').inPhase('render')
      .setProcess(() => { /* runs in render phase, still gated to 'playing' */ });
  });
```

To *opt out* of a default screen gate on a single system, pass an empty array: `.inScreens([])` runs the system regardless of active screen.

#### Screen gates do not pause other plugin groups

`setSystemDefaults({ inScreens: ['playing'] })` applies only to systems added
inside that plugin's `install` callback. It does not suspend systems installed
by other plugins. A pause overlay will stop the gated combat systems above, but
a separately installed timer, tween, coroutine, physics, or animation plugin
continues to advance unless its group is disabled.

Use screen lifecycle hooks to suspend only the shared simulation groups that
belong to gameplay. Keep input and overlay-navigation groups enabled:

```typescript
const PAUSED_GROUPS = ['timers', 'tweens', 'coroutines'] as const;

game.onScreenEnter('pause', ({ ecs }) => {
  PAUSED_GROUPS.forEach(group => ecs.disableSystemGroup(group));
});

game.onScreenEnter('playing', ({ ecs }) => {
  PAUSED_GROUPS.forEach(group => ecs.enableSystemGroup(group));
});

game.onScreenResume('playing', ({ ecs }) => {
  PAUSED_GROUPS.forEach(group => ecs.enableSystemGroup(group));
});
```

Audit every registered system and installed plugin when defining pause
semantics. Being visually hidden or underneath a screen stack does not stop a
system by itself.

#### Spawns inside gated systems are auto-scoped

When a system has `inScreens([X])` set (either directly or via `setSystemDefaults`), any `spawn` / `spawnChild` / `commands.spawn` / `commands.spawnChild` call issued *inside that system's `process` tick* without an explicit `scope` is automatically tagged with the active screen. The entity is removed when that screen exits.

```typescript
// Plugin-internal spawns no longer need { scope: 'playing' } at every site.
.setSystemDefaults({ inScreens: ['playing'] })
.install((world) => {
  world.addSystem('wave-spawner').setProcess(({ ecs }) => {
    ecs.spawn({ enemy: {...} });                    // auto-scoped to 'playing'
    ecs.commands.spawn({ projectile: {...} });       // also auto-scoped
  });
});
```

For plugins that ship gated systems (waves, summon, projectile, vfx, pickup, etc.): drop manual `{ scope: ... }` tags from internal spawns. Keep them only for entities that should outlive the screen, in which case use `{ scope: null }` to opt out explicitly. Auto-scoping does **not** apply to spawns from `onInitialize` / `onDetach`, plugin `install` bodies, or systems that use only `excludeScreens` — those still need explicit scopes.

## Application System Registration

See [registration scopes](systems.md#application-registration-scopes) for a worked example.

| Need | API |
|---|---|
| Reusable feature contributing or requiring types | `definePlugin()` |
| Application system with no shared defaults | Registration function receiving `SystemRegistrarOf<W>`; pass `world` |
| Application systems sharing defaults | `world.systemScope(defaults)` |
| Non-system world initialization | Explicit full-world dependency |

## Required Components

Plugins can declare that one component auto-adds another when present:

```typescript
world.registerRequired('localTransform', 'worldTransform', () => ({
  x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1,
}));
```

Or via the builder: `.withRequired('rigidBody', 'velocity', () => ({ x: 0, y: 0 }))`.

Behavior:
- Enforced at insertion time (`spawn`, `addComponent`, `addComponents`, `spawnChild`, command buffer)
- Transitive: A requires B, B requires C -> all three added
- Circular dependencies detected and rejected at registration time
- Explicit values always win over auto-added defaults
