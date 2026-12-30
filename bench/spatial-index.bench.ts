/** bun bench/spatial-index.bench.ts */
import assert from 'node:assert/strict';
import ECSpresso from '../src';
import { createSpatialIndex, createSpatialIndexPlugin } from '../src/plugins/spatial/spatial-index';
import { createSpatialIndex3D, createSpatialIndex3DPlugin } from '../src/plugins/spatial/spatial-index3D';
import { createTransform } from '../src/plugins/spatial/transform';
import { createTransform3D } from '../src/plugins/spatial/transform3D';
import { mulberry32 } from './bench-utils';

const rng = mulberry32(42);
const warmup = 40;
const measured = 200;
const runs = 7;
const radius = 40;

function positions(count: number, half: number) {
	return Array.from({ length: count }, (_, id) => ({
		id, x: rng() * 1024, y: rng() * 1024, z: rng() * 256,
		halfWidth: half, halfHeight: half, halfDepth: half,
	}));
}

type Records = ReturnType<typeof positions>;
const cover = positions(128, 8);
const roster = positions(512, 3);
const frames = Array.from({ length: warmup + measured }, (_, tick) => ({
	units: roster.map(item => ({ ...item, x: item.x + tick * (item.id % 3 - 1) })),
	queries: positions(64, 0),
}));

type Method = 'scan' | 'standalone' | 'plugin';

async function collection(method: Method, spatial3D: boolean, initial: Records, cellSize: number) {
	const ids: number[] = [];
	if (method === 'scan') {
		let records = initial;
		return {
			rebuild(next: Records) { records = next; },
			query({ x, y, z }: Records[number]) {
				ids.length = 0;
				for (const item of records) {
					const dx = Math.max(0, Math.abs(item.x - x) - item.halfWidth);
					const dy = Math.max(0, Math.abs(item.y - y) - item.halfHeight);
					const dz = spatial3D ? Math.max(0, Math.abs(item.z - z) - item.halfDepth) : 0;
					if (dx * dx + dy * dy + dz * dz <= radius * radius) ids.push(item.id);
				}
				return ids;
			},
			dispose() {},
		};
	}
	if (method === 'standalone') {
		const plane = createSpatialIndex<number>(cellSize);
		const space = createSpatialIndex3D<number>(cellSize);
		const index = spatial3D ? space : plane;
		index.rebuild(initial);
		return {
			rebuild: index.rebuild,
			query({ x, y, z }: Records[number]) {
				if (spatial3D) space.queryRadiusInto(x, y, z, radius, ids);
				else plane.queryRadiusInto(x, y, radius, ids);
				return ids;
			},
			dispose() {},
		};
	}

	// The prepared frame already holds world positions. Only install the
	// post-update rebuild. Include position sync and entity → domain mapping.
	const options = { cellSize, phases: ['postUpdate'] } as const;
	const builder = ECSpresso.create().disableChangeTracking();
	const plane = spatial3D ? undefined : builder.withPlugin(createSpatialIndexPlugin(options)).build();
	const space = spatial3D ? builder.withPlugin(createSpatialIndex3DPlugin(options)).build() : undefined;
	const world = plane ?? space;
	assert.ok(world);
	await world.initialize();
	const ranks: number[] = [];
	const transforms = initial.map(({ id, x, y, z, halfWidth }) => {
		const diameter = halfWidth * 2;
		if (plane) {
			const item = plane.spawn({ ...createTransform(x, y), aabbCollider: { width: diameter, height: diameter } });
			ranks[item.id] = id;
			return item.components.worldTransform;
		}
		assert.ok(space);
		const item = space.spawn({ ...createTransform3D(x, y, z), aabb3DCollider: { width: diameter, height: diameter, depth: diameter } });
		ranks[item.id] = id;
		return item.components.worldTransform3D;
	});
	world.update(0);
	const index = plane?.getResource('spatialIndex');
	const index3D = space?.getResource('spatialIndex3D');
	const matches: number[] = [];
	return {
		rebuild(next: Records) {
			for (const item of next) {
				const position = transforms[item.id];
				if (!position) throw new Error('Unexpected item ID');
				position.x = item.x;
				position.y = item.y;
				if ('z' in position) position.z = item.z;
			}
			world.update(0);
		},
		query({ x, y, z }: Records[number]) {
			matches.length = 0;
			if (index) index.queryRadiusInto(x, y, radius, matches);
			else index3D?.queryRadiusInto(x, y, z, radius, matches);
			ids.length = 0;
			for (const match of matches) {
				const id = ranks[match];
				if (id === undefined) throw new Error('Unexpected entity ID');
				ids.push(id);
			}
			return ids.sort((a, b) => a - b);
		},
		dispose() { return world.dispose(); },
	};
}

async function scenario(method: Method, spatial3D: boolean, searches: number) {
	const fixed = await collection(method, spatial3D, cover, 64);
	const moving = await collection(method, spatial3D, roster, 32);
	function step(frame: typeof frames[number], verify?: number[][]) {
		moving.rebuild(frame.units);
		for (let i = 0; i < searches; i++) {
			const position = frame.queries[i];
			if (!position) throw new Error('Missing query');
			const a = fixed.query(position);
			const b = moving.query(position);
			if (verify) verify.push([...a], [...b]);
		}
	}
	return { step, dispose() { return Promise.all([fixed.dispose(), moving.dispose()]); } };
}

for (const spatial3D of [false, true]) {
	for (const searches of [1, 64]) {
		const variants = (['scan', 'standalone', 'plugin'] as const).map(method => ({ method, times: new Array<number>() }));
		let expected: number[][] | undefined;
		for (const variant of variants) {
			const run = await scenario(variant.method, spatial3D, searches);
			try {
				const actual: number[][] = [];
				for (const frame of frames) run.step(frame, actual);
				if (expected) assert.deepEqual(actual, expected);
				else expected = actual;
			} finally {
				await run.dispose();
			}
		}
		const sample = frames.slice(warmup);
		for (let i = 0; i < runs; i++) {
			const offset = i % variants.length;
			for (const variant of variants.slice(offset).concat(variants.slice(0, offset))) {
				const run = await scenario(variant.method, spatial3D, searches);
				try {
					for (const frame of frames.slice(0, warmup)) run.step(frame);
					const start = Bun.nanoseconds();
					for (const frame of sample) run.step(frame);
					variant.times.push((Bun.nanoseconds() - start) / 1000 / measured);
				} finally {
					await run.dispose();
				}
			}
		}
		for (const { method, times } of variants) {
			const median = times.sort((a, b) => a - b)[Math.floor(runs / 2)];
			console.log(spatial3D ? '3D' : '2D', searches, method, median?.toFixed(2), 'median µs/tick');
		}
	}
}
