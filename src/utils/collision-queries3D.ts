import { vec3, vec3Add, vec3Sub, vec3Scale, vec3Dot, vec3Cross, type Vector3D } from 'ecspresso';
import type { AABB3DCollider, SphereCollider } from '../plugins/spatial/spatial-index3D';

type Point = Readonly<Vector3D>;

export interface Segment3D {
	readonly from: Point;
	readonly to: Point;
}

/** A point cast. A ray's direction is normalized before applying maxDistance. */
export type Cast3D = (Segment3D | {
	readonly origin: Point;
	readonly direction: Point;
	readonly maxDistance: number;
}) & { readonly shape?: never };

// A union alone admits objects mixing fields from different families.
type Dimension = 'width' | 'height' | 'depth' | 'radius' | 'radii';
type ShapeFields<S> = Readonly<S> & { readonly [K in Exclude<Dimension, keyof S>]?: never };

/** Linear sweeps accept the two existing unscaled collider families. */
export type SweepShape3D = ShapeFields<AABB3DCollider> | ShapeFields<SphereCollider>;

/** Also accepts a capped Y-axis cylinder or an axis-aligned ellipsoid for point casts. */
export type Shape3D = SweepShape3D
	| ShapeFields<SphereCollider & { height: number }>
	| ShapeFields<Omit<SphereCollider, 'radius'> & { radii: Point }>;

export interface PositionedShape3D<S extends Shape3D = Shape3D> {
	readonly position: Point;
	readonly shape: S;
}

export interface ShapeHit3D {
	/** First contact in [0, 1], measured along the full cast. */
	readonly fraction: number;
	readonly point: Point;
}

export interface SweepHit3D extends ShapeHit3D {
	/** Mover center including its offset. The point is shared by both shapes. */
	readonly center: Point;
}

function finite(point: Point): Point {
	if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
		throw new RangeError('Expected finite 3D coordinates');
	}
	return point;
}

function length(p: Point): number {
	return Math.hypot(p.x, p.y, p.z);
}

function segment(cast: Cast3D): Segment3D {
	if (cast.shape !== undefined) throw new TypeError('Use sweepShape3D for moving shapes');
	if ('from' in cast) return { from: finite(cast.from), to: finite(cast.to) };
	const { origin, direction, maxDistance } = cast;
	const size = length(finite(direction));
	if (!size || !Number.isFinite(size) || !Number.isFinite(maxDistance) || maxDistance < 0) {
		throw new RangeError('Expected a nonzero direction and a finite, nonnegative ray distance');
	}
	const unit = vec3(direction.x / size, direction.y / size, direction.z / size);
	return { from: finite(origin), to: finite(vec3Add(origin, vec3Scale(unit, maxDistance))) };
}

function positive(value: number): boolean {
	return Number.isFinite(value) && value > 0;
}

function validShape(shape: Shape3D): boolean {
	const box = shape.width !== undefined || shape.depth !== undefined;
	if (shape.radii !== undefined) {
		if (box || shape.radius !== undefined || shape.height !== undefined) {
			throw new TypeError('Ellipsoid radii cannot be combined with other dimensions');
		}
		return positive(shape.radii.x) && positive(shape.radii.y) && positive(shape.radii.z);
	}
	if (box) {
		if (shape.radius !== undefined) throw new TypeError('A box cannot have a radius');
		return positive(shape.width) && positive(shape.height) && positive(shape.depth);
	}
	return positive(shape.radius) && (shape.height === undefined || positive(shape.height));
}

function center(position: Point, shape: Shape3D): Point {
	if (!validShape(shape)) throw new RangeError('Expected finite, positive 3D shape dimensions');
	return finite(vec3(
		position.x + (shape.offsetX ?? 0),
		position.y + (shape.offsetY ?? 0),
		position.z + (shape.offsetZ ?? 0),
	));
}

function pointAt(from: Point, delta: Point, fraction: number): Point {
	return vec3(from.x + delta.x * fraction, from.y + delta.y * fraction, from.z + delta.z * fraction);
}

// Clip a closed interval of normalized times, allowing a few ULPs at tangencies.
const tolerance = 8 * Number.EPSILON;
const productLimit = Math.sqrt(Number.MAX_VALUE);

