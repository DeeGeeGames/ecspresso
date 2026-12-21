# Systems

## Method Chaining

Systems use a fluent builder API: `world.addSystem().addQuery().setProcess()` — systems are automatically registered via deferred finalization. No explicit termination call is needed.

If `world.dispose()` runs before a pending builder is finalized, the builder is
not initialized or registered. Its `onDetach` callback still runs through the
normal detach path and is awaited, so pending application and plugin systems
can release resources without ever processing an update.

```typescript
world.addSystem('physics')
  .addQuery('moving', { with: ['position', 'velocity'], mutates: ['position'] })
  .setProcess(({ queries, dt }) => {
    // Physics logic
  });

world.addSystem('rendering')
  .addQuery('visible', { with: ['position', 'sprite'] })
  .setProcess(({ queries }) => {
    // Rendering logic
  });
```

## Application Registration Modules

Use `SystemRegistrarOf<W>` when a module only needs to register systems against
an application's final built world:

```typescript
import type { SystemRegistrarOf } from 'ecspresso';

type GameSystems = SystemRegistrarOf<typeof game>;

export function registerMovement(systems: GameSystems): void {
  systems.addSystem('movement')
    .addQuery('moving', { with: ['position', 'velocity'], mutates: ['position'] })
    .setProcess(({ queries, dt }) => {
      queries.moving.forEach(entity => {
        entity.components.position.x += entity.components.velocity.x * dt;
      });
    });
}

registerMovement(game);
```

The full world structurally satisfies this narrow type. When several
application systems share defaults, create a registrar with snapshotted
defaults:

```typescript
const gameplaySystems = game.systemScope({
  inScreens: ['playing'],
  phase: 'update',
});

registerMovement(gameplaySystems);
registerCombat(gameplaySystems);
```

`systemScope()` snapshots its defaults, including copies of screen arrays.
Direct `game.addSystem()` calls and separate registrars are unaffected.
Per-system fluent calls override captured defaults; `.inScreens([])` clears an
inherited screen gate.

The registrar exposes only `addSystem()`. Pass the full world separately for
reactive queries, resources, entities, navigation, or other initialization.
This keeps application organization distinct from reusable plugin identity and
lifecycle.

## Migrating system writes

System query results are readonly by default. Use the inferred builder
signatures and keep reusable declarations literal with `createQueryDefinition`
or `as const`. Widened arrays and conditional keys cannot prove which writes
will be marked. Give each query and singleton a distinct name. Copy a result
array before sorting it. The world reuses its arrays and reads them again
after the callback to publish changes.

| Access | Write contract | Change marks |
|---|---|---|
| Required value in `mutates` | Writable, including nested data and helper calls | Every matched entity, including no-ops and partial writes on throw |
| Other required, optional or incidental value | Readonly through the query, including nested records and arrays | None from reading |
| `setProcessEach` | Same declarations, one entity at a time | Each visited entity, including one that throws. Return `false` only to assert no write |
| `ecs.mutateComponent` | Select a present component by ID | One mark even on a no-op or exception |
| `ecs.commands.mutateComponent` | Same mutation deferred to playback | On playback, including a partial write before an error |
| Raw world reads, shared aliases and methods | Explicit write intent required | Use `mutateComponent` or call `markChanged` yourself |

For example, migrate a conditional nested write by checking the condition
before requesting mutable access. This leaves other entities unmarked.

```typescript
function advance(box: { nested: { x: number } }) {
  box.nested.x++;
}

world.addSystem('advance-selected')
  .setProcessEach({ with: ['box', 'selected'] }, ({ entity, ecs }) => {
    if (entity.components.selected) ecs.mutateComponent(entity.id, 'box', advance);
  });
```

These are TypeScript access rules. Objects retain their identity. A mutating
method, a retained alias, or a helper accepting a structurally compatible
object can bypass readonly properties. Use the same explicit write paths for
those calls. For raw manual writes that may throw, publish in `finally`.
A disabled system does no work. A batch callback that returns early still
publishes declared marks, so gate paused batches with a group.

## Single-Query Shorthand: `setProcessEach`

