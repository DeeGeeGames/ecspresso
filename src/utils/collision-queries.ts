import type { Vector2D } from 'ecspresso';
import type { AABBCollider, CircleCollider, CollisionComponentTypes } from '../plugins/physics/collision';
import type { SpatialIndex } from './spatial-hash';

/** The same unscaled, axis-aligned shapes and offsets as the 2D collision plugin. */
export type Shape2D = Readonly<AABBCollider> | Readonly<CircleCollider>;

export interface PositionedShape {
	readonly position: Vector2D;
	readonly shape: Shape2D;
}

export interface ShapeCast {
	readonly from: Vector2D;
	readonly to: Vector2D;
	/** Omit to cast a bounded ray. */
	readonly shape?: Shape2D;
}

export interface ShapeHit {
	/** First contact along the segment, from 0 to 1 inclusive. */
	readonly fraction: number;
	/** World-space point shared by the two shapes at entry. */
	readonly point: Vector2D;
}

// A point, circle and AABB are all boxes with a (possibly zero) corner radius.
// Their pairwise Minkowski sums also have this form.
interface Bounds {
	x: number;
	y: number;
	w: number;
	h: number;
	r: number;
}

function bounds(position: Vector2D, shape?: Shape2D): Bounds {
	const x = position.x + (shape?.offsetX ?? 0);
	const y = position.y + (shape?.offsetY ?? 0);
	const w = shape && 'width' in shape ? shape.width / 2 : 0;
	const h = shape && 'height' in shape ? shape.height / 2 : 0;
	const r = shape && 'radius' in shape ? shape.radius : 0;
	if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w + h + r) || w < 0 || h < 0 || r < 0) {
		throw new RangeError('Expected finite 2D coordinates and nonnegative collider dimensions');
	}
	return { x, y, w, h, r };
}

function contains(x: number, y: number, w: number, h: number, r: number, strict: boolean): boolean {
	const u = Math.abs(x) - w;
	const v = Math.abs(y) - h;
	if (!r) return strict ? u < 0 && v < 0 : u <= 0 && v <= 0;
	const d2 = Math.max(u, 0) ** 2 + Math.max(v, 0) ** 2;
	return strict ? d2 < r * r : d2 <= r * r;
}

/** Static overlap including touching edges, unless strict is true. */
export function overlapsShape(a: PositionedShape, b: PositionedShape, strict = false): boolean {
	const u = bounds(a.position, a.shape);
	const v = bounds(b.position, b.shape);
	return contains(u.x - v.x, u.y - v.y, u.w + v.w, u.h + v.h, u.r + v.r, strict);
}

/** A flat-ended rectangle from start to end, with width measured across the beam. */
export function overlapsBeam(start: Vector2D, end: Vector2D, width: number, target: PositionedShape, strict = false): boolean {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const length = Math.hypot(dx, dy);
	if (!Number.isFinite(length + width) || width < 0) throw new RangeError('Invalid beam dimensions');
	if (!length && strict) return false;
	const u = length ? dx / length : 1;
	const v = length ? dy / length : 0;
	const { x, y, w, h, r } = bounds(target.position, target.shape);
	const cx = x - start.x - dx / 2;
	const cy = y - start.y - dy / 2;
	const along = cx * u + cy * v;
	const across = cy * u - cx * v;
	if ('radius' in target.shape) return contains(along, across, length / 2, width / 2, r, strict);

	// Separating axes: the two beam axes plus the two target axes.
	const c = Math.abs(u);
	const s = Math.abs(v);
	return contains(along, across, length / 2 + c * w + s * h, width / 2 + s * w + c * h, 0, strict)
		&& contains(cx, cy, w + (length * c + width * s) / 2, h + (length * s + width * c) / 2, 0, strict);
}

// Allow a few rounding steps when comparing normalized times in [0, 1].
// Keep the actual returned fraction on the closed segment.
const fractionTolerance = 8 * Number.EPSILON;