function entry(lo: number, hi: number): number {
	// Near t = 0 an absolute tolerance could reach behind a very long ray.
	return lo <= hi + Math.abs(hi) * tolerance ? Math.min(1, lo) : Infinity;
}

interface Interval {
	lo: number;
	hi: number;
}

function clipSlab(span: Interval, start: number, delta: number, half: number): void {
	if (!delta) {
		if (Math.abs(start) > half) span.lo = Infinity;
		return;
	}
	const extent = Math.sign(delta) * half;
	span.lo = Math.max(span.lo, (-start - extent) / delta);
	span.hi = Math.min(span.hi, (-start + extent) / delta);
}

function boxEntry(p: Point, d: Point, half: Point): number {
	const span = { lo: 0, hi: 1 };
	clipSlab(span, p.x, d.x, half.x);
	clipSlab(span, p.y, d.y, half.y);
	clipSlab(span, p.z, d.z, half.z);
	return entry(span.lo, span.hi);
}

// Project onto the line and intersect its chord with [lo, hi]. The cross
// product avoids subtracting large squared distances for a small, distant hit.
function sphereEntry(p: Point, d: Point, radius: number, lo = 0, hi = 1): number {
	if (lo === 0 && hi >= 0 && length(p) <= radius * (1 + tolerance)) return 0;
	const speed = length(d);
	if (!speed) return length(p) <= radius * (1 + tolerance) ? entry(lo, hi) : Infinity;
	if (!Number.isFinite(speed)) throw new RangeError('Expected a finite cast length');
	// Normalize after the products. Rounding a direction component first can
	// turn a tangent into a miss when nearly equal cross terms cancel. Rescale
	// only at extreme magnitudes where the products could overflow or underflow.
	const rescale = speed > productLimit || speed < 1 / productLimit;
	const axis = rescale ? vec3(d.x / speed, d.y / speed, d.z / speed) : d;
	const divisor = rescale ? 1 : speed;
	const along = -vec3Dot(p, axis) / divisor;
	const across = length(vec3Cross(p, axis)) / divisor;
	if (across > radius * (1 + tolerance)) return Infinity;
	const half = across >= radius * (1 - tolerance) ? 0 : radius * Math.sqrt(1 - (across / radius) ** 2);
	return entry(Math.max(lo, (along - half) / speed), Math.min(hi, (along + half) / speed));
}

function halfSize(box: AABB3DCollider): Point {
	return vec3(box.width / 2, box.height / 2, box.depth / 2);
}

function normalized(p: Point, radii: Point): Point {
	return finite(vec3(p.x / radii.x, p.y / radii.y, p.z / radii.z));
}

function castFraction(from: Point, d: Point, { position, shape }: PositionedShape3D): number {
	const p = finite(vec3Sub(from, center(position, shape)));
	if (shape.width !== undefined) return boxEntry(p, d, halfSize(shape));
	if (shape.radii !== undefined) return sphereEntry(normalized(p, shape.radii), normalized(d, shape.radii), 1);
	if (shape.height === undefined) return sphereEntry(p, d, shape.radius);
	const span = { lo: 0, hi: 1 };
	clipSlab(span, p.y, d.y, shape.height / 2);
	return sphereEntry(vec3(p.x, 0, p.z), vec3(d.x, 0, d.z), shape.radius, span.lo, span.hi);
}

/** Earliest bounded point hit, including initial overlaps, tangents and endpoints. */
export function castShape3D(cast: Cast3D, target: PositionedShape3D): ShapeHit3D | undefined {
	const { from, to } = segment(cast);
	const delta = finite(vec3Sub(to, from));
	const fraction = castFraction(from, delta, target);
	if (fraction <= 1) return { fraction, point: pointAt(from, delta, fraction) };
}

// ==================== Ordered hits ====================

type Intersect = (segment: Segment3D) => number | undefined;

/** Optional bound plus exact test, a built-in shape alone, or a custom surface alone. */
export type CastTarget3D<Id> = {
	readonly id: Id;
	readonly layer?: string;
} & ((PositionedShape3D & { readonly intersect?: Intersect }) | { readonly shape?: never; readonly intersect: Intersect });

