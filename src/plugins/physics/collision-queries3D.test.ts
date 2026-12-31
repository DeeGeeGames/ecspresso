import { describe, expect, expectTypeOf, test } from 'bun:test';
import { vec3 } from 'ecspresso';
import {
	allHits3D, castShape3D, firstHit3D, sweepShape3D, createSphereCollider,
	type CastTarget3D, type CastHit3D,
} from './collision3D';

const from = vec3(0, 0, 0);
const to = vec3(10, 0, 0);
const path = { from, to };
const position = vec3(6, 0, 0);
const sphere = { position, shape: { radius: 1 } };
const box = { position, shape: { width: 2, height: 2, depth: 2 } };
const cylinder = { position, shape: { radius: 1, height: 4 } };
const ellipsoid = { position, shape: { radii: vec3(3, 2, 1) } };

describe('bounded 3D casts', () => {
	test('ray length is independent of direction magnitude and preserves collider offsets', () => {
		const ray = { origin: from, direction: vec3(3, 0, 0), maxDistance: 10 };
		expect(castShape3D(path, sphere)).toEqual({ fraction: 0.5, point: vec3(5, 0, 0) });
		expect(castShape3D(ray, sphere)).toEqual(castShape3D(path, sphere));
		expect(castShape3D({ from, to: vec3(4, 0, 0) }, sphere)).toBeUndefined();
		expect(castShape3D({ ...ray, maxDistance: 4 }, sphere)).toBeUndefined();
		expect(castShape3D(path, { position: from, shape: createSphereCollider(1, 6).sphereCollider }))
			.toEqual(castShape3D(path, sphere));
	});

	test('parallel slab clipping, cap and side entry, and nonuniform radii', () => {
		const vertical = { origin: vec3(6, 6, 0), direction: vec3(0, -2, 0), maxDistance: 8 };
		expect(castShape3D(vertical, cylinder)).toEqual({ fraction: 0.5, point: vec3(6, 2, 0) });
		expect(castShape3D({ ...vertical, origin: vec3(6, 6, 2) }, cylinder)).toBeUndefined();
		expect(castShape3D({ from: vec3(0, 3, 0), to: vec3(10, 3, 0) }, cylinder)).toBeUndefined();
		expect(castShape3D(path, cylinder)?.fraction).toBe(0.5);
		expect(castShape3D({ from: vec3(0, 0, 1), to: vec3(10, 0, 1) }, box)?.fraction).toBe(0.5);
		expect(castShape3D({ from: vec3(0, 0, 1.1), to: vec3(10, 0, 1.1) }, box)).toBeUndefined();
		expect(castShape3D(path, ellipsoid)?.fraction).toBeCloseTo(0.3);
		expect(castShape3D(vertical, ellipsoid)?.fraction).toBe(0.5);
		expect(castShape3D({ from: vec3(6, 0, -5), to: vec3(6, 0, 5) }, ellipsoid)?.fraction).toBe(0.4);
	});

	test('zero motion, initial overlap, endpoints and grazes are closed contacts', () => {
		for (const target of [sphere, box, cylinder, ellipsoid]) {
			expect(castShape3D({ from: position, to: position }, target)).toEqual({ fraction: 0, point: position });
			expect(castShape3D({ from: position, to }, target)?.fraction).toBe(0);
			expect(castShape3D({ from, to: from }, target)).toBeUndefined();
		}
		expect(castShape3D({ from, to: vec3(5, 0, 0) }, sphere)?.fraction).toBe(1);
		expect(castShape3D({ from: vec3(0, 1, 0), to: vec3(10, 1, 0) }, sphere)?.fraction).toBe(0.6);
		expect(castShape3D({ from: vec3(0, 1.000001, 0), to: vec3(10, 1.000001, 0) }, sphere)).toBeUndefined();
		// A very long cast must not extend the start back over a nearby object.
		expect(castShape3D({ from, to: vec3(1e16, 0, 0) }, { ...sphere, position: vec3(-1.1, 0, 0) })).toBeUndefined();
	});

	test('invalid bounds and directions fail explicitly', () => {
		expect(() => castShape3D({ origin: from, direction: from, maxDistance: 1 }, sphere)).toThrow(RangeError);
		expect(() => castShape3D({ origin: from, direction: to, maxDistance: -1 }, sphere)).toThrow(RangeError);
		expect(() => castShape3D({ from, to: vec3(1, NaN, 0) }, sphere)).toThrow(RangeError);
		expect(() => castShape3D(path, { position, shape: { radii: vec3(1, 0, 1) } })).toThrow(RangeError);
		expect(() => castShape3D(path, { position, shape: { radius: 1, height: Infinity } })).toThrow(RangeError);
	});

	test('an oblique tangent survives projection for segments, bounded rays and sweeps', () => {
		const to = vec3(156, 208, 0);
		const target = { position: vec3(82, 101, 0), shape: { radius: 5 } };
		const hit = { fraction: 0.5, point: vec3(78, 104, 0) };
		expect(castShape3D({ from, to }, target)).toEqual(hit);
		expect(castShape3D({ origin: from, direction: to, maxDistance: 260 }, target)).toEqual(hit);
		expect(castShape3D({ from, to }, { ...target, shape: { radius: 5 - 1e-10 } })).toBeUndefined();
		const sweep = sweepShape3D({ from, to, shape: { radius: 2 } }, { ...target, shape: { radius: 3 } });
		expect(sweep?.fraction).toBe(hit.fraction);
		expect(sweep?.center).toEqual(hit.point);
	});

	test('mixed shape families fail before any geometry is evaluated', () => {
		const mixed = { width: 5, radii: vec3(2, 1, 1) };
		const rounded = { ...box.shape, radius: 1 };
		// @ts-expect-error A partial box cannot also be an ellipsoid.
		expect(() => castShape3D(path, { position, shape: mixed })).toThrow(TypeError);
		// @ts-expect-error A box cannot also have a radius.
		expect(() => firstHit3D(path, [{ id: 1, position, shape: rounded }])).toThrow(TypeError);
		// @ts-expect-error A mixed mover cannot fall back to a sphere.
		expect(() => sweepShape3D({ ...path, shape: { radius: 1, depth: 4 } }, box)).toThrow(TypeError);
		// @ts-expect-error A sweep target must have exactly one shape family.
		expect(() => sweepShape3D({ ...path, shape: box.shape }, { position, shape: rounded })).toThrow(TypeError);
	});
});