For the common case of one query iterated entity-by-entity, `setProcessEach` collapses the query definition, callback wiring, and outer `for…of` into a single chain step:

```typescript
world.addSystem('movement')
  .setProcessEach({ with: ['position', 'velocity'], mutates: ['position'] }, ({ entity, dt }) => {
    entity.components.position.x += entity.components.velocity.x * dt;
    entity.components.position.y += entity.components.velocity.y * dt;
  });
```

The callback receives `{ entity, dt, ecs }`, plus `resources` when `.withResources()` is chained:

```typescript
world.addSystem('bounce')
  .withResources(['bounds'])
  .setProcessEach(
    { with: ['position', 'velocity', 'radius'] },
    ({ entity, dt, resources: { bounds } }) => { /* ... */ },
  );
```

`setProcessEach` is valid only on a builder with zero prior queries or process function — TypeScript narrows `this` to `never` otherwise, and a runtime guard throws for untyped callers. For multi-query systems, keep using `addQuery` + `setProcess`.

The inline query definition accepts the full query shape (`with`, `without`, `optional`, `changed`, `parentHas`). Phase / priority / group / lifecycle chains still compose around it.

## Extracted System Callbacks

Use `SystemProcessFn`, `SystemLifecycleFn`, and `SystemDetachFn` when system
callbacks are extracted into named helpers:

```typescript
import { createQueryDefinition } from 'ecspresso';
import type {
  ConfigOf,
  SystemDetachFn,
  SystemLifecycleFn,
  SystemProcessFn,
} from 'ecspresso';

type GameConfig = ConfigOf<typeof game>;
const moving = createQueryDefinition({
  with: ['position', 'velocity'],
  mutates: ['position'],
});
type MovementQueries = { moving: typeof moving };

const processMovement: SystemProcessFn<GameConfig, MovementQueries> = function processMovement({ queries, dt }) {
  queries.moving.forEach(entity => {
    entity.components.position.x += entity.components.velocity.x * dt;
  });
};

const initializeMovement: SystemLifecycleFn<GameConfig> = function initializeMovement(ecs) {
  ecs.updateResource('systemStatus', current => ({
    ...current,
    movementReady: true,
  }));
};

const detachMovement: SystemDetachFn<GameConfig> = function detachMovement(_ecs, _cleanup) {
  console.log('Movement system detached');
};

game.addSystem('movement')
  .addQuery('moving', moving)
  .setOnInitialize(initializeMovement)
  .setOnDetach(detachMovement)
  .setProcess(processMovement);
```

### Keep Processing Dependencies Explicit

Use the `ecs`, `queries`, and `resources` supplied to a system callback. Avoid
importing the application's built world into processing modules to access
components, commands, assets, resources, or screens. Singleton reach-through
hides dependencies and ties otherwise reusable logic to one world instance.

Pass the callback's `ecs` into extracted helpers:

```typescript
type Game = typeof game;

function removeExpiredProjectile(ecs: Game, entityId: number): void {
  ecs.commands.removeEntity(entityId);
}

game.addSystem('projectile-expiry')
  .addQuery('projectiles', { with: ['projectile'] })
  .setProcess(({ ecs, queries }) => {
    queries.projectiles
      .filter(entity => entity.components.projectile.expired)
      .forEach(entity => removeExpiredProjectile(ecs, entity.id));
  });
```

Use `.withResources()` for declared resource dependencies and named queries for
entity dependencies. Injected resource values are refreshed before each process
call, while the containing `resources` object is reused. Direct instance methods
remain appropriate in composition and bootstrap code where the built world
itself is intentionally the subject.

## System Phases

Systems are organized into named execution phases that run in a fixed order:

```
preUpdate → fixedUpdate → update → postUpdate → render
```

Each phase's command buffer is played back before the next phase begins, so entities spawned in `preUpdate` are visible to `fixedUpdate`, and so on. Systems without `.inPhase()` default to `update`.