function boxEntry(x: number, y: number, dx: number, dy: number, w: number, h: number): number {
	if ((!dx && Math.abs(x) > w) || (!dy && Math.abs(y) > h)) return Infinity;
	const enterX = dx ? (-x - Math.sign(dx) * w) / dx : -Infinity;
	const enterY = dy ? (-y - Math.sign(dy) * h) / dy : -Infinity;
	const exitX = dx ? (-x + Math.sign(dx) * w) / dx : Infinity;
	const exitY = dy ? (-y + Math.sign(dy) * h) / dy : Infinity;
	const enter = Math.max(0, enterX, enterY);
	return enter <= Math.min(1, exitX, exitY) + fractionTolerance ? Math.min(enter, 1) : Infinity;
}

function circleEntry(x: number, y: number, dx: number, dy: number, r: number): number {
	const a = dx * dx + dy * dy;
	const b = x * dx + y * dy;
	if (!a || b >= 0) return Infinity;
	const radiusTerm = a * r * r;
	const cross = x * dy - y * dx;
	const discriminant = radiusTerm - cross * cross;
	// A decimal tangent can subtract two almost identical rounded products.
	const tolerance = 8 * Number.EPSILON * (radiusTerm + cross * cross);
	if (discriminant < -tolerance) return Infinity;
	const enter = (-b - Math.sqrt(Math.max(0, discriminant))) / a;
	if (enter < -fractionTolerance || enter > 1 + fractionTolerance) return Infinity;
	return Math.max(0, Math.min(1, enter));
}

function entry(a: Bounds, b: Bounds, dx: number, dy: number): number {
	const x = a.x - b.x;
	const y = a.y - b.y;
	const w = a.w + b.w;
	const h = a.h + b.h;
	const r = a.r + b.r;
	if (contains(x, y, w, h, r, false)) return 0;
	if (!r) return boxEntry(x, y, dx, dy, w, h);
	if (!w && !h) return circleEntry(x, y, dx, dy, r);

	// Exact rounded rectangle: two crossing strips and four corner disks.
	return Math.min(
		boxEntry(x, y, dx, dy, w + r, h), boxEntry(x, y, dx, dy, w, h + r),
		circleEntry(x - w, y - h, dx, dy, r), circleEntry(x + w, y - h, dx, dy, r),
		circleEntry(x - w, y + h, dx, dy, r), circleEntry(x + w, y + h, dx, dy, r),
	);
}

function clamp(value: number, center: number, half: number): number {
	return Math.max(center - half, Math.min(center + half, value));
}

function contact(a: Bounds, b: Bounds, dx: number, dy: number, fraction: number): ShapeHit {
	const x = a.x + dx * fraction;
	const y = a.y + dy * fraction;
	if (!b.r) return { fraction, point: { x: clamp(x, b.x, b.w), y: clamp(y, b.y, b.h) } };
	if (!a.r) return { fraction, point: { x: clamp(b.x, x, a.w), y: clamp(b.y, y, a.h) } };
	const distance = Math.hypot(x - b.x, y - b.y);
	const scale = distance > b.r ? b.r / distance : 1;
	return { fraction, point: { x: b.x + (x - b.x) * scale, y: b.y + (y - b.y) * scale } };
}

/** Bounded ray or moving shape against one stationary shape. Tangents count. */
export function castShape(cast: ShapeCast, target: PositionedShape): ShapeHit | undefined {
	const a = bounds(cast.from, cast.shape);
	const b = bounds(target.position, target.shape);
	const dx = cast.to.x - cast.from.x;
	const dy = cast.to.y - cast.from.y;
	if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new RangeError('Invalid cast endpoint');
	const fraction = entry(a, b, dx, dy);
	if (fraction <= 1) return contact(a, b, dx, dy, fraction);
}

/** A segment for a cast, or a position and shape for a static overlap. */
export type ColliderQuery<L extends string = string> = (ShapeCast | (PositionedShape & { readonly strict?: boolean })) & {
	readonly layers?: readonly L[];
	readonly exclude?: readonly number[];
};

export interface ColliderHit<L extends string = string> extends ShapeHit {
	readonly entityId: number;
	readonly collider: 'aabbCollider' | 'circleCollider';
	readonly layer?: L;
	readonly collidesWith: readonly L[];
}

interface ColliderWorld<L extends string> {
	getEntitiesWithQuery(keys: readonly ['worldTransform']): readonly {
		id: number;
		components: { worldTransform: Vector2D } & Partial<CollisionComponentTypes<L>>;
	}[];
	tryGetResource<T>(key: string): T | undefined;
}

