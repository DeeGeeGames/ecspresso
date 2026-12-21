import { describe, expect, test } from 'bun:test';
import ECSpresso from '../../ecspresso';
import {
	castShape, overlapsBeam, overlapsShape, createCollisionPlugin, createColliderQuery,
	defineCollisionLayers, type ColliderHit, type LayersOf,
} from './collision';
import { createTransform, createTransformPlugin } from '../spatial/transform';
import { createSpatialIndexPlugin } from '../spatial/spatial-index';

const from = { x: 0, y: 0 };
const to = { x: 10, y: 0 };
const shape = { width: 1, height: 1 };
const box = { position: { x: 5, y: 0 }, shape };
const disk = { position: { x: 5, y: 0 }, shape: { radius: 1 } };

describe('bounded 2D contacts', () => {
	test('thin targets, initial overlap, zero length, endpoints and tangents', () => {
		expect(castShape({ from, to, shape }, box)).toEqual({ fraction: 0.4, point: { x: 4.5, y: 0 } });
		expect(castShape({ from, to }, box)?.fraction).toBe(0.45);
		expect(castShape({ from, to: { x: 3.9, y: 0 }, shape }, box)).toBeUndefined();
		expect(castShape({ from, to: { x: 4, y: 0 }, shape }, box)?.fraction).toBe(1);
		expect(castShape({ from: box.position, to: box.position }, box)?.fraction).toBe(0);
		expect(castShape({ from, to: from }, disk)).toBeUndefined();
		expect(castShape({ from: { x: 10, y: 1 }, to: { x: 0, y: 1 } }, disk)?.fraction).toBe(0.5);
		expect(castShape({ from, to, shape: disk.shape }, disk)).toEqual({ fraction: 0.3, point: { x: 4, y: 0 } });
		expect(() => castShape({ from, to: { x: Infinity, y: 0 } }, disk)).toThrow(RangeError);
	});

	test('box/circle casts use rounded corners in either direction', () => {
		const path = { from: { x: 0, y: 1.3 }, to: { x: 10, y: 1.3 } };
		for (const [moving, stationary] of [[box, disk], [disk, box]] as const) {
			const hit = castShape({ ...path, shape: moving.shape }, stationary);
			expect(hit?.fraction).toBeCloseTo(0.39);
			expect(castShape({ ...path, shape: moving.shape, to: { x: 3.8, y: 1.3 } }, stationary)).toBeUndefined();
		}
	});

	test('strict overlap excludes edge contact and finite beams reject outside corners and ends', () => {
		const touching = { position: { x: 6.5, y: 0 }, shape };
		expect(overlapsShape(touching, disk)).toBe(true);
		expect(overlapsShape(touching, disk, true)).toBe(false);
		expect(overlapsBeam(from, { x: 10, y: 10 }, 1, { position: { x: 5, y: 5 }, shape })).toBe(true);
		expect(overlapsBeam(from, { x: 10, y: 10 }, 1, { position: { x: 8, y: 2 }, shape })).toBe(false);
		expect(overlapsBeam(from, to, 5, { position: { x: 10.6, y: 0 }, shape })).toBe(false);
	});
});

const layers = defineCollisionLayers({ wall: [], target: [] });
function sample(indexed: boolean) {
	const builder = ECSpresso.create()
		.withPlugin(createTransformPlugin())
		.withPlugin(createCollisionPlugin({ layers }));
	if (indexed) builder.withPlugin(createSpatialIndexPlugin({ cellSize: 1 }));
	const world = builder.build();
	const parent = world.spawn(createTransform(3, 0, { rotation: Math.PI / 2 }));
	const child = world.spawnChild(parent.id, {
		...createTransform(0, -1), aabbCollider: { ...shape, offsetX: 1 }, ...layers.target(),
	});
	const peer = world.spawn({ ...createTransform(5, 0), circleCollider: { radius: 0.5 }, ...layers.target() });
	world.spawn({ ...createTransform(1, 0), aabbCollider: shape, ...layers.wall() });
	world.spawn({ ...createTransform(12, 0), aabbCollider: shape, ...layers.target() });
	world.spawn({ ...createTransform(7, 0.95), circleCollider: { radius: 0.4 }, ...layers.target() });
	let count = 0;
	world.eventBus.subscribe('collision', () => count++);
	world.update(0);

	const query = createColliderQuery(world);
	const hits: ColliderHit<LayersOf<typeof layers>>[] = query({ from, to, shape, layers: ['target'] });
	// @ts-expect-error A typed world rejects unknown layer filters.
	query({ from, to, layers: ['unregistered'] });
	expect(hits.map(hit => hit.entityId)).toEqual([child.id, peer.id]);
	expect(hits[0]?.fraction).toBe(0.4);
	expect(query({ from, to, shape, layers: ['target'], exclude: [child.id] })[0]?.entityId).toBe(peer.id);
	expect(query({ position: { x: 4, y: 0 }, shape, strict: true })).toEqual([]);
	expect(query({ position: { x: 4, y: 0 }, shape })).toHaveLength(2);
	expect(count).toBe(0);
	expect(child.components.localTransform.y).toBe(-1);

	// An edit invalidates the grid for fresh queries. Old snapshots survive
	// both the edit and the next scheduled rebuild.
	peer.components.worldTransform.x = 100;
	expect(createColliderQuery(world)({ from, to, shape, layers: ['target'] })).toHaveLength(1);
	world.removeEntity(peer.id);
	world.update(0);
	expect(query({ from, to, shape, layers: ['target'] })).toEqual(hits);
	return hits;
}

test('current and stale indexed queries agree with a direct scan of propagated colliders', () => {
	expect(sample(true)).toEqual(sample(false));
});

test('decimal tangents and endpoint hits survive rounding at grid boundaries', async () => {
	const target = { position: { x: 1.5, y: 0 }, shape: { radius: 0.2 } };
	const ray = (y: number) => ({ from: { x: 0, y }, to: { x: 3, y } });
	expect(castShape(ray(0.2), target)?.fraction).toBe(0.5);
	expect(castShape(ray(0.200001), target)).toBeUndefined();

	const world = ECSpresso.create().withPlugin(createTransformPlugin())
		.withPlugin(createSpatialIndexPlugin({ cellSize: 1 })).build();
	try {
		world.spawn({ ...createTransform(1.1, 0), aabbCollider: { width: 0.2, height: 0.2 } });
		world.update(0);
		const cast = { from: { x: -10, y: 0 }, to: { x: 0.7, y: 0 }, shape: { width: 0.6, height: 0.2 } };
		expect(createColliderQuery(world)(cast)[0]?.fraction).toBe(1);
	} finally {
		await world.dispose();
	}
});