```typescript
world.addSystem('input')
  .inPhase('preUpdate')
  .setProcess(({ queries, dt, ecs }) => { /* Read input, update timers */ });

world.addSystem('physics')
  .inPhase('fixedUpdate')
  .setProcess(({ queries, dt, ecs }) => {
    // dt is always fixedDt here (e.g. 1/60)
    // Runs 0..N times per frame based on accumulated time
  });

world.addSystem('gameplay')
  .inPhase('update')  // default phase
  .setProcess(({ queries, dt, ecs }) => { /* Game logic, AI */ });

world.addSystem('transform-sync')
  .inPhase('postUpdate')
  .setProcess(({ queries, dt, ecs }) => { /* Transform propagation */ });

world.addSystem('renderer')
  .inPhase('render')
  .setProcess(({ queries, dt, ecs }) => { /* Visual output */ });
```

### Fixed Timestep

The `fixedUpdate` phase uses a time accumulator for deterministic simulation. A spiral-of-death cap (8 steps) prevents runaway accumulation.

`ecs.currentTick` counts completed outer updates. `ecs.completedFixedSteps`
starts at zero per world and advances after each fixed step and its command
playback. All systems in a step see the previous count. A frame can complete
zero or several steps. Disabled groups do not pause the world counter.
Discarded time and interrupted steps do not count.

```typescript
const world = ECSpresso.create()
  .withComponentTypes<Components>()
  .withEventTypes<Events>()
  .withResourceTypes<Resources>()
  .withFixedTimestep(1 / 60)  // 60Hz physics (default)
  .build();
```

### Interpolation

Use `ecs.interpolationAlpha` (0..1) in the render phase to smooth between fixed steps.

### Runtime Phase Changes

Move systems between phases at runtime with `world.updateSystemPhase('debug-overlay', 'render')`.

## System Priority

Within each phase, explicit dependencies take precedence. Eligible systems
execute in priority order (higher numbers first), with registration order
breaking ties:

```typescript
world.addSystem('physics')
  .inPhase('fixedUpdate')
  .setPriority(100) // Runs first within fixedUpdate
  .setProcess(() => { /* physics */ });

world.addSystem('constraints')
  .inPhase('fixedUpdate')
  .setPriority(50)  // Runs second within fixedUpdate
  .setProcess(() => { /* constraints */ });
```

## Controlling application systems