export interface CastOptions3D<Id> {
	readonly layers?: readonly string[];
	readonly exclude?: readonly Id[];
	readonly filter?: (id: Id) => boolean;
	/** Maximum fraction from the earliest hit in each tie group. Finite and nonnegative, default 0. */
	readonly tieTolerance?: number;
	/** Break ties within each group. Remaining ties preserve input order. */
	readonly compare?: (a: Id, b: Id) => number;
}

export interface CastHit3D<Id> extends ShapeHit3D {
	readonly id: Id;
}

function scan<Id>(
	cast: Cast3D, targets: Iterable<CastTarget3D<Id>>, options: CastOptions3D<Id>, hits?: CastHit3D<Id>[],
): CastHit3D<Id> | undefined {
	const path = segment(cast);
	const delta = finite(vec3Sub(path.to, path.from));
	const { layers, exclude, filter, tieTolerance = 0 } = options;
	if (!Number.isFinite(tieTolerance) || tieTolerance < 0) {
		throw new RangeError('Expected a finite, nonnegative tie tolerance');
	}
	// A later target can lower the minimum and disqualify the current tie winner.
	// Retain possible winners in input order without tracing the iterable twice.
	const candidates: { id: Id; fraction: number }[] | undefined = !hits && tieTolerance > 0 ? [] : undefined;
	let minimum = Infinity;
	let nearest: { id: Id; fraction: number } | undefined;
	for (const target of targets) {
		const { id, layer } = target;
		if (layers && (layer === undefined || !layers.includes(layer))) continue;
		if (exclude?.includes(id) || (filter && !filter(id))) continue;
		const bound = target.shape ? castFraction(path.from, delta, target) : undefined;
		if (bound === Infinity) continue;
		const fraction = target.intersect ? target.intersect(path) : bound;
		if (fraction === undefined) continue;
		if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
			throw new RangeError('Expected an intersection fraction in [0, 1] or undefined');
		}
		if (hits) {
			hits.push({ id, fraction, point: pointAt(path.from, delta, fraction) });
		} else if (candidates) {
			if (fraction - minimum > tieTolerance) continue;
			if (minimum - fraction > tieTolerance) candidates.length = 0;
			minimum = Math.min(minimum, fraction);
			candidates.push({ id, fraction });
		} else if (!nearest || fraction < nearest.fraction
			|| (fraction === nearest.fraction && options.compare && options.compare(id, nearest.id) < 0)) {
			nearest = { id, fraction };
		}
	}
	if (candidates) {
		for (const candidate of candidates) {
			if (candidate.fraction - minimum > tieTolerance) continue;
			if (!nearest || (options.compare && options.compare(candidate.id, nearest.id) < 0)) {
				nearest = candidate;
			}
		}
	}
	if (nearest) return { ...nearest, point: pointAt(path.from, delta, nearest.fraction) };
}

/** Scan for the first accepted hit without sorting or shortening the segment. */
export function firstHit3D<const Id>(
	cast: Cast3D, targets: Iterable<CastTarget3D<Id>>, options: CastOptions3D<NoInfer<Id>> = {},
): CastHit3D<Id> | undefined {
	return scan(cast, targets, options);
}

/** Return all accepted hits by fraction group, then caller tie rule, then input order. */
export function allHits3D<const Id>(
	cast: Cast3D, targets: Iterable<CastTarget3D<Id>>, options: CastOptions3D<NoInfer<Id>> = {},
): CastHit3D<Id>[] {
	const hits: CastHit3D<Id>[] = [];
	scan(cast, targets, options, hits);
	const { tieTolerance = 0 } = options;
	if (tieTolerance === 0 || hits.length < 2) {
		return hits.sort((a, b) => a.fraction - b.fraction || options.compare?.(a.id, b.id) || 0);
	}

	// Assign groups in fraction order, then stable-sort from the original input
	// order. Pairwise comparisons within a tolerance would not be transitive.
	const entries = hits.map(hit => ({ hit, group: 0 }));
	let anchor = -Infinity;
	for (const entry of entries.toSorted((a, b) => a.hit.fraction - b.hit.fraction)) {
		if (entry.hit.fraction - anchor > tieTolerance) anchor = entry.hit.fraction;
		entry.group = anchor;
	}
	entries.sort((a, b) => a.group - b.group || options.compare?.(a.hit.id, b.hit.id) || 0);
	return entries.map(entry => entry.hit);
}

