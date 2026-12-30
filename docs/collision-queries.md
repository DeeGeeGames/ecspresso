# 2D collision queries

See [3D collision queries](collision-queries3D.md) for bounded rays, ordered hits and volume sweeps.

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

### Strict casts

Pass `strict: true` to either `castShape({ from, to, shape, strict: true }, box)`
or the equivalent world query. The moving center must spend a positive
interval inside the target expanded by the moving shape. A ray expands
nothing. Circles round the corners of a box. Touching and leaving, sliding
along a face, grazing one corner and first touching at the endpoint all
miss. Starting inside or touching and moving inward returns zero. Otherwise
the returned fraction and point are the exact entry boundary, with no
forward offset. Stationary casts reduce to static overlap. A zero-radius
circle acts as a point. A zero-size box axis contributes no extent. When
the combined region has no interior, strict casts miss. Existing projectile
sweeps keep their inclusive contact policy.

### Beam entry

`beamEntry(start, end, width, target, strict?)` returns the first fraction
covered by a box or circle within the full beam width, or `undefined`.
It clips to the sides and flat faces, so the nearest corner may be outside
the beam. Offsets and strictness match `overlapsBeam`. A target extending
through the starting face enters at zero. A zero-width beam tests its
center line. At zero length the inclusive beam is a vertical cross-section
of the requested width at the start and can only return zero. Strict mode
rejects zero length. Invalid dimensions and nonfinite segment coordinates
throw `RangeError`.

```typescript
import { beamEntry } from 'ecspresso/plugins/physics/collision';

const objects = [
  { kind: 'target', position: { x: 6, y: 0 }, shape: { width: 2, height: 2 } },
  { kind: 'wall', position: { x: 6, y: 0 }, shape: { radius: 1 } },
];
const hits = objects.flatMap(object => {
  const fraction = beamEntry({ x: 0, y: 0 }, { x: 10, y: 0 }, 2, object);
  return fraction === undefined ? [] : [{ object, fraction }];
});
// Application rule for equal entries: cover wins. Both hits are at 0.5.
hits.sort((a, b) => a.fraction - b.fraction ||
  Number(b.object.kind === 'wall') - Number(a.object.kind === 'wall'));
```

### World queries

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

## Projectiles

The original `createProjectile(damage, speed, sourceId)` listens for
`collision` events. A shot can cross a thin target without an endpoint
overlap. Multiple endpoint overlaps can each publish a hit before queued
removal runs. That path remains available unchanged.

An optional fourth argument selects per-move queries for a **root** projectile
with a direction or homing target. Import `createProjectile` from
`ecspresso/plugins/combat/projectile`.

```typescript
const shot = world.spawn({
  ...createTransform(0, 0),
  ...layers.shot(),
  ...createAABBCollider(1, 1),
  ...createProjectile(2, 600, source.id, {
    lifetime: 0.25, range: 80, swept: true, hitPolicy: 'first',
  }),
  ...createProjectileDirection(1, 0),
});
```

- `lifetime` counts down in seconds and `range` in world units traveled.
  Omit either limit to leave it unbounded. The plugin clips linear and homing
  movement to the earliest limit, checks contacts and queues one removal on
  expiry. Zero limits check the starting pose. At zero speed, lifetime still
  runs and range stays unchanged. Negative or non-finite limits and invalid
  speeds on opted-in shots throw `RangeError`. Give each shot its own component.
- `swept: true` tests the entire clipped segment, including its endpoints and
  tangents, and defaults to `'first'`. Without a sweep, an explicit policy or
  a travel limit checks strict overlaps at the clipped endpoint and defaults
  to `'all'`. Both paths exclude the shot and its source and apply the usual
  two-sided layer test. A collider and a layer are required to hit anything.
- Contacts are processed by entry fraction, then entity ID. `'first'` publishes
  once and stops a swept shot at first contact. `'all'` processes the full
  list and queues removal if a hit occurred. Native collision events never
  repeat hits for these shots. Automatic damage retains its original payload.
- The plugin's optional `onContact({ projectileId, hit, contacts })` can
  override the policy for each eligible contact. Return `'ignore'` to skip,
  `'continue'` to publish and pierce, `'remove'` to publish and stop, or
  `undefined` to use the policy. A collider appears once per movement step.
  A piercing shot still touching it on the next step can hit again. Keep a
  per-shot set in the game if repeats should be ignored. Synchronous entity
  removal stops later contacts with that entity. A started hit still completes
  its damage event. Queued removals take effect at normal command playback.

The default movement phase is `update`. Set `phase: 'fixedUpdate'` to consume
time and process hits per fixed step, including catch-up steps. Frames without
a step consume no fixed lifetime. Movement samples targets at their current
**world transforms** once per movement system. For child hurtboxes, propagate
after changing parents and before both movement systems. For example, use
fixed propagation at priority 500 and fixed projectiles at 300. A newly
spawned child queried before propagation can still have its local pose in its
world transform. Keep projectiles themselves unparented so the movement and
query coordinates agree. Moving-target continuous physics is outside this
model. When using legacy collisions, propagate **after** projectile movement
and before collision detection to expose the new endpoint.

Run `bun examples/collision-queries/projectiles.ts` for both legacy cases,
first-hit selection, a clipped miss, and three fixed steps of piercing. The
example checks tied solids in `contacts`, disables automatic damage with
`publishDamage: false`, and routes child hurtbox hits to their parent.