interface Target<L extends string> extends Omit<ColliderHit<L>, keyof ShapeHit> {
	bounds: Bounds;
}

function compareHits(a: ColliderHit, b: ColliderHit): number {
	return a.fraction - b.fraction || a.entityId - b.entityId;
}

function sample<L extends string>(a: Bounds, dx: number, dy: number, query: ColliderQuery<L>, target: Target<L>, hits: ColliderHit<L>[]) {
	const { bounds: b, entityId, collider, layer, collidesWith } = target;
	if (query.exclude?.includes(entityId) || (query.layers && (layer === undefined || !query.layers.includes(layer)))) return;
	if ('position' in query && query.strict && !contains(a.x - b.x, a.y - b.y, a.w + b.w, a.h + b.h, a.r + b.r, true)) return;
	const fraction = entry(a, b, dx, dy);
	if (fraction <= 1) hits.push({ entityId, collider, layer, collidesWith, ...contact(a, b, dx, dy, fraction) });
}

/**
 * Sample current world-space colliders once. Reuse the returned query for a
 * batch of casts or overlaps. Results are ordered by entry fraction and entity
 * ID. Take the first result for the nearest hit. Sample again after edits.
 */
export function createColliderQuery<L extends string>(world: ColliderWorld<L>) {
	const targets = new Map<number, Target<L>>();
	let index = world.tryGetResource<SpatialIndex>('spatialIndex');
	for (const { id, components } of world.getEntitiesWithQuery(['worldTransform'])) {
		const { worldTransform, aabbCollider, circleCollider, collisionLayer } = components;
		const shape = aabbCollider ?? circleCollider;
		if (!shape) continue;
		const b = bounds(worldTransform, shape);
		targets.set(id, {
			entityId: id, collider: aabbCollider ? 'aabbCollider' : 'circleCollider',
			layer: collisionLayer?.layer, collidesWith: collisionLayer?.collidesWith.slice() ?? [], bounds: b,
		});
		if (!index) continue;
		const stored = index.getEntry(id);
		if (!stored || stored.x !== b.x || stored.y !== b.y || stored.halfW !== b.w + b.r || stored.halfH !== b.h + b.r) {
			index = undefined;
		}
	}
	const generation = index?.grid._aliveGen;
	return function queryColliders(query: ColliderQuery<L>): ColliderHit<L>[] {
		const cast = 'from' in query;
		const a = bounds(cast ? query.from : query.position, query.shape);
		const dx = cast ? query.to.x - query.from.x : 0;
		const dy = cast ? query.to.y - query.from.y : 0;
		if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new RangeError('Invalid cast endpoint');
		const hits: ColliderHit<L>[] = [];
		// Reconstructing an endpoint by addition can put an edge just short
		// of its final cell. Round outwards only for candidate selection.
		const padX = (Math.abs(a.x) + Math.abs(dx) + a.w + a.r) * fractionTolerance;
		const padY = (Math.abs(a.y) + Math.abs(dy) + a.h + a.r) * fractionTolerance;
		const minX = a.x + Math.min(dx, 0) - a.w - a.r - padX;
		const minY = a.y + Math.min(dy, 0) - a.h - a.r - padY;
		const maxX = a.x + Math.max(dx, 0) + a.w + a.r + padX;
		const maxY = a.y + Math.max(dy, 0) + a.h + a.r + padY;
		// Very long rays can cover more cells than there are colliders.
		const inv = index?.grid.invCellSize ?? 0;
		const cells = ((maxX - minX) * inv + 1) * ((maxY - minY) * inv + 1);
		const largest = Math.max(Math.abs(minX), Math.abs(minY), Math.abs(maxX), Math.abs(maxY)) * inv;
		if (index && index.grid._aliveGen === generation && largest < Number.MAX_SAFE_INTEGER && cells <= Math.max(64, targets.size)) {
			for (const id of index.queryRect(minX, minY, maxX, maxY)) {
				const target = targets.get(id);
				if (target) sample(a, dx, dy, query, target, hits);
			}
		} else {
			for (const target of targets.values()) sample(a, dx, dy, query, target, hits);
		}
		return hits.sort(compareHits);
	};
}
