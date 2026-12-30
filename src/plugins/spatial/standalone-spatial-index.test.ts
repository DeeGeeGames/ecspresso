import { expect, test } from 'bun:test';
import { createSpatialIndex } from './spatial-index';
import { createSpatialIndex3D, type SpatialItem3D } from './spatial-index3D';

const items: SpatialItem3D<string>[] = [
	{ id: 'east', x: 8, y: 0, z: 0 },
	{ id: 'wide', x: -12, y: -6, z: -12, halfWidth: 20, halfHeight: 6, halfDepth: 12 },
	{ id: 'west', x: -8, y: 0, z: 0 },
	{ id: 'high', x: 0, y: 0, z: 8 },
	{ id: 'corner', x: 3, y: 4, z: -8 },
	{ id: 'outside', x: 3, y: 5, z: 0 },
	{ id: 'depth', x: 2, y: 1, z: 14, halfDepth: 12 },
	{ id: 'edge', x: -16, y: -8, z: -8 },
];

test('both grids match ordered direct bounds scans, including cell edges, spanning items and replacement', () => {
	const plane = createSpatialIndex<string>(8);
	const space = createSpatialIndex3D<string>(8);
	const out = ['stale'];
	const moved = items.slice(2).reverse().map(item => ({ ...item, x: item.x + 8, z: item.z - 8 }));
	for (const current of [items, moved, [], items]) {
		plane.rebuild(current);
		space.rebuild(current);
		for (const [center, radius] of [[0, 0], [-8, 0], [0, 5], [0, 8], [-8, 6], [8, 3], [0, 1e6]] as const) {
			const scan = current.map(({ id, x, y, z, halfWidth = 0, halfHeight = 0, halfDepth = 0 }) => ({
				id, dx: Math.max(0, Math.abs(x - center) - halfWidth),
				dy: Math.max(0, Math.abs(y - center) - halfHeight),
				dz: Math.max(0, Math.abs(z - center) - halfDepth),
			}));
			const lo = center - radius;
			const hi = center + radius;
			plane.queryRectInto(lo, lo, hi, hi, out);
			expect(out).toEqual(scan.filter(p => Math.max(p.dx, p.dy) <= radius).map(p => p.id));
			space.queryBoxInto(lo, lo, lo, hi, hi, hi, out);
			expect(out).toEqual(scan.filter(p => Math.max(p.dx, p.dy, p.dz) <= radius).map(p => p.id));
			plane.queryRadiusInto(center, center, radius, out);
			expect(out).toEqual(scan.filter(p => p.dx ** 2 + p.dy ** 2 <= radius ** 2).map(p => p.id));
			space.queryRadiusInto(center, center, center, radius, out);
			expect(out).toEqual(scan.filter(p => p.dx ** 2 + p.dy ** 2 + p.dz ** 2 <= radius ** 2).map(p => p.id));
		}
	}
});

test('snapshots are independent, duplicate keys clear partial results, and invalid grid ranges fail promptly', () => {
	const a = createSpatialIndex3D<number>(32);
	const b = createSpatialIndex3D<number>(4);
	const unit = { id: 0, x: 1, y: 2, z: 3 };
	const out: number[] = [];
	a.rebuild([unit]);
	unit.z = 9;
	b.rebuild([unit]);
	a.queryRadiusInto(1, 2, 3, 0, out);
	expect(out).toEqual([0]);
	b.queryRadiusInto(1, 2, 3, 0, out);
	expect(out).toEqual([]);
	expect(() => b.rebuild([unit, { ...unit, z: 5 }])).toThrow('Duplicate');
	b.queryRadiusInto(1, 2, 9, 0, out);
	expect(out).toEqual([]);
	expect(() => createSpatialIndex(0)).toThrow(RangeError);
	expect(() => a.rebuild([{ ...unit, halfDepth: -1 }])).toThrow(RangeError);
	expect(() => b.queryBoxInto(1, 2, 3, 4, 5, Infinity, out)).toThrow(RangeError);
	if (false) {
		// @ts-expect-error Keep identifiers typed even on an empty index.
		a.rebuild([{ ...unit, id: '0' }]);
		// @ts-expect-error A 3D item requires z.
		a.rebuild([{ id: 1, x: 1, y: 2 }]);
		// @ts-expect-error Buffer elements must accept numeric IDs.
		a.queryRadiusInto(0, 0, 0, 1, ['']);
	}
});

test('radius boundaries include exact Pythagorean distances at ordinary and extreme scales', () => {
	for (const scale of [1, 2 ** -800, 2 ** 800]) {
		const plane = createSpatialIndex(128 * scale);
		const space = createSpatialIndex3D<string | number>(128 * scale);
		const out: PropertyKey[] = [];
		plane.rebuild([
			{ id: 0, x: 120 * scale, y: 35 * scale },
			{ id: 'outside', x: 120 * scale, y: 36 * scale },
		]);
		space.rebuild([
			{ id: 1, x: 2 * scale, y: 7 * scale, z: 26 * scale },
			{ id: 'outside', x: 3 * scale, y: 7 * scale, z: 26 * scale },
		]);
		plane.queryRadiusInto(0, 0, 125 * scale, out);
		expect(out).toEqual([0]);
		space.queryRadiusInto(0, 0, 0, 27 * scale, out);
		expect(out).toEqual([1]);
		if (false) {
			const strings: string[] = [];
			const numbers: number[] = [];
			// @ts-expect-error The default key type includes numeric and symbol IDs.
			plane.queryRectInto(0, 0, 1, 1, strings);
			// @ts-expect-error A union index can also write string IDs.
			space.queryRadiusInto(0, 0, 0, 1, numbers);
		}
	}
});
