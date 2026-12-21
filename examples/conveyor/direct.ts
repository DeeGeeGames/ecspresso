import assert from 'node:assert/strict';
import { createConveyor, emptyBelt, grouped, project, script, step, stepSeconds, type Input } from './conveyor';

function inputAt(index: number): Input {
	const input = script[index];
	if (!input) throw new Error(`Missing step ${index}`);
	return input;
}

function laneZero() {
	return 0;
}

async function compareSteps() {
	let direct = emptyBelt();
	const expected = script.map(input => {
		direct = step(direct, input, laneZero);
		return project(direct);
	});
	assert.deepEqual(expected.map(belt => belt.deliveries), [[], [], ['A'], ['A', 'B']]);
	assert.deepEqual(expected[0]?.parcels, [{ id: 'A', lane: 0, position: 1 }]);
	assert.equal(step(direct, { ...inputAt(0), stopped: true }, laneZero), direct);

	const actual: ReturnType<typeof project>[] = [];
	const world = createConveyor(index => inputAt(index % script.length), laneZero, (_, belt) => actual.push(project(belt)));
	try {
		await world.initialize();
		const panel = world.spawn({ display: { delivered: 0 } });
		const counts = grouped.map(dt => {
			const before = world.completedFixedSteps;
			world.update(dt);
			if (world.completedFixedSteps === 1) world.removeEntity(panel.id);
			return world.completedFixedSteps - before;
		});
		assert.deepEqual(counts, [0, 1, 3]);
		assert.deepEqual(actual, expected);
		console.log(JSON.stringify({ counts, actual }));

		// A group pause skips gameplay while the world step counter advances.
		world.disableSystemGroup('gameplay');
		world.update(4 * stepSeconds);
		assert.equal(actual.length, 4);
		assert.equal(world.completedFixedSteps, 8);
		world.enableSystemGroup('gameplay');
		world.update(stepSeconds);
		assert.deepEqual(actual[4]?.parcels, expected[0]?.parcels);
		assert.deepEqual(actual[4]?.deliveries, ['A', 'B']);
	} finally {
		await world.dispose();
	}
}

function time(label: string, run: () => void) {
	for (let i = 0; i < 1_000; i++) run();
	const start = performance.now();
	for (let i = 0; i < 25_000; i++) run();
	console.log(`${label}: ${(performance.now() - start).toFixed(2)} ms per 100,000 steps`);
}

async function benchmark() {
	const world = createConveyor(index => inputAt(index % script.length), laneZero);
	try {
		await world.initialize();
		const simulation = world.getResource('simulation');
		const run = () => {
			simulation.belt = emptyBelt();
			world.update(4 * stepSeconds);
		};
		let direct = emptyBelt();
		time('Direct', () => {
			direct = emptyBelt();
			for (const input of script) direct = step(direct, input, laneZero);
		});
		time('World including scheduling and empty display query', run);
		assert.deepEqual(simulation.belt, direct);
		const panel = world.spawn({ display: { delivered: 0 } });
		time('World including display writes', run);
		assert.deepEqual(simulation.belt, direct);
		assert.equal(world.getComponent(panel.id, 'display')?.delivered, 2);
	} finally {
		await world.dispose();
	}
}

await compareSteps();
await benchmark();
