import { clearGrid, createGrid, gridQueryRect, insertEntity } from './spatial-hash';
import { clearGrid3D, createGrid3D, gridQueryBox3D, insertEntity3D } from './spatial-hash3D';

/** A center and optional axis-aligned half extents. Omitted extents are zero. */
export interface SpatialItem<Key extends PropertyKey> {
	readonly id: Key;
	readonly x: number;
	readonly y: number;
	readonly halfWidth?: number;
	readonly halfHeight?: number;
}

/** A 3D center and optional axis-aligned half extents. Omitted extents are zero. */
export interface SpatialItem3D<Key extends PropertyKey> extends SpatialItem<Key> {
	readonly z: number;
	readonly halfDepth?: number;
}

// Array element types are covariant. Check push as a function property so
// a buffer accepting only one member of a key union cannot receive the rest.
type IdBuffer<Key> = unknown[] & { push: (id: Key) => number };

/** Queries replace the output with inclusive bounds hits in rebuild order. */
export interface StandaloneSpatialIndex<in out Key extends PropertyKey> {
	/** Replace all entries. Duplicate IDs or invalid bounds throw and clear the index. */
	rebuild(items: Iterable<SpatialItem<Key>>): void;
	queryRectInto(minX: number, minY: number, maxX: number, maxY: number, out: IdBuffer<Key>): void;
	queryRadiusInto(x: number, y: number, radius: number, out: IdBuffer<Key>): void;
}

/** Queries replace the output with inclusive bounds hits in rebuild order. */
export interface StandaloneSpatialIndex3D<in out Key extends PropertyKey> {
	/** Replace all entries. Duplicate IDs or invalid bounds throw and clear the index. */
	rebuild(items: Iterable<SpatialItem3D<Key>>): void;
	queryBoxInto(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, out: IdBuffer<Key>): void;
	queryRadiusInto(x: number, y: number, z: number, radius: number, out: IdBuffer<Key>): void;
}

function checkCellSize(cellSize: number) {
	if (!Number.isFinite(cellSize) || cellSize <= 0 || !Number.isFinite(1 / cellSize)) {
		throw new RangeError('Expected a finite positive cell size with a finite reciprocal');
	}
}

// Unsafe coordinates can stall the grid loops when incrementing by one has no effect.
function cellCount(min: number, max: number, inv: number): number {
	const lo = Math.floor(min * inv);
	const hi = Math.floor(max * inv);
	if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || min > max) {
		throw new RangeError('Expected ordered bounds within safe integer cell coordinates');
	}
	return hi - lo + 1;
}

function extentCells(center: number, half: number, inv: number): number {
	if (!Number.isFinite(half) || half < 0) throw new RangeError('Expected nonnegative half extents');
	return cellCount(center - half, center + half, inv);
}

function axisDistance(center: number, half: number, point: number): number {
	return Math.max(0, center - half - point, point - (center + half));
}

// Compare squared lengths directly so integer boundary points stay inclusive.
// An exact power-of-two rescaling keeps even extreme radii safe to square.
function outsideRadius(radius: number, dx: number, dy: number, dz = 0): boolean {
	const scale = radius > 1e150 ? 2 ** -600 : radius < 1e-150 ? 2 ** 600 : 1;
	return (dx * scale) ** 2 + (dy * scale) ** 2 + (dz * scale) ** 2 > (radius * scale) ** 2;
}

function checkFootprint(cells: number) {
	if (cells > 1_000_000) throw new RangeError('Item spans more than 1,000,000 cells. Increase the cell size.');
}

function ascending(a: number, b: number) {
	return a - b;
}

// Dense slots are also input ranks. Neither game IDs nor grid traversal order
// leak into the other, and a reused grid never retains application records.
function createSnapshot<Key extends PropertyKey, Item extends SpatialItem<Key>>(
	clear: () => void, insert: (slot: number, item: Item) => void,
) {
	const keys: Key[] = [];
	const seen = new Set<Key>();
	const slots: number[] = [];

	function rebuild(items: Iterable<Item>) {
		clear();
		keys.length = 0;
		try {
			for (const item of items) {
				const { id } = item;
				if (typeof id !== 'number' && typeof id !== 'string' && typeof id !== 'symbol') {
					throw new TypeError('Expected a string, number or symbol spatial item ID');
				}
				if (seen.has(id)) throw new Error('Duplicate spatial item ID');
				seen.add(id);
				insert(keys.length, item);
				keys.push(id);
			}
		} catch (error) {
			keys.length = 0;
			clear();
			throw error;
		} finally {
			seen.clear();
		}
	}

	// Avoid walking vast empty regions when a scan would be cheaper.
	function scanInstead(cells: number): boolean {
		slots.length = 0;
		if (cells <= keys.length * 4) return false;
		for (let i = 0; i < keys.length; i++) slots.push(i);
		return true;
	}

	function write(out: IdBuffer<Key>, count: number, scanned: boolean) {
		out.length = 0;
		slots.length = count;
		if (!scanned && count > 1) slots.sort(ascending);
		for (const slot of slots) {
			const id = keys[slot];
			if (id !== undefined) out.push(id);
		}
	}
	return { rebuild, slots, scanInstead, write };
}

