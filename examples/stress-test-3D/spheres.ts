import { mulberry32 } from '../../bench/bench-utils';
import { COLORS, createBenchmarkControls, type Benchmark, type StartOptions } from '../stress-test/shared';

export const BOX_HALF = 120;
export const RADIUS = 0.4;
export const CELL_SIZE = 4;
export const DRAG = 0.005;
export const RESTITUTION = 0.85;
const SPAWN_RATE = 3;
const SPAWN_HEIGHT = BOX_HALF - RADIUS - 0.5;
const SPAWN_JITTER = BOX_HALF * 0.6;
const SEED = 0xc0ffee;
const initialOrbit = { azimuth: 0.6, elevation: 0.4, distance: 140 };
const maxElevation = Math.PI / 2 - 0.001;

export type SceneOptions = StartOptions & { indexed: boolean; label: string };

type Adapter = Omit<Benchmark, 'reset' | 'label'> & {
	surface: HTMLElement;
	spawn: (x: number, y: number, z: number, vx: number, vy: number, vz: number, colorIndex: number) => void;
	clear: () => void;
	setOrbit: (azimuth: number, elevation: number, distance: number) => void;
};

export function createSphereScene(options: SceneOptions, adapter: Adapter) {
	const { surface } = adapter;
	let rng = mulberry32(SEED);
	let count = 0;
	let pointer: PointerEvent | undefined;
	const orbit = { ...initialOrbit };

	function scatter() { return (rng() - 0.5) * SPAWN_JITTER * 2; }

	function spawn(x: number, y: number, z: number) {
		const color = Math.floor(rng() * COLORS.length);
		// Use Bevy's initial precision for both engines, before either solver runs.
		adapter.spawn(
			Math.fround(x), Math.fround(y), Math.fround(z),
			Math.fround((rng() - 0.5) * 30), Math.fround((rng() - 0.5) * 10), Math.fround((rng() - 0.5) * 30),
			color,
		);
		count++;
	}

	function updateCamera() {
		adapter.setOrbit(orbit.azimuth, orbit.elevation, orbit.distance);
	}

	function reset(target: number) {
		adapter.clear();
		rng = mulberry32(SEED);
		count = 0;
		Object.assign(orbit, initialOrbit);
		updateCamera();
		for (let i = 0; i < target; i++) spawn(scatter(), rng() * (BOX_HALF - RADIUS), scatter());
	}

	const controls = createBenchmarkControls(options, { ...adapter, label: options.label, reset });
	const listeners = new AbortController();
	const { signal } = listeners;
	function release() { pointer = undefined; }
	surface.addEventListener('pointerdown', e => {
		pointer = e;
		surface.setPointerCapture(e.pointerId);
	}, { signal });
	surface.addEventListener('pointermove', e => {
		if (pointer?.pointerId !== e.pointerId) return;
		orbit.azimuth -= (e.clientX - pointer.clientX) * 0.003;
		const elevation = orbit.elevation + (e.clientY - pointer.clientY) * 0.003;
		orbit.elevation = Math.max(-maxElevation, Math.min(maxElevation, elevation));
		pointer = e;
		updateCamera();
		controls.invalidateSample();
	}, { signal });
	surface.addEventListener('lostpointercapture', release, { signal });
	surface.addEventListener('pointerup', release, { signal });
	surface.addEventListener('pointercancel', release, { signal });
	window.addEventListener('blur', release, { signal });
	surface.addEventListener('wheel', e => {
		e.preventDefault();
		orbit.distance = Math.max(15, Math.min(400, orbit.distance * 1.1 ** Math.sign(e.deltaY)));
		updateCamera();
		controls.invalidateSample();
	}, { signal });

	function beforeStep() {
		if (!pointer) return;
		for (let i = 0; i < SPAWN_RATE; i++) spawn(scatter(), SPAWN_HEIGHT, scatter());
		options.onCountChange(count);
		controls.invalidateSample();
	}

	function destroy() {
		listeners.abort();
		controls.destroy();
	}
	return { beforeStep, frameRendered: controls.frameRendered, destroy };
}