describe('ordered 3D casts', () => {
	test('tangent ellipsoids can tie without rounding the reported contacts', () => {
		const shot = { from: vec3(960, 780, 36), to: vec3(1040, 780, 36) };
		const targets = [
			{ id: 2, position: vec3(1000, 733, 36), shape: { radii: vec3(47, 47, 36) } },
			{ id: 1, position: vec3(1000, 805, 36), shape: { radii: vec3(25, 25, 36) } },
		];
		const compare = (a: number, b: number) => a - b;
		const options = { compare, tieTolerance: 1e-12 };
		for (const order of [targets, targets.toReversed()]) {
			const exact = allHits3D(shot, order, { compare });
			expect(exact.map(hit => hit.id)).toEqual([2, 1]);
			expect(firstHit3D(shot, order, { compare, tieTolerance: 0 })).toEqual(exact[0]);
			const hits = allHits3D(shot, order, options);
			expect(hits).toEqual(exact.toReversed());
			expect(firstHit3D(shot, order, options)).toEqual(hits[0]);
		}
	});

	test('ties use the earliest fraction in each group even when it arrives last', () => {
		const targets = [
			{ id: 1, intersect: () => 0.5 },
			{ id: 2, intersect: () => 0.375 },
			{ id: 0, intersect: () => 0.625 },
			{ id: 3, intersect: () => 0.25 },
		];
		const options = { tieTolerance: 0.125, compare: (a: number, b: number) => a - b };
		for (const order of [targets, targets.toReversed()]) {
			const hits = allHits3D(path, order.values(), options);
			expect(hits.map(hit => hit.id)).toEqual([2, 3, 0, 1]);
			expect(firstHit3D(path, order.values(), options)).toEqual(hits[0]);
		}
		for (const compare of [undefined, () => 0]) {
			const stable = { ...options, compare };
			const hits = allHits3D(path, targets, stable);
			expect(hits.map(hit => hit.id)).toEqual([2, 3, 1, 0]);
			expect(firstHit3D(path, targets, stable)).toEqual(hits[0]);
		}
	});

	test('invalid tie tolerances fail even without hits', () => {
		for (const tieTolerance of [-1, NaN, Infinity]) {
			expect(() => firstHit3D(path, [], { tieTolerance })).toThrow(RangeError);
			expect(() => allHits3D(path, [], { tieTolerance })).toThrow(RangeError);
		}
	});

	test('a bound is only a candidate and callbacks always see the complete segment', () => {
		const targets: CastTarget3D<string>[] = [
			{ id: 'unit', position: vec3(5, 0, 0), shape: sphere.shape },
			{ id: 'rock', position: vec3(5, 0, 0), shape: { radius: 3 }, intersect(segment) {
				expect(segment).toEqual(path);
				return 0.6;
			} },
			{ id: 'gap', ...box, intersect: () => undefined },
			{ id: 'distant', ...box, position: vec3(15, 0, 0), intersect() { throw new Error('missed bound'); } },
		];
		const hits = allHits3D(path, targets);
		expect(hits.map(hit => [hit.id, hit.fraction])).toEqual([['unit', 0.4], ['rock', 0.6]]);
		expect(firstHit3D(path, targets)).toEqual(hits[0]);
		targets.push({ id: 'terrain', intersect: () => 0.3 });
		expect(firstHit3D(path, targets)).toEqual({ id: 'terrain', fraction: 0.3, point: vec3(3, 0, 0) });
		expect(firstHit3D(path, targets)).toEqual(allHits3D(path, targets)[0]);
	});

	test('filter before tracing, then break ties by caller order independently of traversal', () => {
		const wall = { rank: 0 };
		const targets = [
			{ id: { rank: 2 }, ...sphere, layer: 'unit' },
			{ id: wall, ...box, layer: 'wall' },
			{ id: { rank: 1 }, ...sphere, layer: 'unit' },
			{ id: { rank: -1 }, layer: 'unit', intersect() { throw new Error('filtered'); } },
			{ id: { rank: -2 }, layer: 'ally', intersect() { throw new Error('filtered'); } },
		];
		for (const order of [targets, targets.toReversed()]) {
			const options = {
				layers: ['unit', 'wall'],
				filter: (id: typeof wall) => id.rank >= 0,
				compare: (a: typeof wall, b: typeof wall) => a.rank - b.rank,
			};
			const hits = allHits3D(path, order, options);
			expect(hits.map(hit => hit.id.rank)).toEqual([0, 1, 2]);
			expect(firstHit3D(path, order, options)?.id).toBe(wall);
			expect(firstHit3D(path, order, { ...options, exclude: [wall] })?.id.rank).toBe(1);
		}
		const tied = [{ id: 'second', ...sphere }, { id: 'first', ...box }] as const;
		expect(firstHit3D(path, tied)?.id).toBe('second');
		expectTypeOf(allHits3D(path, tied)).toEqualTypeOf<CastHit3D<'first' | 'second'>[]>();
		expectTypeOf(firstHit3D(path, [{ id: 3, ...box }])).toEqualTypeOf<CastHit3D<3> | undefined>();
		// @ts-expect-error The targets determine which IDs are valid exclusions.
		allHits3D(path, tied, { exclude: [123] });
	});

	test('surface fractions must lie on the closed segment', () => {
		expect(firstHit3D(path, [{ id: 1, intersect: () => 1 }])?.point).toEqual(to);
		for (const value of [-1, 1.1, NaN, Infinity]) {
			expect(() => firstHit3D(path, [{ id: 1, intersect: () => value }])).toThrow(RangeError);
		}
	});
});

