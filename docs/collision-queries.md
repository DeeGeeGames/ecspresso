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
