import { parseArgs } from 'node:util';
import type ECSpresso from '../src';
import { mulberry32 } from './bench-utils';

const WARMUP = 30;
const SEED = 0xc0ffee;

export function physicsArgs(dimension: '2D' | '3D') {
	const { values } = parseArgs({
		options: {
			frames: { type: 'string', default: '300' },
			count: { type: 'string', default: '1000' },
			dt: { type: 'string', default: String(1 / 60) },
			worldW: { type: 'string', default: dimension === '2D' ? '800' : '80' },
			worldH: { type: 'string', default: dimension === '2D' ? '600' : '60' },
			worldD: { type: 'string', default: '80' },
			radius: { type: 'string', default: dimension === '2D' ? '10' : '1' },
			spatial: { type: 'boolean' },
			'no-spatial': { type: 'boolean' },
			compare: { type: 'boolean' },
		},
	});
	if ([values.spatial, values['no-spatial'], values.compare].filter(Boolean).length > 1) {
		throw new Error('Choose one of --compare, --spatial or --no-spatial');
	}
	const frames = Number(values.frames);
	const count = Number(values.count);
	const dt = Number(values.dt);
	const radius = Number(values.radius);
	const worldW = Number(values.worldW);
	const worldH = Number(values.worldH);
	const worldD = Number(values.worldD);
	if (![frames, count].every(n => Number.isSafeInteger(n) && n > 0)) {
		throw new Error('Frames and count must be positive integers');
	}
	if (![dt, radius].every(n => Number.isFinite(n) && n > 0)) {
		throw new Error('Timestep and radius must be finite and positive');
	}
	const size = dimension === '2D' ? [worldW, worldH] : [worldW, worldH, worldD];
	if (!size.every(n => Number.isFinite(n) && n >= 2 * radius)) {
		throw new Error('The world must fit a ball on every axis');
	}
	const mode: 'compare' | 'brute' | 'indexed' = values.compare ? 'compare' : values['no-spatial'] ? 'brute' : 'indexed';
	console.log(`\n${dimension} physics · ${size.join('×')} · radius=${radius} · count=${count}`);
	console.log(`  seed=${SEED}  warmup=${WARMUP}  frames=${frames}  dt=${dt}`);
	return { frames, count, dt, radius, worldW, worldH, worldD, mode };
}

export function bounceAxis<K extends string>(
	position: Record<K, number>, velocity: Record<K, number>, axis: K, radius: number, size: number,
) {
	if (position[axis] < radius) {
		position[axis] = radius;
		velocity[axis] = Math.abs(velocity[axis]) * 0.9;
	} else if (position[axis] > size - radius) {
		position[axis] = size - radius;
		velocity[axis] = -Math.abs(velocity[axis]) * 0.9;
	}
}

type Vector = { x: number; y: number; z?: number };
type PhysicsWorld = {
	ecs: Pick<ECSpresso, 'update' | 'entityCount' | 'completedFixedSteps' | 'phaseTimings' | 'systemTimings' | 'dispose'>;
	bodies: readonly { position: Vector; velocity: Vector; world: Vector }[];
	contacts: number;
};

// Contacts change positions as they are resolved. Different pair traversal orders
// can otherwise turn two identical seeds into different scenes within a few steps.
function syncBodies(source: PhysicsWorld, target: PhysicsWorld) {
	for (let i = 0; i < source.bodies.length; i++) {
		const from = source.bodies[i];
		const to = target.bodies[i];
		if (!from || !to) throw new Error('Mismatched benchmark populations');
		Object.assign(to.position, from.position);
		Object.assign(to.velocity, from.velocity);
		Object.assign(to.world, from.world);
	}
}

function createSample(label: string, world: PhysicsWorld) {
	const timings = new Map<string, number>();
	let totalMs = 0;
	let startSteps = 0;
	function begin() {
		startSteps = world.ecs.completedFixedSteps;
		world.contacts = 0;
	}
	function measure(dt: number) {
		const { ecs } = world;
		const start = Bun.nanoseconds();
		ecs.update(dt);
		totalMs += (Bun.nanoseconds() - start) / 1e6;
		for (const [name, ms] of Object.entries(ecs.phaseTimings)) timings.set(name, (timings.get(name) ?? 0) + ms);
		for (const [name, ms] of ecs.systemTimings) timings.set(name, (timings.get(name) ?? 0) + ms);
	}
	function report(frames: number) {
		const steps = world.ecs.completedFixedSteps - startSteps;
		if (steps !== frames) throw new Error(`Expected ${frames} physics steps, got ${steps}`);
		console.log(`  ${label} · ${world.ecs.entityCount} bodies · ${steps} steps · ${world.contacts} contacts`);
		console.log(`    ${totalMs.toFixed(1)} ms total · ${(totalMs / frames).toFixed(3)} ms/update`);
		console.log('    Mean phase and system times per update');
		for (const [name, ms] of timings) console.log(`      ${name.padEnd(36)} ${(ms / frames).toFixed(3)} ms`);
	}
	return { world, begin, measure, report };
}

export async function runPhysics(
	{ mode, dt, frames }: ReturnType<typeof physicsArgs>,
	build: (spatial: boolean, rng: () => number) => Promise<PhysicsWorld>,
) {
	const spatial = mode !== 'brute';
	const first = createSample(spatial ? 'Indexed' : 'Brute force', await build(spatial, mulberry32(SEED)));
	const samples = [first];
	try {
		if (mode === 'compare') {
			console.log('  Paired inputs from indexed simulation, alternating timing order');
			console.log('  Contact counts can differ as pairs resolve in different orders within a step.');
			samples.push(createSample('Brute force', await build(false, mulberry32(SEED))));
		}
		const second = samples[1];
		for (let i = 0; i < WARMUP; i++) {
			if (second) syncBodies(first.world, second.world);
			for (const sample of samples) sample.world.ecs.update(dt);
		}
		Bun.gc(true);
		const heapBefore = process.memoryUsage().heapUsed;
		for (const sample of samples) sample.begin();
		for (let i = 0; i < frames; i++) {
			if (second) syncBodies(first.world, second.world);
			if (second && i % 2 === 1) second.measure(dt);
			first.measure(dt);
			if (second && i % 2 === 0) second.measure(dt);
		}
		const heapDelta = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
		for (const sample of samples) sample.report(frames);
		if (!second) console.log(`  Process heap change: ${heapDelta.toFixed(2)} MiB`);
	} finally {
		await Promise.all(samples.map(sample => sample.world.ecs.dispose()));
	}
}