describe('linear 3D sweeps', () => {
	test('crosses a thin obstacle and separates the mover center from the surface contact', () => {
		const hit = { fraction: 0.4, center: vec3(4, 0, 0), point: vec3(5, 0, 0) };
		expect(sweepShape3D({ ...path, shape: sphere.shape }, sphere)).toEqual(hit);
		expect(sweepShape3D({ ...path, shape: box.shape }, box)).toEqual(hit);
		const thin = { position, shape: { ...box.shape, width: 0.02 } };
		expect(sweepShape3D({ ...path, shape: { ...box.shape, offsetX: 1 } }, thin)?.fraction).toBeCloseTo(0.399);
		expect(sweepShape3D({ from, to: vec3(4, 0, 0), shape: sphere.shape }, sphere)?.fraction).toBe(1);
		expect(sweepShape3D({ from: position, to: position, shape: sphere.shape }, box)?.fraction).toBe(0);
		expect(sweepShape3D({ from, to: from, shape: box.shape }, sphere)).toBeUndefined();
	});

	test('rounded faces, edges and corners in both sphere/box directions', () => {
		const tangent = { from: vec3(0, 2, 0), to: vec3(10, 2, 0) };
		const graze = { from: vec3(0, 1.6, 0), to: vec3(10, 1.6, 0) };
		const miss = { from: vec3(0, 1.8, 1.8), to: vec3(10, 1.8, 1.8) };
		for (const [moving, stationary] of [[sphere, box], [box, sphere]] as const) {
			expect(castShape3D(tangent, stationary)).toBeUndefined();
			expect(sweepShape3D({ ...tangent, shape: moving.shape }, stationary)?.fraction).toBe(0.5);
			expect(sweepShape3D({ ...graze, shape: moving.shape }, stationary)?.fraction).toBeCloseTo(0.42);
			expect(sweepShape3D({ ...miss, shape: moving.shape }, stationary)).toBeUndefined();
		}
		const corner = { from: vec3(3, 3, 3), to: position, shape: sphere.shape };
		const hit = sweepShape3D(corner, box);
		expect(hit?.fraction).toBeCloseTo((2 - 1 / Math.sqrt(3)) / 3);
		expect(hit?.point).toEqual(vec3(5, 1, 1));
	});

	test('unsupported pairs never silently become point casts', () => {
		// @ts-expect-error A capped cylinder cannot move as a sphere.
		expect(() => sweepShape3D({ ...path, shape: cylinder.shape }, sphere)).toThrow(TypeError);
		// @ts-expect-error An ellipsoid cannot be a sweep target.
		expect(() => sweepShape3D({ ...path, shape: box.shape }, ellipsoid)).toThrow(TypeError);
		const moving = { ...path, shape: sphere.shape };
		// @ts-expect-error A point cast cannot discard an attached mover shape.
		expect(() => castShape3D(moving, box)).toThrow(TypeError);
		expect(() => sweepShape3D({ ...path, shape: { radius: -1 } }, box)).toThrow(RangeError);
	});
});
