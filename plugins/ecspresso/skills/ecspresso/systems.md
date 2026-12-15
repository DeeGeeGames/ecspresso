# Systems

Systems use a fluent builder API. They are automatically registered — no explicit termination call needed.

### Application registration scopes

Use a narrow registrar for modules that only add systems:

```typescript
import type { SystemRegistrarOf } from 'ecspresso';

type GameSystems = SystemRegistrarOf<typeof ecs>;

function registerMovement(systems: GameSystems): void {
  systems.addSystem('movement')
    .addQuery('moving', {
      with: ['position', 'velocity'],
      mutates: ['position'],
    })
    .setProcess(() => { /* ... */ });
}

// For unscoped registration, use registerMovement(ecs) instead of the scoped call below.

const gameplaySystems = ecs.systemScope({
  inScreens: ['playing'],
});
registerMovement(gameplaySystems);
```

The full world and a scoped registrar both satisfy `SystemRegistrarOf<W>`.
`systemScope()` captures copied defaults for later `addSystem()` calls;
per-system fluent calls override them. The registrar exposes only
`addSystem()`. Keep reactive queries and other non-system setup as explicit
full-world dependencies.

### Process Callback Signature

**The callback receives a single destructured context object**, not positional arguments:

```typescript
ecs.addSystem('movement')
  .addQuery('moving', {
    with: ['position', 'velocity'],
    mutates: ['position'],
  })
  .setProcess(({ queries, dt, ecs }) => {
    for (const entity of queries.moving) {
      entity.components.position.x += entity.components.velocity.x * dt;
      entity.components.position.y += entity.components.velocity.y * dt;
    }
  });
```

Context fields: `{ queries, dt, ecs }`. When `.withResources()` is used, `resources` is also available:

```typescript
ecs.addSystem('scoring')
  .withResources(['score', 'config'])
  .setProcess(({ resources: { score, config } }) => {
    // values are refreshed before each call; the resources object is reused
  });
```

Treat the callback's `ecs`, `queries`, and declared `resources` as the system's
dependencies. Do not import the application's built world into a system module
just to reach resources, components, commands, assets, or screen methods. Pass
`ecs` into extracted helpers instead:

```typescript
type Game = typeof ecs;

function completeLevel(world: Game): void {
  world.setScreen('results', {});
}

ecs.addSystem('level-completion')
  .setProcess(({ ecs: world }) => {
    if (isLevelComplete(world)) completeLevel(world);
  });
```

The built world may still be the composition root used to register systems.
The problem is singleton reach-through from processing code, which hides
dependencies and makes systems harder to reuse and test.

### Single-Query Shorthand: `setProcessEach`

For single-query, per-entity iteration — the most common case — use `setProcessEach` to inline the query and the callback in one step. Callback context is `{ entity, dt, ecs }` plus `resources` when declared:

```typescript
ecs.addSystem('movement')
  .setProcessEach(
    { with: ['position', 'velocity'], mutates: ['position'] },
    ({ entity, dt }) => {
      entity.components.position.x += entity.components.velocity.x * dt;
      entity.components.position.y += entity.components.velocity.y * dt;
    },
  );

ecs.addSystem('bounce')
  .withResources(['bounds'])
  .setProcessEach(
    { with: ['position', 'velocity', 'radius'], mutates: ['velocity'] },
    ({ entity, dt, resources: { bounds } }) => { /* ... */ },
  );
```

`setProcessEach` accepts the full query shape (`with`, `without`, `optional`, `changed`, `parentHas`, `mutates`). It's valid only on a builder with no prior `addQuery` / `setProcess` / `setProcessEach` call — TypeScript blocks the misuse and a runtime guard backs it up. For multi-query systems, keep using `addQuery` + `setProcess`.

When the query declares `mutates`, the callback may `return false` to skip the
auto-mark for a specific entity. It does not undo mutations already performed;
return `false` only when no declared component changed. Returning `true`,
`undefined`, or any other value stamps all components listed in `mutates`.
Example:

```typescript
ecs.addSystem('propagate-transforms')
  .setProcessEach(
    { with: ['localTransform', 'worldTransform'], mutates: ['worldTransform'] },
    ({ entity }) => {
      // copyTransform returns true iff the destination actually changed
      return copyTransform(entity.components.localTransform, entity.components.worldTransform);
    },
  );
```

