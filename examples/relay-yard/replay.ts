import assert from 'node:assert/strict';
import ECSpresso from 'ecspresso';
import { initialYard, step, type Signal } from './yard';
import { interval, receiver, schedule } from './schedule';

const direct = initialYard();
const signals: Signal[] = [];
const display = receiver();
const command = (tick: number) => tick % 7 === 2 ? 'hold' : 'advance';
const world = ECSpresso.create().withFixedTimestep(interval)
	.withPlugin(schedule(command, signal => {
		signals.push(signal);
		display.emit(signal);
	}, yard => {
		const expected: Signal[] = [];
		step(direct, command(direct.tick), event => expected.push(event));
		// Compare here, inside every step, so a later step cannot hide a divergence.
		assert.deepEqual({ yard, signals }, { yard: direct, signals: expected }, `First divergence at tick ${direct.tick}`);
		assert.equal(display.beam?.tick, direct.tick);
		signals.length = 0;
	}))
	.build();
try {
	await world.initialize();
	const yard = world.getResource('yard');
	const view = world.spawn({ cartView: 'B' });
	world.update(interval / 2);
	assert.equal(yard.tick, 0);
	world.update(interval / 2);
	assert.deepEqual(yard.slots, { A: 2, B: 1, C: 0 });
	assert.equal(display.beam?.cart, 'B');
	world.removeEntity(view.id);
	world.update(3 * interval);
	assert.equal(yard.tick, 4);
	assert.equal(world.getResource('yard'), yard);
	assert.equal(display.beam?.cart, 'B');
	world.spawn({ cartView: 'B' });
	for (const dt of [0, 0.25, 0.75, 1, 2, 2, 2, 2]) world.update(dt);
	assert.equal(world.completedFixedSteps, 24);
	console.log('All 24 steps and scanner results agree', yard);
} finally {
	await world.dispose();
}
