# 3D collision queries

Use plain data to check a shot, sight line or camera path in one coordinate
system. These functions do not require a world, Three.js or a physics step.
They leave response, damage and object lifetimes to the caller.

## Bounded rays and segments

```typescript
import {
  castShape3D, createSphereCollider, firstHit3D, allHits3D, sweepShape3D,
  type CastTarget3D,
} from 'ecspresso/plugins/physics/collision3D';

const from = { x: 0, y: 0, z: 0 };
const to = { x: 10, y: 0, z: 0 };
const path = { from, to };
const sphere = {
  position: { x: 6, y: 0, z: 0 },
  shape: createSphereCollider(1).sphereCollider, // or { radius: 1 }
};
const ray = { origin: from, direction: { x: 2, y: 0, z: 0 }, maxDistance: 10 };

castShape3D(path, sphere); // { fraction: 0.5, point: { x: 5, y: 0, z: 0 } }
castShape3D(ray, sphere);  // same hit
castShape3D({ ...ray, maxDistance: 4 }, sphere); // undefined
```

The ray direction must be nonzero. ECSpresso normalizes it and measures
`maxDistance` in the same world units as positions and dimensions. The limit
must be finite and nonnegative. A segment specifies its endpoints directly.
Both include tangents and both endpoints. Starting inside or touching a shape
returns fraction zero, even for zero travel. Otherwise a zero-length cast
misses. A hit's `fraction` ranges from 0 to 1 along the entire path. Multiply
it by the path length for distance traveled.

| Target shape | Fields | Dimensions |
|---|---|---|
| Sphere | `{ radius }` | Radius in every direction |
| Axis-aligned box | `{ width, height, depth }` | Full lengths on X, Y and Z |
| Upright cylinder | `{ radius, height }` | XZ radius, full Y height with flat caps |
| Axis-aligned ellipsoid | `{ radii: { x, y, z } }` | Radius on each axis |

Use the fields of exactly one row. Mixing families, such as adding a box
width to ellipsoid radii, is a type error and throws `TypeError` at runtime.
All dimensions must be finite and positive. Coordinates and optional shape
offsets (`offsetX`, `offsetY`, `offsetZ`) must be finite. Invalid numeric inputs
throw `RangeError`. Add offsets to `position` to obtain the center. A sphere or
box component can be passed directly as `shape`. Use a propagated world
position if other targets are in world coordinates. The casts apply neither
rotation nor scale.

## First and ordered hits

```typescript
const targets: CastTarget3D<string>[] = [
  { id: 'rock', layer: 'cover', position: { x: 5, y: 0, z: 0 },
    shape: { radius: 3 }, intersect: () => 0.6 },
  { id: 'unit', layer: 'unit', position: { x: 5, y: 0, z: 0 },
    shape: { radius: 1 } },
  { id: 'terrain', layer: 'cover', intersect: ({ from, to }) => {
    // Example custom surface at x = 8 along this path.
    const t = (8 - from.x) / (to.x - from.x);
    return t >= 0 && t <= 1 ? t : undefined;
  } },
];
const order = ['rock', 'terrain', 'unit'];
const options = {
  layers: ['cover', 'unit'],
  exclude: ['shooter'],
  compare: (a: string, b: string) => order.indexOf(a) - order.indexOf(b),
};

firstHit3D(path, targets, options); // unit at 0.4
allHits3D(path, targets, options);  // unit, rock, terrain
```

The rock's bound is entered at 0.2. Its custom trace reports 0.6, so the
unit at 0.4 wins. In a game, enclose the whole surface in the bound, or
omit the bound for a surface such as terrain. A missed bound skips the
callback. Otherwise `intersect` receives the original full segment, even when
a closer hit has already been found. Return the authoritative fraction in
[0, 1] or `undefined` to reject the candidate. An out-of-range or non-finite
result throws `RangeError`. If there is no callback, the bound itself is the
target.

`layers` includes only listed layers, skipping unlayered targets when supplied.
`exclude` skips listed IDs and `filter(id)` can reject more targets before
geometry is tested. IDs can be records, in which case exclusions use object
identity. Each accepted target produces one hit carrying its original ID.
Both functions scan the supplied iterable directly. By default, results sort
by fraction, then `compare(a, b)` for equal fractions, then iteration order. Supply a
total order such as cover priority followed by stable roster rank if candidate
order varies by grid cell. With the same targets and pure callbacks,
`firstHit3D` agrees with the first result of `allHits3D` without sorting.
A miss returns `undefined` or an empty array, respectively.

When rounding separates contacts that should tie, pass
`{ ...options, tieTolerance: 1e-12 }` to either function. The tolerance is a
fraction of the full cast length and defaults to zero. Negative or non-finite
values throw `RangeError`. The reported fractions and points stay unchanged.

Each group starts at the earliest remaining fraction and includes hits up to
and including the tolerance from that fraction. For example, with tolerance
0.125, fractions 0.25 and 0.375 tie, while 0.5 starts a new group. Within
each group, `compare` decides priority. Without it, or when it returns zero,
input order wins. With a positive tolerance, `firstHit3D` retains potential
winners during the scan so it can resolve ties against the final minimum.

## Sweeps

```typescript
const hit = sweepShape3D({ ...path, shape: { radius: 1 } }, sphere);
// fraction 0.4, center (4, 0, 0), point (5, 0, 0)
```

`sweepShape3D` translates a fixed-orientation shape from `from` to `to`
against one stationary target. It checks the full path even when both endpoints
miss. A sphere moving past a box can touch an edge that the center line misses.
Rounded edges and corners are tested exactly, so a path passing through only
the outer corner of a padded box misses.

| Mover | Sphere target | Box target | Cylinder or ellipsoid target |
|---|---|---|---|
| Sphere | Yes | Yes | Unsupported |
| Box | Yes | Yes | Unsupported |
| Cylinder or ellipsoid | Unsupported | Unsupported | Unsupported |

Unsupported families are rejected by TypeScript and throw `TypeError` at
runtime. Sweeps use the same dimensions, offsets, contact and miss rules as
point casts. A hit includes the mover's `center` at entry, including its
offset, and a shared contact `point` on the touching surfaces. For an initial
overlap this point can be inside either shape.
