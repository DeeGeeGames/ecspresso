# Spatial indexes

Use a standalone index when a simulation already owns its records and update
order. Use a plugin when the positions and colliders are ECS components.
A scan may cost less when few searches run. Compare the cost of a whole tick,
including rebuilds, in both quiet and busy scenes.

## Application-owned records

The factories accept a cell size in the same units as your coordinates
(default 64). Keep separate indexes for collections with different lifetimes.

```typescript
import { createSpatialIndex } from 'ecspresso/plugins/spatial/spatial-index';
import { createSpatialIndex3D } from 'ecspresso/plugins/spatial/spatial-index3D';

const cover = createSpatialIndex3D<string>(96);
cover.rebuild([
  { id: 'ridge', x: 30, y: 3, z: 20, halfWidth: 12, halfHeight: 3, halfDepth: 4 },
]);

const roster = [
  { id: 37, x: 8, y: 1, z: 20, halfWidth: 1, halfHeight: 1, halfDepth: 1 },
  { id: 12, x: 6, y: 1, z: 20, halfWidth: 1, halfHeight: 1, halfDepth: 1 },
];
const units = createSpatialIndex3D<number>(64);
const unitIds: number[] = [];
const coverIds: string[] = [];

function afterMovement() {
  units.rebuild(roster);
  units.queryRadiusInto(7, 1, 20, 2, unitIds);            // [37, 12]
  cover.queryBoxInto(0, 0, 20, 40, 4, 20, coverIds);     // ['ridge']
}

// A separate 2D index can use ground coordinates directly.
const markers = createSpatialIndex<string>(16);
markers.rebuild([{ id: 'gate', x: -16, y: 8 }]);
const nearby: string[] = [];
markers.queryRectInto(-32, 0, -16, 8, nearby);            // ['gate']
markers.queryRadiusInto(-16, 4, 4, nearby);               // ['gate']
```

- `rebuild` accepts an iterable of `SpatialItem<Key>` or `SpatialItem3D<Key>`.
  It snapshots positions and axis-aligned half extents. Later edits take
  effect at the next rebuild. Omitted extents are zero, so points work too.
  Rebuild with an empty iterable to clear. Keys may be strings, numbers or
  symbols. Choose the key type when creating the index and use a mutable
  output array accepting every possible key. Without a type argument use
  `PropertyKey[]`. Duplicate IDs within a rebuild use JavaScript Set equality
  and throw. A failed rebuild leaves the index empty.
- Rectangles and boxes take all minimum coordinates followed by all maximum
  coordinates. Radius queries take a center followed by a radius. Each query
  replaces the supplied output with **exact matches against the indexed
  bounds**, including touching edges and corners. A large search can scan
  those bounds directly. For other shapes, treat the bounds as candidates
  and run the same exact [2D](collision-queries.md) or
  [3D](collision-queries3D.md) tests as a direct scan.
- Each matching ID appears once, in rebuild order. In the example, process
  cover before units and replace a best hit only on a strictly smaller
  fraction to retain cover precedence and roster order at equal distance.
- Supply finite numbers, a positive cell size with a finite reciprocal,
  nonnegative half extents and radius, and ordered bounds. Cell coordinates
  must be safe integers after flooring. A single item spanning more than
  one million cells throws. Increase cell size to limit memory use.

Run `bun bench/spatial-index.bench.ts` to compare scans, standalone grids
and plugin grids with matching update schedules and query results. See the
[benchmark methodology](https://github.com/DeeGeeGames/ecspresso/blob/master/bench/README.md#standalone-spatial-indexes).

## ECS snapshot timing

`createSpatialIndexPlugin` and `createSpatialIndex3DPlugin` publish the
`spatialIndex` and `spatialIndex3D` resources. Both default to two rebuilds
that replace the same snapshot, including when the last collider disappears.

| Phase | Default priority | Snapshot |
| --- | --- | --- |
| `fixedUpdate` | 950 | Local transforms after physics integration (1000), before collision response (900) |
| `postUpdate` | 400 | World transforms after propagation (500), before world collision detection (0) |

With both phases enabled, a query after an ordinary update sees resolved and
propagated positions. This includes flat scenes, hierarchy changes and frames
without a fixed step. A fixed-only snapshot can predate resolution and remains
unchanged on a frame without a fixed step. A post-only snapshot changes once
per update. Writes after a rebuild only appear in public queries after a later
rebuild. The methods do not trigger propagation or a rebuild.

`priority` overrides both defaults. Use the per-phase `ordering` option to
order custom movement, propagation and consumption around the configured
[rebuild references](built-in-plugins.md#processing-references). This configuration keeps
a fixed-only 3D snapshot explicitly between physics passes.

```typescript
import { createSpatialIndex3DPlugin } from 'ecspresso/plugins/spatial/spatial-index3D';
import { physics3DSystems } from 'ecspresso/plugins/physics/physics3D';

const grid = createSpatialIndex3DPlugin({
  phases: ['fixedUpdate'],
  ordering: {
    fixedUpdate: { after: [physics3DSystems.integrate], before: [physics3DSystems.collide] },
  },
});
```

Physics consumes local coordinates. Collision events from the collision
plugins use world coordinates. Both compare each relevant center and extent
with the current snapshot, even with change tracking disabled. A mismatch
causes that pass to scan pairs directly. Solver corrections that move a body
into a new cell are tracked privately so later pairs follow direct-scan
order. The public snapshot remains unchanged during resolution.

The ECS resources' `queryRect` and `queryBox` return **cell candidates**.
`queryRadius` tests distance to the stored bounds. Their `Into` variants
**append** entity IDs, so clear reusable buffers first. Neither grid traversal
nor entity ID order establishes gameplay priority.