### Query Definitions

```typescript
.addQuery('name', {
  with: ['comp1', 'comp2'],       // required components (guaranteed on entity)
  without: ['comp3'],             // exclude entities with these
  changed: ['comp1'],             // marked since this system last ran
  optional: ['comp4'],            // included if present, not guaranteed
  parentHas: ['parentComp'],      // filter by parent's components
  mutates: ['comp1'],             // auto-markChanged these on every iterated entity
})
```

Entities in query results have their `with` components guaranteed on `entity.components`. Other components on the entity are `Partial`.

### Reading system declarations

| Declaration | Reasoning use |
|---|---|
| `with`, `optional`, `changed` | Component values the query may consume |
| `without`, `parentHas` | Membership and hierarchy dependencies |
| `mutates` | Writes to required components and automatic change publication |
| Phase and priority | When other systems can observe effects |
| `.withResources(...)` | Shared-state access; it does not distinguish reads from writes |
| Event handlers and publication | Synchronous behavior propagation outside query flow |
| Screens, groups, and assets | Conditions under which processing runs |

These declarations narrow inspection but are not a complete dependency graph.
System query data is readonly by default. Methods, aliases and direct world
access can still write. Inspect helpers and publish those writes explicitly.

[Explicit processing constraints](api-reference.md#explicit-system-processing-order)
override priority. Eligible systems run by descending priority, then registration
order. Component mutations and
synchronous event handlers can affect later systems immediately. Structural
commands play back FIFO between phases, so their effects become visible after
that boundary. Screens, groups, and required assets can prevent a correctly
ordered system from running at all.

### Declaring writes

Required components in `mutates` are writable. Batch queries mark every match,
even on early return or exception. For selective writes use `ecs.mutateComponent`
on the chosen entities. Calling `markChanged` alone cannot make readonly query
data writable. See [change tracking](change-tracking.md) for optional values,
raw aliases, precise marking and migration.

### Singleton Queries

`addSingleton(name, definition)` is a named query that yields a single `FilteredEntity | undefined` instead of an array. Definition shape is identical to `addQuery`; the result surfaces on `queries[name]` alongside regular queries.

```typescript
ecs.addSystem('hud')
  .addSingleton('flagship', {
    with: ['commandVessel', 'kinematic'],
    mutates: [],
  })
  .addQuery('ships', { with: ['ship'], mutates: [] })
  .setProcess(({ queries }) => {
    if (!queries.flagship) return;            // FilteredEntity | undefined
    const { kinematic } = queries.flagship.components;
    for (const ship of queries.ships) { /* ... */ }
  });
```

When multiple entities match, the first is returned (no error). Use the instance-level `ecs.getSingleton(...)` / `ecs.tryGetSingleton(...)` if you need strict enforcement. A singleton-only system is skipped when the singleton is absent unless `.runWhenEmpty()` is set, matching regular query gating.

### System Builder Chain

```typescript
ecs.addSystem('label')
  .addQuery('movers', { with: ['position'], mutates: [] })     // named read-only query (array result)
  .addSingleton('leader', { with: ['leader'], mutates: [] }) // named read-only singleton
  .withResources(['key1', 'key2'])           // declare resource dependencies
  .inPhase('fixedUpdate')                    // default: 'update'
  .setPriority(100)                          // higher runs first among eligible systems
  .inGroup('groupName')                      // can call multiple times
  .inScreens(['gameplay'])                   // only run in these screens; spawns inside process auto-scope to current screen
  .excludeScreens(['pause'])                 // skip in these screens
  .requiresAssets(['texture1'])              // skip until assets loaded
  .runWhenEmpty()                            // run even with 0 matching entities
  .setOnEntityEnter('movers', ({ entity, ecs }) => { ... })
  .setOnInitialize(async (ecs) => { ... })   // awaited during initialize(); late async hooks are tracked until disposal
  .setOnDetach((ecs, cleanup) => { ... })    // cleanup.requestDisposal() can initiate teardown
  .setEventHandlers({
    playerDied: ({ data, ecs }) => { ... },  // live group/screen/asset gates; auto-subscribed
  })
  .setProcess(({ queries, dt, ecs }) => { ... });
```

Use the callback signature for the specific method. For example, processing
receives one context object while a detach hook receives the world and cleanup
control separately.
