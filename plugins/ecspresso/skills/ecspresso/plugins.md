# ECSpresso Plugins

For reusable features and provider requirements see [plugin authoring](plugin-authoring.md).
For application registration see [systems](systems.md#application-registration-scopes).

## Using Plugins

```typescript
const ecs = ECSpresso.create()
  .withPlugin(physicsPlugin)
  .withPlugin(renderPlugin)
  .build();
```

Types from plugins merge automatically. Conflicting types (same key, different shape) produce compile errors.

## Built-in Plugins

All are created via factory functions (for example,
`createInputPlugin(options)`). Most system-based plugins accept a `phase`
option for their primary system; inspect the installed version's option type
when a plugin registers multiple systems or is event-driven.

| Plugin | Import Path | Default Phase | Description |
|--------|-------------|---------------|-------------|
| Input | `ecspresso/plugins/input/input` | `preUpdate` | [Frame, fixed and virtual input](plugin-options.md#input-delivery) and [input ownership](recipes.md#input-ownership) |
| Selection | `ecspresso/plugins/input/selection` | `preUpdate + render` | Pointer-driven click and box selection with renderer-aware visual feedback |
| Timers | `ecspresso/plugins/scripting/timers` | `preUpdate` | Named timers, completion flags and callbacks. [Details](plugin-options.md#timer-slots) |
| Coroutine | `ecspresso/plugins/scripting/coroutine` | `update` | Generator-based coroutines for sequenced logic |
| State Machine | `ecspresso/plugins/scripting/state-machine` | `update` | Per-entity finite state machines |
| Tween | `ecspresso/plugins/scripting/tween` | `update` | Declarative property animation with easing, sequences, loops |
| Physics2D | `ecspresso/plugins/physics/physics2D` | `fixedUpdate` | ECS-native 2D arcade physics |
| Steering | `ecspresso/plugins/physics/steering` | `update` | Move-to-target behavior with arrival detection |
| Transform | `ecspresso/plugins/spatial/transform` | `postUpdate` | Hierarchical 2D transform propagation (local/world) |
| Transform 3D | `ecspresso/plugins/spatial/transform3D` | `postUpdate` | Hierarchical 3D transform propagation with quaternion composition |
| Bounds | `ecspresso/plugins/spatial/bounds` | `postUpdate` | Screen bounds enforcement (destroy, clamp, wrap) |
| Collision | `ecspresso/plugins/physics/collision` | `postUpdate` | AABB/circle events and [2D casts and overlaps](plugin-options.md#2d-queries-and-projectiles) |
| Collision 3D | `ecspresso/plugins/physics/collision3D` | `postUpdate` | Layer events and [bounded 3D casts](plugin-options.md#standalone-queries) |
| Spatial Index | `ecspresso/plugins/spatial/spatial-index` | `fixedUpdate + postUpdate` | Spatial hashing for efficient proximity queries |
| Spatial Index 3D | `ecspresso/plugins/spatial/spatial-index3D` | `fixedUpdate + postUpdate` | [Standalone and ECS spatial indexes](plugin-options.md#standalone-queries) |
| Camera | `ecspresso/plugins/spatial/camera` | `postUpdate` | Camera follow, shake, and bounds |
| Camera 3D | `ecspresso/plugins/spatial/camera3D` | `postUpdate` | Perspective and orthographic orbit, follow, shake and zoom. [Details](plugin-options.md#camera-controls) |
| Physics 3D | `ecspresso/plugins/physics/physics3D` | `fixedUpdate` | Gravity, forces, drag, Euler integration, impulse-based collision response |
| Particles | `ecspresso/plugins/rendering/particles` | `update + render` | Pooled particle system with PixiJS ParticleContainer |
| Sprite Animation | `ecspresso/plugins/rendering/sprite-animation` | `update` | PixiJS frames, atlases and grid clips. [Details](plugin-options.md#sprite-animation) |
| Tilemap | `ecspresso/plugins/rendering/tilemap` | `render` | Tile-based world data with Tiled JSON loading, runtime construction, query API (`isSolid`/`isOpaque`/`isWalkable`/`buildNavGrid`), and opt-in collision strip generation |
| Audio | `ecspresso/plugins/audio/audio` | `update` | Howler.js audio integration |
| Detection | `ecspresso/plugins/ai/detection` | `update` | Proximity detection with spatial-index, sorted by distance |
| Flocking | `ecspresso/plugins/ai/flocking` | `update` | Boid flocking — separation, alignment, cohesion via force-based steering |
| Behavior Tree | `ecspresso/plugins/ai/behavior-tree` | `update` | Composable priority-driven AI via behavior trees with hybrid traversal. Top-level helpers are blackboard-only; use `ecs.getHelpers(createBehaviorTreeHelpers)` after `.build()` when leaves need app-specific ECS component/resource/event types |
| Pathfinding | `ecspresso/plugins/ai/pathfinding` | `update` | [Standalone A* and search diagnostics](plugin-options.md#standalone-queries), steering waypoints |
| Health | `ecspresso/plugins/combat/health` | (event-driven) | Health/damage/death lifecycle |
| Projectile | `ecspresso/plugins/combat/projectile` | `update` | [Homing and linear shots](plugin-options.md#2d-queries-and-projectiles) with optional swept hits |
| Iso Projection | `ecspresso/plugins/isometric/projection` | `render` | Cartesian→isometric coordinate projection, iso camera sync |
| Iso Depth Sort | `ecspresso/plugins/isometric/depth-sort` | `render` | Isometric z-ordering by world position |
| Diagnostics | `ecspresso/plugins/debug/diagnostics` | `render` | [Frame diagnostics](plugin-options.md#frame-diagnostics) and debug overlay |
| 2D Renderer | `ecspresso/plugins/rendering/renderer2D` | `render` | Automated PixiJS scene graph wiring |
| 3D Renderer | `ecspresso/plugins/rendering/renderer3D` | `render` | Three.js scene graph sync and [custom renderFrame](recipes.md#custom-rendering) |
| UI / HUD | `ecspresso/plugins/ui/ui` | `preUpdate + render` | Screen-space HUD, interaction and message logs. [Details](plugin-options.md#hud-components) |

For plugin-specific options, inspect the exported types for the application's
installed ECSpresso version. Repository documentation may describe a newer
release.

## Processing References

Import each catalog from `ecspresso/plugins/<subpath>` in this table. Factory
`before` / `after` options apply only to the listed primary processing system.
Secondary references are individual processing points, not groups or passes.

| Subpath | Primary reference | Other references in the same catalog |
| --- | --- | --- |
| `scripting/timers` | `timerSystems.update` | — |
| `scripting/coroutine` | `coroutineSystems.update` | — |
| `scripting/tween` | `tweenSystems.update` | — |
| `scripting/state-machine` | `stateMachineSystems.update` | — |
| `ai/detection` | `detectionSystems.scan` | — |
| `ai/behavior-tree` | `behaviorTreeSystems.update` | — |
| `ai/flocking` | `flockingSystems.forces` | `heading` |
| `ai/pathfinding` | `pathfindingSystems.request` | — |
| `spatial/transform` | `transformSystems.propagate` | — |
| `spatial/transform3D` | `transform3DSystems.propagate` | — |
| `spatial/bounds` | `boundsSystems.destroy` | `clamp, wrap` |
| `physics/collision` | `collisionSystems.detect` | — |
| `physics/collision3D` | `collision3DSystems.detect` | — |
| `physics/steering` | `steeringSystems.move` | — |
| `physics/physics2D` | `physics2DSystems.integrate` | `collide` |
| `physics/physics3D` | `physics3DSystems.integrate` | `collide` |
| `rendering/sprite-animation` | `spriteAnimationSystems.update` | — |
| `rendering/particles` | `particleSystems.update` | `sync` |
| `input/input` | `inputSystems.update` | — |
| `input/selection` | `selectionSystems.input` | `visual` |
| `audio/audio` | `audioSystems.sync` | — |
| `combat/projectile` | `projectileSystems.homing` | `linear` |

Factory constraints affect only the listed primary; they add no implicit
edges between a plugin's other processing systems. Existing custom priorities
remain effective for unconstrained passes. Target the relevant secondary
reference when a consumer needs that pass, or declare additional edges explicitly
when coordinating a full multi-pass feature. Particle sync and selection visual
retain their fixed render phase. Event-only handlers, such as
pathfinding waypoint advancement and projectile hit handling, are not ordering
targets because event delivery is synchronous and unaffected by processing edges.

The spatial indexes expose phase-specific rebuild references:
`spatialIndexSystems.rebuild.fixedUpdate` / `.postUpdate` from
`spatial/spatial-index`, and `spatialIndex3DSystems.rebuild.fixedUpdate` /
`.postUpdate` from `spatial/spatial-index3D`. Only configured phases bind tokens.
Their factory options use `ordering` keyed by `fixedUpdate` or `postUpdate`;
configuring ordering for an unregistered phase throws.

```typescript
import { createSpatialIndexPlugin, spatialIndexSystems } from 'ecspresso/plugins/spatial/spatial-index';
import { createDetectionPlugin, detectionSystems } from 'ecspresso/plugins/ai/detection';

const spatial = createSpatialIndexPlugin({
  phases: ['postUpdate'],
  ordering: { postUpdate: { before: [detectionSystems.scan] } },
});
const detection = createDetectionPlugin({
  phase: 'postUpdate',
  after: [spatialIndexSystems.rebuild.postUpdate],
});
```

Pass a reference from these catalogs to `removeSystem`, `updateSystemPhase`
or `updateSystemPriority` as well as ordering methods. The isometric subpaths
also export `isoProjectionSystems.project`, `isoProjectionSystems.cameraSync`
(with `camera: true`), `isoDepthSortSystems.initialize` and `isoDepthSortSystems.sort`.
Ordering edges do not change initialization order.

Camera, renderer, UI, isometric and diagnostics plugins retain their existing
pipelines without this configurable-primary API. Health and tilemap
plugins have reactive/event responsibilities rather than a primary processing
system. Ordering does not change their lifecycle, command visibility or event
semantics. Catalogs do not represent plugin-installation dependencies or activate
disabled systems. See [explicit processing order](api-reference.md#explicit-system-processing-order).
