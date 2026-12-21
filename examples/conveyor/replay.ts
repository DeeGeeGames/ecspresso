import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createConveyor, grouped, project, script, stepSeconds, type Input } from './conveyor';

interface Scenario {
	version: 1;
	seed: number;
	inputs: readonly Input[];
}

function parseInput(value: unknown, index: number): Input {
	if (typeof value !== 'object' || !value
		|| !('accept' in value) || !(value.accept === null || (typeof value.accept === 'string' && value.accept.length > 0))
		|| !('advance' in value) || (value.advance !== 1 && value.advance !== 2)
		|| !('stopped' in value) || typeof value.stopped !== 'boolean') {
		throw new Error(`Invalid conveyor input at index ${index}`);
	}
	return { accept: value.accept, advance: value.advance, stopped: value.stopped };
}

function parseScenario(value: unknown): Scenario {
	if (typeof value !== 'object' || !value || !('version' in value) || value.version !== 1) {
		throw new Error('Expected conveyor scenario version 1');
	}
	if (!('seed' in value) || typeof value.seed !== 'number' || !Number.isInteger(value.seed)
		|| value.seed < 0 || value.seed > 0xffffffff) throw new Error('Expected a uint32 seed');
	if (!('inputs' in value) || !Array.isArray(value.inputs) || !value.inputs.length) {
		throw new Error('Expected a nonempty input array');
	}
	return { version: 1, seed: value.seed, inputs: Array.from(value.inputs, parseInput) };
}

// Example-only seeded lane assignment. Restart the stream for every run.
function laneSource(seed: number) {
	let state = seed;
	return function random() {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

async function replay(data: unknown, frames: readonly number[]) {
	const { inputs, seed } = parseScenario(data);
	const trace: ReturnType<typeof project>[] = [];
	const world = createConveyor(index => {
		const input = inputs[index];
		if (!input) throw new Error(`Replay has no input for step ${index}`);
		return input;
	}, laneSource(seed), (index, belt) => {
		assert.equal(index, trace.length);
		trace.push(project(belt));
	});
	try {
		await world.initialize();
		let elapsed = 0;
		for (const dt of frames) {
			if (!Number.isFinite(dt) || dt < 0) throw new Error('Invalid frame duration');
			elapsed += dt;
			world.update(dt);
			const due = Math.floor(elapsed / stepSeconds);
			if (world.completedFixedSteps < due) {
				throw new Error(`Catch-up cap: expected ${due} steps, completed ${world.completedFixedSteps}`);
			}
		}
		if (trace.length !== inputs.length) throw new Error('Incomplete frame schedule');
		return { seed, inputs, trace };
	} finally {
		await world.dispose();
	}
}

type Run = Awaited<ReturnType<typeof replay>>;

function firstDifference(expected: Run, actual: Run) {
	for (let index = 0; index < Math.max(expected.trace.length, actual.trace.length); index++) {
		if (isDeepStrictEqual(expected.trace[index], actual.trace[index])) continue;
		return {
			index, seed: actual.seed, input: actual.inputs[index],
			expected: expected.trace[index], actual: actual.trace[index],
		};
	}
	return null;
}

const original: Scenario = { version: 1, seed: 42, inputs: script };
const imported: unknown = JSON.parse(JSON.stringify(original));
const single = await replay(imported, script.map(() => stepSeconds));
const batched = await replay(imported, grouped);
assert.equal(firstDifference(single, batched), null);
const altered = await replay({
	...original,
	inputs: script.map((input, index) => index === 1 ? { ...input, advance: 2 } : input),
}, grouped);
const difference = firstDifference(single, altered);
assert.equal(difference?.index, 1);
assert.deepEqual(single.trace.at(-1), altered.trace.at(-1));
console.log('First difference', JSON.stringify(difference));
console.log('Final deliveries agree', altered.trace.at(-1)?.deliveries);

await assert.rejects(replay({ ...original, version: 2 }, grouped), /version 1/);
await assert.rejects(replay({ ...original, inputs: [null] }, grouped), /index 0/);
await assert.rejects(replay({ ...original, inputs: [...script, ...script, ...script] }, [12 * stepSeconds]),
	/expected 12 steps, completed 8/);
