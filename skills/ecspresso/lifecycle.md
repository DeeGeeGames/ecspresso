# Screens and lifecycle

Read this reference when changing navigation, pause behavior, screen-owned
entities, or plugin cleanup.

## Screen hooks and ownership

```typescript
ecs.onScreenEnter('playing', ({ config, ecs }) => { ... });
ecs.onScreenExit('playing', ({ ecs }) => { ... });
const off = ecs.onScreenEnter('title', () => { ... });
off();
```

Prefer screen hooks over subscribing to a generic screen event and filtering it
manually. Use ECSpresso screens as authoritative navigation state when a view
affects active systems, input routing, or back navigation.

A renderer adapter may cache view objects and own presentation-only state such
as focus targets and transitions. It should not maintain a second navigation
stack or bypass `setScreen`, `pushScreen`, and `popScreen`.

## Screen state subscriptions

Observe current screen/state through `onResourceChange('$screen', ...)`.
Subscriptions can be registered before or after `initialize()`; the first
resource value establishes a baseline without an initialization notification.

```typescript
const offState = ecs.onResourceChange('$screen', (screen, previous) => {
  renderState(screen.current, screen.state, previous.state);
});

await ecs.initialize();
await ecs.setScreen('playing', {});
ecs.updateScreenState('playing', current => ({ score: current.score + 1 }));
ecs.update(0); // A running game loop normally flushes this via ecs.update(dt).
offState(); // Unsubscribe when the observer is no longer needed.
```

Screen transitions and state replacements notify after render systems at the
end of the next `update()`. Multiple changes between flushes are batched; use
lifecycle hooks when every transition matters. Observation is shallow:
`updateScreenState` replaces state and is observable, while directly mutating a
field on `getScreenState()` is not. Snapshots retain nested references, so
replace nested objects when a callback needs their previous contents.

## Pause and overlays

Pushing an overlay changes the current screen, so systems gated with
`.inScreens(['playing'])` stop. It does not pause unrelated systems or globally
installed plugins. Disable the shared simulation groups that must freeze while
leaving input and overlay navigation active.

```typescript
const GAMEPLAY_CLOCK_GROUPS = ['timers', 'tweens', 'coroutines'] as const;

function pauseGameplay(ecs: typeof game): void {
  GAMEPLAY_CLOCK_GROUPS.forEach(group => ecs.disableSystemGroup(group));
}

function resumeGameplay(ecs: typeof game): void {
  GAMEPLAY_CLOCK_GROUPS.forEach(group => ecs.enableSystemGroup(group));
}

game.onScreenEnter('pause', ({ ecs }) => pauseGameplay(ecs));
game.onScreenEnter('playing', ({ ecs }) => resumeGameplay(ecs));
game.onScreenResume('playing', ({ ecs }) => resumeGameplay(ecs));
```

Screen stacks preserve underlying screen state; they do not imply a global
simulation-clock pause.

## Screen-scoped entities

```typescript
ecs.spawn({ enemy: { hp: 10 } }, { scope: 'playing' });
```

`spawnChild`, `commands.spawn`, and `commands.spawnChild` also accept a scope.
Entities are removed automatically when their scope exits.

Inside the process tick of a system with `.inScreens([X])`, unscoped direct and
command-buffer spawns inherit the active screen:

```typescript
world.addSystem('wave-spawner')
  .inScreens(['playing'])
  .setProcess(({ ecs }) => {
    ecs.commands.spawn({ enemy: { hp: 10 } });
  });
```

Explicit scope values override the hint. Use `{ scope: null }` for an entity
that must outlive the screen. Auto-scoping does not apply to initialization or
detach hooks, handlers fired outside a system tick, direct calls from main code,
or systems with only `excludeScreens`.

Prefer command-buffer structural changes during query processing. Direct
spawning is supported and receives the same scope hint, but it becomes visible
to later systems immediately rather than at the next phase boundary.

## Plugin cleanup

Register long-lived subscriptions and external listeners with `onCleanup`:

```typescript
definePlugin('legend').install((world, onCleanup) => {
  onCleanup(world.onScreenEnter('title', () => { ... }));
  const onKey = (event: KeyboardEvent) => handleKey(event);
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));
});
```

Cleanup runs in reverse registration order when uninstalling the plugin or
disposing the world. Cleanup functions may return promises. `await ecs.dispose()`
waits for them and for system/resource teardown. Use
`await ecs.uninstallPlugin(id)` for one installation. This detaches owned
registrations and waits for cleanup before retry. See [plugin authoring](plugin-authoring.md)
for dependency checks, borrowed resources and failed installation rollback.
Plugin cleanup, system detach, and
resource disposal callbacks receive a `CleanupControl`. Call
`cleanup.requestDisposal()` if a callback must initiate owner teardown; the
request is non-blocking so it cannot wait on itself, including after an async
suspension. External `await ecs.dispose()` calls remain pending until the
complete teardown barrier resolves and receive its failures. Pending system
builders are detached without initialization, and their asynchronous
`onDetach` callbacks are awaited.
