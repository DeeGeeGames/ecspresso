# 2D collision queries

## Spatial index timing

`spatialIndex` is a snapshot. `queryRect` returns cell candidates and
`queryRadius` checks distance to indexed bounds. Neither propagates transforms.
The two rebuild systems replace the same snapshot, including when the last
collider disappears.

- Each fixed step samples **local** transforms at priority 950, between default
  physics integration (1000) and resolution (900). Resolution can then move
  a body. A fixed-only grid stays unchanged on a frame without a fixed step.
- Every post-update samples **world** transforms at 400, after default
  propagation (500) and before default collision detection (0). This includes
  changes during resolution, command playback and ordinary updates.
- Explicit `priority` applies to both systems. For custom schedules use
  `ordering.fixedUpdate` or `ordering.postUpdate` with the corresponding
  references from `spatialIndexSystems.rebuild`. Order propagation before
  consumers of world coordinates. A fixed rebuild always samples local
  transforms, even if ordered after fixed propagation.

Physics compares local positions and collision events use world positions.
Both use the box when an entity also has a circle. If the snapshot disagrees
with a consumer's poses or bounds, that pass checks pairs directly. An
incompatible grid cannot hide child colliders or newly moved bodies. During
physics resolution, corrections crossing cell boundaries are tracked privately
so subsequent pairs see the same positions in the same order as a direct scan.

## Rays, moving shapes and overlaps

Import these functions from `ecspresso/plugins/physics/collision`. For ordinary
data, pass the existing box (`width`, `height`) or circle (`radius`) fields.
Offsets shift the center in world axes. Like collision detection, these queries
do not rotate or scale shapes with the transform. Supply finite coordinates
and nonnegative dimensions.

```typescript
const from = { x: 0, y: 0 };
const to = { x: 10, y: 0 };
const shape = { width: 1, height: 1 };
const box = { position: { x: 5, y: 0 }, shape };

castShape({ from, to }, box);        // ray enters at 0.45
castShape({ from, to, shape }, box); // first touch at 0.4, point (4.5, 0)
const edge = { position: { x: 4, y: 0 }, shape };
overlapsShape(edge, box);       // true
overlapsShape(edge, box, true); // false with strict overlap
overlapsBeam(from, { x: 10, y: 10 }, 1, { position: { x: 8, y: 2 }, shape }); // false
```

Rays, boxes and circles can move against stationary boxes or circles. A cast
returns `undefined` on a miss. Endpoints and tangents count. A shape already
touching or overlapping starts at fraction zero, including on a zero-length
cast. The point is shared by the shapes at entry and may be inside a shape
on initial overlap. A beam is a static rectangle with flat ends, centered
on the given segment. The optional final boolean selects strict overlap.

For the ECS, propagate transforms before sampling. For example, in a post-update
system use `.after(transformSystems.propagate)` and order after the post-update
rebuild when using the grid. Child colliders then use their propagated centers.

```typescript
const query = createColliderQuery(world);
const hits = query({ from, to, shape, layers: ['enemy'], exclude: [sourceId] });
const [nearest] = hits;
const inside = query({ position: to, shape, strict: true });
```

The snapshot takes one scan and can serve a batch of shots. Sample again to
observe movement, spawns, removals or layer edits. Results include entity ID,
collider component name, layer data, fraction and point. Filters apply before
ordering by entry fraction, then ascending entity ID. Static hits all have
fraction zero. Without a layer filter, unlayered colliders are included.
Automatic collision mask rules apply only if the caller elects to check them.

A matching spatial index narrows candidates over the entire swept bounds.
A stale or incompatible grid, a later rebuild or an excessively large search
area falls back to scanning the snapshot. The same exact tests run either way.
Queries do not dispatch events, change entities or resolve contacts.

Run `bun examples/collision-queries/casts.ts` for the thin-target and diagonal
beam cases. The beam hits the box at (5, 5) and misses the box at (8, 2).