// ==================== Sweeps ====================

function faceTimes(times: number[], start: number, delta: number, half: number): void {
	if (!delta) return;
	const a = (-half - start) / delta;
	const b = (half - start) / delta;
	if (a > 0 && a < 1) times.push(a);
	if (b > 0 && b < 1) times.push(b);
}

// Between successive box planes the closest feature cannot change. Project
// away axes inside the box and solve one exact sphere equation for that span.
// This covers faces, rounded edges and corners in at most seven intervals.
function roundedBoxEntry(p: Point, d: Point, half: Point, radius: number): number {
	const times = [0, 1];
	faceTimes(times, p.x, d.x, half.x);
	faceTimes(times, p.y, d.y, half.y);
	faceTimes(times, p.z, d.z, half.z);
	times.sort((a, b) => a - b);

	let lo = 0;
	for (const hi of times) {
		if (hi === lo) continue;
		const mid = pointAt(p, d, (lo + hi) / 2);
		const x = Math.abs(mid.x) > half.x;
		const y = Math.abs(mid.y) > half.y;
		const z = Math.abs(mid.z) > half.z;
		const offset = vec3(
			x ? p.x - Math.sign(mid.x) * half.x : 0,
			y ? p.y - Math.sign(mid.y) * half.y : 0,
			z ? p.z - Math.sign(mid.z) * half.z : 0,
		);
		const fraction = sphereEntry(offset, vec3(x ? d.x : 0, y ? d.y : 0, z ? d.z : 0), radius, lo, hi);
		if (fraction <= 1) return fraction;
		lo = hi;
	}
	return Infinity;
}

function sweepFraction(p: Point, d: Point, a: SweepShape3D, b: SweepShape3D): number {
	if (a.width !== undefined) {
		if (b.width !== undefined) return boxEntry(p, d, vec3Add(halfSize(a), halfSize(b)));
		return roundedBoxEntry(p, d, halfSize(a), b.radius);
	}
	if (b.width !== undefined) return roundedBoxEntry(p, d, halfSize(b), a.radius);
	return sphereEntry(p, d, a.radius + b.radius);
}

function clamp(value: number, center: number, size: number): number {
	return Math.max(center - size / 2, Math.min(center + size / 2, value));
}

function closestOnBox(p: Point, c: Point, box: AABB3DCollider): Point {
	return vec3(clamp(p.x, c.x, box.width), clamp(p.y, c.y, box.height), clamp(p.z, c.z, box.depth));
}

function contact(a: SweepShape3D, b: SweepShape3D, mover: Point, target: Point): Point {
	if (b.width !== undefined) return closestOnBox(mover, target, b);
	if (a.width !== undefined) return closestOnBox(target, mover, a);
	const offset = vec3Sub(mover, target);
	const distance = length(offset);
	return distance <= b.radius ? mover : pointAt(target, offset, b.radius / distance);
}

function checkSweepShape(shape: Shape3D): void {
	if (shape.radii !== undefined || (shape.radius !== undefined && shape.height !== undefined)) {
		throw new TypeError('Sweeps support only spheres and axis-aligned boxes');
	}
}

/** Linear translation of a fixed-orientation sphere or AABB against a stationary sphere or AABB. */
export function sweepShape3D(
	cast: Segment3D & { readonly shape: SweepShape3D }, target: PositionedShape3D<SweepShape3D>,
): SweepHit3D | undefined {
	checkSweepShape(cast.shape);
	checkSweepShape(target.shape);
	const start = center(cast.from, cast.shape);
	const stationary = center(target.position, target.shape);
	const delta = finite(vec3Sub(cast.to, cast.from));
	const fraction = sweepFraction(finite(vec3Sub(start, stationary)), delta, cast.shape, target.shape);
	if (fraction <= 1) {
		const moving = pointAt(start, delta, fraction);
		return { fraction, center: moving, point: contact(cast.shape, target.shape, moving, stationary) };
	}
}
