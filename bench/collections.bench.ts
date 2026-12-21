/** Run from the repository root with bun bench/collections.bench.ts. */
import assert from 'node:assert/strict';
import { heapSize } from 'bun:jsc';
import { mulberry32, printRow } from './bench-utils';
import { createDiff, verifyDiff } from './collection-diff';
import { lookup, passes, queryOrder, resourceOrder, verifyReads } from './collection-reads';
import type { Frame, Item, Workload } from './collection-types';

const warmup = 12;
const measured = 48;
const runs = 5;
const seed = 42;
const widths = [5, 5, 11, 11, 9, 9, 9, 9, 7, 6, 6, 6, 6];

// Build inputs once, outside the timers. Only replacement objects change
// identity. Rotation changes the desired list order independently of rank.
function scenario(size: number, editsPerFrame: number) {
	const random = mulberry32(seed);
	let key = 0;
	function nextItem(): Item {
		return { key: ++key, rank: Math.floor(random() * 8) };
	}
	const initial = Array.from({ length: size }, nextItem);
	const slots = [...initial];
	const frames = Array.from({ length: warmup + measured }, (_, tick): Frame => {
		const start = Math.floor(random() * size);
		const edits = Array.from({ length: editsPerFrame }, (_, i) => {
			const slot = (start + i) % size;
			const item = nextItem();
			slots[slot] = item;
			return { slot, item };
		});
		const offset = editsPerFrame ? (tick + 1) % size : 0;
		const items = slots.slice(offset).concat(slots.slice(0, offset));
		const keys = Array.from({ length: 64 }, (_, i) => {
			if (i % 4 === 3) return key + 1; // valid, absent
			const item = slots[Math.floor(random() * size)];
			assert.ok(item);
			return item.key;
		});
		return { items, edits, keys };
	});
	return { initial, frames };
}

type Methods = Record<string, (items: readonly Item[]) => Workload>;

async function compare(
	task: string, methods: Methods, initial: readonly Item[], frames: readonly Frame[], edits: number,
) {
	const variants = Object.entries(methods).map(([name, create]) => ({
		name, create, times: new Array<number>(), heap: new Array<number>(), counts: new Array<number>(),
	}));

	// Compare complete outputs at every step, including warmup. Collect one
	// frame of diagnostics in this pass so timed runs can leave them off.
	const reference: number[][] = [];
	for (const variant of variants) {
		const run = variant.create(initial);
		try {
			await run.world.initialize();
			run.world.enableDiagnostics(true);
			for (const [i, frame] of frames.entries()) {
				const output = run.step(frame);
				const expected = reference[i];
				if (expected) assert.deepEqual(output, expected, `${task} ${variant.name} frame ${i}`);
				else reference.push([...output]);
			}
			const stats = run.world.diagnosticsFrame;
			assert.ok(stats);
			assert.equal(stats.entityCount, variant.create === resourceOrder ? 0 : initial.length);
			variant.counts.push(stats.queries, stats.rows, stats.changeMarks, stats.created, stats.removed);
		} finally {
			await run.world.dispose();
		}
	}

	const before = frames.slice(0, warmup);
	const sample = frames.slice(warmup);
	for (let i = 0; i < runs; i++) {
		const offset = i % variants.length;
		for (const variant of variants.slice(offset).concat(variants.slice(0, offset))) {
			const run = variant.create(initial);
			try {
				await run.world.initialize();
				for (const frame of before) run.step(frame);
				Bun.gc(true);
				const heap = heapSize();
				const start = Bun.nanoseconds();
				for (const frame of sample) run.step(frame);
				variant.times.push((Bun.nanoseconds() - start) / 1000 / sample.length);
				Bun.gc(true);
				variant.heap.push((heapSize() - heap) / 1024);
			} finally {
				await run.world.dispose();
			}
		}
	}
	for (const { name, times, heap, counts } of variants) {
		printRow([
			String(initial.length), String(edits), task, name,
			Math.min(...times).toFixed(2), median(times).toFixed(2), Math.max(...times).toFixed(2),
			median(heap).toFixed(1), ...counts.map(String),
		], widths);
	}
}

function median(values: number[]) {
	const mid = values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
	assert.ok(mid !== undefined);
	return mid;
}

await verifyReads();
await verifyDiff();
console.log(`Bun ${Bun.version}, seed ${seed}, ${passes} traversals, ${runs} runs of ${warmup} warmup + ${measured} timed updates`);
console.log('Microseconds/update, median live heap change per run, final verification frame diagnostics');
printRow(['size', 'edits', 'task', 'method', 'min', 'median', 'max', 'heap KiB', 'queries', 'rows', 'marks', 'added', 'gone'], widths);
for (const size of [32, 256, 1024]) {
	for (const edits of [0, 1, size / 4]) {
		const { initial, frames } = scenario(size, edits);
		await compare('order', {
			resource: resourceOrder,
			registered: items => queryOrder(items, true),
			scratch: items => queryOrder(items, false),
		}, initial, frames, edits);
		for (const reads of [4, 64]) {
			const requests = frames.map(frame => ({ ...frame, keys: frame.keys.slice(0, reads) }));
			await compare(`lookup x${reads}`, {
				scan: items => lookup(items, false),
				index: items => lookup(items, true),
			}, initial, requests, edits);
		}
		await compare('replace', {
			scans: items => createDiff(items, false),
			diff: items => createDiff(items, true),
		}, initial, frames, edits);
	}
}
