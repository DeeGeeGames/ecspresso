import assert from 'node:assert/strict';
import ECSpresso from '../src';
import { workload, type Frame, type Item } from './collection-types';

function checkKeys(items: readonly Item[]) {
	const keys = new Set<number>();
	for (const item of items) {
		if (keys.has(item.key)) throw new Error(`Duplicate item key: ${item.key}`);
		keys.add(item.key);
	}
}

export function createDiff(initial: readonly Item[], indexed: boolean) {
	checkKeys(initial);
	const world = ECSpresso.create().withComponentTypes<{ item: Item }>().build();
	for (const item of initial) world.spawn({ item });
	let desired = initial;
	const output: number[] = [];

	world.addSystem('replace')
		.addQuery('current', { with: ['item'] })
		.runWhenEmpty()
		.setProcess(({ queries: { current } }) => {
			// Keys must be unique, but retention is by object identity in both runs.
			checkKeys(desired);
			output.length = 0;
			if (indexed) {
				const remaining = new Map<Item, number>();
				for (const entity of current) remaining.set(entity.components.item, entity.id);
				for (const item of desired) {
					const id = remaining.get(item);
					if (id !== undefined) remaining.delete(item);
					output.push(id ?? world.spawn({ item }).id);
				}
				for (const id of remaining.values()) world.removeEntity(id);
				return;
			}
			for (const item of desired) {
				const match = current.find(entity => entity.components.item === item);
				output.push(match?.id ?? world.spawn({ item }).id);
			}
			for (const entity of current) {
				if (!desired.includes(entity.components.item)) world.removeEntity(entity.id);
			}
		});
	return workload(world, output, frame => { desired = frame.items; });
}

export async function verifyDiff(): Promise<void> {
	const a = { key: 1, rank: 0 };
	const b = { key: 2, rank: 0 };
	const c = { key: 3, rank: 0 };
	const d = { key: 4, rank: 0 };
	function frame(...items: Item[]): Frame {
		return { items, edits: [], keys: [] };
	}

	for (const indexed of [false, true]) {
		const run = createDiff([a, b, c], indexed);
		const { world } = run;
		try {
			await world.initialize();
			const [first, second, third] = run.step(frame(a, b, c));
			assert.ok(first !== undefined && second !== undefined && third !== undefined);
			const events: string[] = [];
			world.addReactiveQuery('membership', {
				with: ['item'],
				onEnter: ({ entity }) => events.push(`enter ${entity.components.item.key}`),
				onExit: ({ entityId }) => events.push(`exit ${entityId}`),
			});
			events.length = 0; // Ignore existing matches.
			assert.throws(() => run.step(frame(d, a, { ...a })), /Duplicate item key/);
			assert.equal(events.length, 0);
			assert.deepEqual(run.step(frame(c, a, b)), [third, first, second]);
			assert.equal(events.length, 0);

			// A later reader in the same phase sees immediate changes. Commands
			// issued here become visible (including notifications) by postUpdate.
			world.addSystem('queue').setPriority(-1).setProcess(() => {
				assert.equal(world.getEntity(second), undefined);
				world.commands.spawn({ item: b });
				world.commands.removeEntity(first);
				assert.equal(world.getComponent(first, 'item'), a);
				assert.equal(world.entityCount, 3);
				assert.deepEqual(events, ['enter 4', `exit ${second}`]);
				events.push('update');
			});
			world.addSystem('observe').inPhase('postUpdate').setProcess(() => {
				assert.equal(world.getEntity(first), undefined);
				assert.equal(world.entityCount, 3);
				events.push('postUpdate');
			});
			const ids = run.step(frame(c, d, a));
			assert.deepEqual(events, ['enter 4', `exit ${second}`, 'update', 'enter 2', `exit ${first}`, 'postUpdate']);
			assert.equal(ids[0], third);
			assert.equal(ids[2], first);
			const added = ids[1];
			assert.ok(added !== undefined);
			assert.equal(world.getComponent(added, 'item'), d);
		} finally {
			await world.dispose();
		}
	}
}
