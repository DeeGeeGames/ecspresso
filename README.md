# ECSpresso

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/ecspresso-master-dark-transparent.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/brand/ecspresso-master-light-transparent.svg">
  <img src="./assets/brand/ecspresso-master-light-transparent.svg" alt="ECSpresso logo: a coffee cup with ECS in the steam and the preso wordmark" width="360">
</picture>

*(pronounced "ex-presso")*

A type-safe, modular, and extensible Entity Component System (ECS) framework for TypeScript and JavaScript.

See [CHANGELOG.md](./CHANGELOG.md) for recent changes, including breaking changes.

## Features

- **Type-Safe**: Full TypeScript support with component, event, and resource type inference
- **Modular**: Reusable plugins plus narrow, type-safe application system registration
- **Developer-Friendly**: Clean, fluent API with method chaining
- **Event-Driven**: Integrated event system for decoupled communication
- **Resource Management**: Global state management with lazy loading
- **Asset Management**: Eager/lazy asset loading with groups and progress tracking
- **Screen Management**: Game state/screen transitions with overlay support
- **Entity Hierarchy**: Parent-child relationships with traversal and cascade deletion
- **Query System**: Powerful entity filtering with helper type utilities
- **System Phases**: Named execution phases with fixed-timestep simulation
- **Change Detection**: Per-system monotonic sequence change tracking with `changed` query filters
- **Reactive Queries**: Enter/exit callbacks when entities match or unmatch queries
- **Command Buffer**: Deferred structural changes for safe entity/component operations during systems

## Installation

```sh
npm install ecspresso
```

ECSpresso supports stable desktop Chrome releases from the preceding 18 months,
Edge 145+, Firefox 144+, Safari 26.2+, **Node.js 26+** and Bun 1.2.20+.
No Map polyfill is needed. To see the oldest supported Chrome milestone,
read the last line of the [Browserslist](https://github.com/browserslist/browserslist)
query below. The [maintainer guide](https://github.com/DeeGeeGames/ecspresso/blob/master/docs/maintainer-workflow.md#chrome-compatibility)
explains the CI checks and how to refresh the release data.

```sh
npx browserslist@latest 'last 1.5 years and Chrome >= 1'
```

## Quick Start

```typescript
import ECSpresso from 'ecspresso';

// 1. Define your component types
interface Components {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
  health: { value: number };
}

// 2. Create a world using the builder — types are inferred automatically
const world = ECSpresso.create()
  .withComponentTypes<Components>()
  .build();

// 3. Add a movement system
world.addSystem('movement')
  .setProcessEach({ with: ['position', 'velocity'], mutates: ['position'] }, ({ entity, dt }) => {
    entity.components.position.x += entity.components.velocity.x * dt;
    entity.components.position.y += entity.components.velocity.y * dt;
  });

// 4. Create entities
const player = world.spawn({
  position: { x: 0, y: 0 },
  velocity: { x: 10, y: 5 },
  health: { value: 100 }
});

// 5. Run the game loop
world.update(1/60);
```

## Documentation

- [Getting Started](./docs/getting-started.md)
- [Choosing how much ECSpresso to use](./docs/architecture.md) — from standalone utilities to interacting plugins
- [Core Concepts](./docs/core-concepts.md) — entities, components, systems, resources
- [Systems](./docs/systems.md) — phases, priority, groups, lifecycle
- [Queries](./docs/queries.md) — type utilities, reactive queries
- [Events](./docs/events.md) — pub/sub, built-in events
- [Entity Hierarchy](./docs/hierarchy.md) — parent-child, traversal, cascade deletion
- [Change Detection](./docs/change-detection.md) — marking, sequence timing
- [Command Buffer](./docs/command-buffer.md) — deferred structural changes
- [Plugins](./docs/plugins.md) — reusable features, requirements, cleanup
- [Asset Management](./docs/assets.md) — loading, groups, progress
- [Screen Management](./docs/screens.md) — transitions, scoped systems, overlays
- [Built-in Plugins](./docs/built-in-plugins.md) — input, timers, physics, rendering
- [Type Safety](./docs/type-safety.md) — type threading, error handling
- [Performance](./docs/performance.md) — optimization tips

## AI coding assistant skills

The ECSpresso coding assistant plugin includes two skills for applications.

- [`ecspresso`](./skills/ecspresso/SKILL.md) helps build and change features
  using the library's APIs and built-in plugins.
- [`ecspresso-audit`](./skills/ecspresso-audit/SKILL.md) evaluates how well the
  framework fits an application. Ask which workarounds the installed release
  can replace, whether a plugin would help, or how to compare two approaches.

Install both through the same marketplace entry.

```
/plugin marketplace add DeeGeeGames/ecspresso
/plugin install ecspresso@ecspresso
```

Plugin and marketplace metadata are
in [`.claude-plugin/`](./.claude-plugin/) and
[`.codex-plugin/`](./.codex-plugin/). ECSpresso repository contributors should
instead follow [`AGENTS.md`](./AGENTS.md),
[`docs/maintainer-workflow.md`](./docs/maintainer-workflow.md), and the
repository-local `ecspresso-maintainer` skill.

## Brand assets

The [brand pack](./assets/brand/) includes the full logo, the cup with ECS steam,
and the cup icon in SVG and PNG formats, with light, dark, and transparent
versions. See the [brand notes](./assets/brand/BRAND.md) for palettes and usage
details, or the [contact sheet](./assets/brand/contact-sheet.png) to preview all
marks.

## License

MIT