/** Create a caller-rebuilt rectangular grid for plain data. No world or colliders required. */
export function createSpatialIndex<Key extends PropertyKey>(cellSize = 64): StandaloneSpatialIndex<Key> {
	checkCellSize(cellSize);
	const grid = createGrid(cellSize);
	const inv = grid.invCellSize;
	const snapshot = createSnapshot<Key, SpatialItem<Key>>(
		() => clearGrid(grid),
		(slot, { x, y, halfWidth: w = 0, halfHeight: h = 0 }) => {
			checkFootprint(extentCells(x, w, inv) * extentCells(y, h, inv));
			insertEntity(grid, slot, x, y, w, h);
		},
	);

	function query(minX: number, minY: number, maxX: number, maxY: number, out: IdBuffer<Key>, cx = 0, cy = 0, radius?: number) {
		const cells = cellCount(minX, maxX, inv) * cellCount(minY, maxY, inv);
		const { slots } = snapshot;
		const scanned = snapshot.scanInstead(cells);
		if (!scanned) gridQueryRect(grid, minX, minY, maxX, maxY, slots);
		let count = 0;
		for (const slot of slots) {
			const entry = grid.entries[slot];
			if (!entry) continue;
			const { x, y, halfW: w, halfH: h } = entry;
			if (x + w < minX || y + h < minY || x - w > maxX || y - h > maxY) continue;
			if (radius !== undefined && outsideRadius(radius, axisDistance(x, w, cx), axisDistance(y, h, cy))) continue;
			slots[count++] = slot;
		}
		snapshot.write(out, count, scanned);
	}
	return {
		rebuild: snapshot.rebuild,
		queryRectInto: query,
		queryRadiusInto(x, y, radius, out) {
			if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Expected nonnegative radius');
			query(x - radius, y - radius, x + radius, y + radius, out, x, y, radius);
		},
	};
}

/** Create a caller-rebuilt 3D grid for plain data. No world or colliders required. */
export function createSpatialIndex3D<Key extends PropertyKey>(cellSize = 64): StandaloneSpatialIndex3D<Key> {
	checkCellSize(cellSize);
	const grid = createGrid3D(cellSize);
	const inv = grid.invCellSize;
	const snapshot = createSnapshot<Key, SpatialItem3D<Key>>(
		() => clearGrid3D(grid),
		(slot, { x, y, z, halfWidth: w = 0, halfHeight: h = 0, halfDepth: d = 0 }) => {
			checkFootprint(extentCells(x, w, inv) * extentCells(y, h, inv) * extentCells(z, d, inv));
			insertEntity3D(grid, slot, x, y, z, w, h, d);
		},
	);

	function query(
		minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
		out: IdBuffer<Key>, cx = 0, cy = 0, cz = 0, radius?: number,
	) {
		const cells = cellCount(minX, maxX, inv) * cellCount(minY, maxY, inv) * cellCount(minZ, maxZ, inv);
		const { slots } = snapshot;
		const scanned = snapshot.scanInstead(cells);
		if (!scanned) gridQueryBox3D(grid, minX, minY, minZ, maxX, maxY, maxZ, slots);
		let count = 0;
		for (const slot of slots) {
			const entry = grid.entries[slot];
			if (!entry) continue;
			const { x, y, z, halfW: w, halfH: h, halfD: d } = entry;
			if (x + w < minX || y + h < minY || z + d < minZ || x - w > maxX || y - h > maxY || z - d > maxZ) continue;
			if (radius !== undefined && outsideRadius(
				radius, axisDistance(x, w, cx),
				axisDistance(y, h, cy),
				axisDistance(z, d, cz),
			)) continue;
			slots[count++] = slot;
		}
		snapshot.write(out, count, scanned);
	}
	return {
		rebuild: snapshot.rebuild,
		queryBoxInto: query,
		queryRadiusInto(x, y, z, radius, out) {
			if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Expected nonnegative radius');
			query(x - radius, y - radius, z - radius, x + radius, y + radius, z + radius, out, x, y, z, radius);
		},
	};
}
