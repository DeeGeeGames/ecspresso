import assert from 'node:assert/strict';
import ECSpresso, { type FilteredEntity } from '../src';
import { workload, type Frame, type Item, type Workload } from './collection-types';

type Components = { item: Item };
type Row = FilteredEntity<Components, 'item'>;
export const passes = 4;

function entities(initial: readonly Item[]) {
	const world = ECSpresso.create().withComponentTypes<Components>().build();
	const ids = initial.map(item => world.spawn({ item }).id);
	let edits: Frame['edits'] = [];
	world.addSystem('edit').inPhase('preUpdate').setProcess(() => {
		for (const { slot, item } of edits) {
			const id = ids[slot];
			if (id === undefined) throw new Error('Unknown slot');
			world.entityManager.addComponent(id, 'item', item);
		}
	});
	return { world, ids, prepare(frame: Frame) { edits = frame.edits; } };
}

function compare(a: Readonly<Item>, b: Readonly<Item>) {
	return a.rank - b.rank || a.key - b.key;
}

export function resourceOrder(initial: readonly Item[]): Workload {
	const slots = [...initial];
	const ordered = initial.toSorted(compare);
	const output: number[] = [];
	let edits: Frame['edits'] = [];
	const world = ECSpresso.create().withResource('items', { slots, ordered }).build();
	world.addSystem('read').withResources(['items']).setProcess(({ resources }) => {
		const { slots, ordered } = resources.items;
		if (edits.length) {
			for (const { slot, item } of edits) slots[slot] = item;
			ordered.length = 0;
			for (const item of slots) ordered.push(item);
			ordered.sort(compare);
		}
		output.length = 0;
		for (let i = 0; i < passes; i++) {
			for (const item of ordered) output.push(item.key);
		}
	});
	return workload(world, output, frame => { edits = frame.edits; });
}

export function queryOrder(initial: readonly Item[], registered: boolean) {
	const { world, ids, prepare } = entities(initial);
	const output: number[] = [];
	const scratch: Row[] = [];
	function read() {
		scratch.sort((a, b) => compare(a.components.item, b.components.item));
		output.length = 0;
		for (let i = 0; i < passes; i++) {
			for (const row of scratch) output.push(row.components.item.key);
		}
	}
	const reader = world.addSystem('read');
	if (registered) {
		reader.addQuery('rows', { with: ['item'] }).runWhenEmpty().setProcess(({ queries }) => {
			scratch.length = 0;
			for (const row of queries.rows) scratch.push(row);
			read();
		});
	} else {
		reader.setProcess(() => {
			world.entityManager.getEntitiesWithQueryInto(scratch, ['item']);
			read();
		});
	}
	return { ...workload(world, output, prepare), ids };
}

function keyOf(item: Readonly<Item>) {
	if (!Number.isSafeInteger(item.key) || item.key < 1) throw new Error('Invalid item key');
	return item.key;
}

// Keys are unique positive integers owned by the writer. Readers run only
// after refresh. A reactive exit alone cannot detect an edited key.
function indexItems(world: ReturnType<typeof entities>['world']) {
	const byKey = new Map<number, number>();
	const previous = new Map<number, number>();
	function forget(id: number) {
		const key = previous.get(id);
		if (key === undefined) return;
		byKey.delete(key);
		previous.delete(id);
	}
	world.addReactiveQuery('members', { with: ['item'], onExit: ({ entityId }) => forget(entityId) });
	world.addSystem('refresh').addQuery('dirty', { with: ['item'], changed: ['item'] })
		.setProcess(({ queries: { dirty } }) => {
			// Forget the whole batch first so two rows can trade keys.
			for (const row of dirty) forget(row.id);
			for (const row of dirty) {
				const key = keyOf(row.components.item);
				if (byKey.has(key)) throw new Error('Duplicate item key');
				byKey.set(key, row.id);
				previous.set(row.id, key);
			}
		});
	return { byKey, previous };
}

export function lookup(initial: readonly Item[], indexed: boolean): Workload {
	const { world, prepare } = entities(initial);
	const output: number[] = [];
	let keys: readonly number[] = [];
	const reader = world.addSystem('read').inPhase('postUpdate');
	if (indexed) {
		const { byKey } = indexItems(world);
		reader.setProcess(() => {
			output.length = 0;
			for (const key of keys) output.push(byKey.get(key) ?? -1);
		});
	} else {
		reader.addQuery('rows', { with: ['item'] }).runWhenEmpty().setProcess(({ queries }) => {
			output.length = 0;
			for (const key of keys) {
				const match = queries.rows.find(row => row.components.item.key === key);
				output.push(match?.id ?? -1);
			}
		});
	}
	return workload(world, output, frame => {
		prepare(frame);
		keys = frame.keys;
	});
}

export async function verifyReads(): Promise<void> {
	const items = [{ key: 1, rank: 2 }, { key: 2, rank: 2 }];
	const frame = { items, edits: [], keys: [] };
	for (const registered of [false, true]) {
		const run = queryOrder(items, registered);
		const { world, ids } = run;
		try {
			await world.initialize();
			const first = ids[0];
			assert.ok(first !== undefined);
			const expected = Array.from({ length: passes }, () => [1, 2]).flat();
			assert.deepEqual(run.step(frame), expected);
			world.entityManager.removeComponent(first, 'item');
			assert.deepEqual(run.step(frame), Array.from({ length: passes }, () => 2));
			world.entityManager.addComponent(first, 'item', { key: 1, rank: 2 });
			assert.deepEqual(run.step(frame), expected);
		} finally {
			await world.dispose();
		}
	}

	const { world, ids } = entities(items);
	const { byKey, previous } = indexItems(world);
	try {
		await world.initialize();
		const [a, b] = ids;
		assert.ok(a !== undefined && b !== undefined);
		world.update(0);
		world.entityManager.addComponent(a, 'item', { key: 3, rank: 0 });
		world.update(0);
		assert.equal(byKey.has(1), false);
		assert.equal(byKey.get(3), a);
		world.mutateComponent(a, 'item', () => {}); // conservative mark
		world.update(0);
		assert.equal(byKey.get(3), a);
		assert.throws(() => world.mutateComponent(a, 'item', item => {
			item.key = 2;
			throw new Error('Partial edit');
		}), /Partial edit/);
		world.mutateComponent(b, 'item', item => { item.key = 3; });
		world.update(0);
		assert.deepEqual(byKey, new Map([[2, a], [3, b]]));
		world.entityManager.removeComponent(a, 'item');
		assert.equal(byKey.has(2), false);
		world.entityManager.addComponent(a, 'item', { key: NaN, rank: 0 });
		assert.throws(() => world.update(0), /Invalid item key/);
		world.mutateComponent(a, 'item', item => { item.key = 4; });
		world.update(0);
		assert.equal(byKey.get(4), a);
		world.removeEntity(a);
		assert.equal(byKey.has(4), false);
	} finally {
		await world.dispose();
	}
	assert.equal(byKey.size, 0);
	assert.equal(previous.size, 0);
}