String controls use the labels contributed by plugins when the world is
built. If there are no declared labels, string controls stay open. The same
rule applies independently to groups and [reactive queries](queries.md#reactive-queries).
Registering a system later cannot change the type of an existing world alias.

Use a reference when a system needs to be controlled from another module or
from a callback. Register the original value once per world.

```typescript
import ECSpresso, { defineSystemGroupRef, defineSystemRef } from 'ecspresso';
import { createTimerPlugin } from 'ecspresso/plugins/scripting/timers';

const combat = defineSystemRef('combat');
const gameplay = defineSystemGroupRef('gameplay');
const world = ECSpresso.create()
  .withPlugin(createTimerPlugin<'wave'>({ systemGroup: gameplay }))
  .build();

world.addSystem(combat).inGroup(gameplay).setProcess(runCombat);
world.updateSystemPhase(combat, 'postUpdate');
world.updateSystemPriority(combat, 50);
world.disableSystemGroup(gameplay); // Pauses combat and the timer plugin
world.enableSystemGroup(gameplay);
world.removeSystem(combat);
```

`addSystem(combat)` takes its label from `combat.name`. To keep a different
label, use `addSystem('local-label').withRef(combat)`. The same reference works
for ordering and controls. A fresh reference with the same name has a distinct
identity. Updating or removing an unbound reference returns `false`.
Use unique labels if you also control systems by string. A string selects
the first registered system with that label, including labels from references.

**Migrating callbacks.** An inferred callback's `ecs` now checks the same
control names as its world. If `ecs.updateSystemPhase('combat', 'postUpdate')`
stops compiling, change both the registration and the call to use `combat`
as above. Checked plugin strings such as `'timer-update'` still work. For an
extracted callback, pass `typeof world` as the final world type parameter
when you need its checked names, for example
`SystemLifecycleFn<ConfigOf<typeof world>, typeof world>`.
In builder resource factories and screen definitions, TypeScript sees names
from plugins added earlier in the chain. Add those plugins before the callback
or share a reference.

## Explicit Processing Order

Create references with `defineSystemRef` from `ecspresso`, bind a producer with
`addSystem(ref)` or `.withRef(ref)`, and declare consumers with `.before(...refs)`
or `.after(...refs)`. Calls accumulate and accept multiple tokens. A system
binds one token. Import that original frozen value wherever it is needed.

```typescript
import { defineSystemRef } from 'ecspresso';

export const movement = defineSystemRef('game.movement');

world.addSystem('private-movement-label')
  .withRef(movement)
  .setProcess(moveEntities);

world.addSystem('collision')
  .after(movement)
  .setProcess(checkCollisions);
```

The scheduler retains fixed phase order. Within each phase it chooses an
eligible system by descending priority, then registration order. Explicit edges
override priority. Without edges, existing priority order is preserved.
Compatible cross-phase edges are accepted; an edge requiring a later phase to
precede an earlier phase throws. Fixed-update dependencies do not guarantee a
fixed step runs on every frame.

Pending builders are collected before validation, so forward references work.
`initialize()` and `update()` reject missing tokens, duplicate bindings,
self-dependencies and cycles before processing. Diagnostics identify system
labels, reference names or conflicting phases. TypeScript rejects strings and
fabricated token objects; runtime validation also rejects unrecognized tokens.
An invalid registration blocks updates until the graph is repaired, for example
by registering the missing producer or removing the invalid consumer.

`removeSystem()` validates before detach: remove consumers before a referenced
producer. `updateSystemPhase()` validates before committing the phase change.
Rejected removal or phase changes preserve the existing schedule and callbacks.
Each update pins all phase schedules, including repeated fixed steps. Successful
priority/phase changes and registrations finalized during processing apply on
the next update; removed systems receive no further entry callbacks or processing invocations.
An already-running user callback completes normally. Terminal world disposal
bypasses scheduling validation so even invalid graphs can release their systems.

Ordering affects processing only. It does not order plugin installation,
initialization, event delivery or cleanup, activate skipped producers, or flush
commands. Structural commands still play back after each phase or fixed step:
a same-phase consumer ordered after a spawning producer does not yet see that
producer's deferred spawn. Direct mutations remain visible according to the
existing mutation/change-tracking contract.

Built-in configurable processing plugins export references from their existing
package subpaths and accept `before` / `after` options for their documented
primary system. See [the processing-reference catalog](built-in-plugins.md#processing-references).

```typescript
import { timerSystems } from 'ecspresso/plugins/scripting/timers';
import { createCoroutinePlugin, coroutineSystems } from 'ecspresso/plugins/scripting/coroutine';

const coroutines = createCoroutinePlugin({
  phase: 'preUpdate',
  after: [timerSystems.update],
});

world.addSystem('ai').inPhase('preUpdate')
  .after(coroutineSystems.update)
  .setProcess(planMovement);
```

## System Groups

Organize systems into groups that can be enabled/disabled at runtime:

```typescript
world.addSystem('renderSprites')
  .inGroup('rendering')
  .addQuery('sprites', { with: ['position', 'sprite'] })
  .setProcess(({ queries }) => { /* ... */ });

world.addSystem('renderParticles')
  .inGroup('rendering')
  .inGroup('effects')  // Systems can belong to multiple groups
  .setProcess(() => { /* ... */ });

world.disableSystemGroup('rendering');              // All rendering systems skip
world.enableSystemGroup('rendering');               // Resume rendering
world.isSystemGroupEnabled('rendering');            // true/false
world.getSystemsInGroup('rendering');               // ['renderSprites', 'renderParticles']

// If a system belongs to multiple groups, disabling ANY group skips the system
```

All four controls also accept a shared `SystemGroupRef`. A string group and
a reference with the same display name are independent. Each world tracks
its own enabled state. `getSystemsInGroup` returns the registered labels, and
diagnostics display the reference names.

Screen gating and group disabling solve different problems. `.inScreens()`
controls a system according to the current screen. Groups coordinate systems
that may come from several plugins or phases, such as gameplay clocks that must
all freeze during pause. Pushing an overlay does not disable groups
automatically; wire that policy through screen enter/resume hooks.

## System Lifecycle

Systems can have initialization, cleanup, and post-update hooks:

```typescript
world.addSystem('gameSystem')
  .setOnInitialize(async (ecs) => {
    console.log('System starting...');
  })
  .setOnDetach((ecs, cleanup) => {
    console.log('System shutting down...');
    // cleanup.requestDisposal(); // if this hook must initiate world teardown
  });

await world.initialize();
```

`onDetach` may be asynchronous. Removing one system starts its detach hook
and logs a rejected promise; `await world.dispose()` detaches every registered
system and every still-pending builder, without initializing pending builders,
and waits for all asynchronous detach hooks before it resolves. System event
handlers are also removed as part of detachment. A detach hook that needs to
initiate world teardown calls its `CleanupControl.requestDisposal()` argument;
external callers continue to await `world.dispose()` for complete cleanup and
failure reporting.

Systems that only declare event handlers are still attached and receive events
whenever their live group, screen, and asset gates allow it; see
[Events](./events.md).

### Entity Enter Callbacks

Register a callback that fires when an entity first matches a query:

```typescript
world.addSystem('onSpawn')
  .addQuery('enemies', { with: ['enemy', 'health'] })
  .setOnEntityEnter('enemies', ({ entity, ecs }) => {
    console.log(`Enemy ${entity.id} entered query`);
  })
  .setProcess(({ queries }) => { /* ... */ });
```

### Post-Update Hooks

Register callbacks that run between the `postUpdate` and `render` phases:

```typescript
// Returns unsubscribe function; multiple hooks run in registration order
const unsubscribe = world.onPostUpdate(({ ecs, dt }) => {
  console.log(`Frame completed in ${dt}s`);
});

unsubscribe();
```

## Keeping a domain step in one place

Run `bun examples/conveyor/direct.ts` from the repository root. The
[conveyor](https://github.com/DeeGeeGames/ecspresso/blob/master/examples/conveyor/conveyor.ts) accepts a parcel, advances
the belt and counts deliveries in one function. A stopped belt returns
before accepting anything. The first parcel moves on its first step and
reaches position three on step three. At eight steps per second the example
feeds two half steps and a three-step frame. It checks all four intermediate
states against direct calls, including deliveries A then B, even after
removing the display. Disabling the gameplay group skips a cycle of the
script while the world clock advances. Enabling it resumes on a world step.

Keep an ordered collection as ordinary data in a resource when a single
operation owns its invariants. An application can then call the same function
in a headless runner and in one system. This avoids rebuilding arrays from
queries, reconciling replacements and repeating the order of operations in
a second schedule. Add entities for views with separate lifetimes or objects
other queries must find. Add systems for independent gates or phases. Here
`systemScope` gives both systems the fixed phase and `.after(advanceBelt)`
puts the optional display after the simulation even if priorities change.

A synchronous event can run a handler before the publisher returns.
An immediate spawn can appear in a later system's query that step.
A command-buffer spawn becomes visible after that step's playback, including
to the next step of the same frame. These boundaries matter when splitting
a function across systems.

The example warms each path and times 100,000 steps without initialization,
rendering or comparison work. It reports direct calls, scheduled steps with
an empty display query and scheduled steps with a display write. Compare
the full paths across repeated runs. Their difference includes scheduling,
resource injection, queries, change tracking and runtime noise.

## Replaying the conveyor

Run `bun examples/conveyor/replay.ts`. The example validates version 1,
the seed and every input before starting a fresh world. It resets the
injected lane generator and uses `completedFixedSteps` inside the fixed
system to read inputs 0, 1, 2 and 3. The last three share one outer
`currentTick` in the grouped run. A schedule that asks for twelve steps
at once reports eight completed. Each run awaits disposal even on failure.

The single-step and grouped traces agree. Increasing only the second
advance prints `First difference` at index 1 with seed 42. A should be
at position two but has already been delivered. Both runs finish with
deliveries A and B. Sampling only at frame boundaries would miss this.

The comparison captures parcel IDs, positions, lanes and ordered deliveries
immediately after the domain operation, before command playback. It excludes
ECS handles, the display, pending commands and the generator's internal
state. Extend that projection when comparing other effects. External input,
randomness, frame callbacks or asynchronous work that changes simulation
state must also be controlled for a reproducible replay.
