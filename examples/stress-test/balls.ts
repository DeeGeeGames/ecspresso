import { mulberry32 } from '../../bench/bench-utils';
import {
	BALL_RADIUS, COLORS, SCREEN_H, SCREEN_W, WORLD_H, WORLD_W, SPAWN_RATE,
	createBenchmarkControls, type Benchmark, type StartOptions,
} from './shared';

type Ball = { x: number; y: number; vx: number; vy: number; color: number };

type Adapter = Omit<Benchmark, 'reset'> & {
	surface: HTMLElement;
	spawn: (ball: Ball) => void;
	clear: () => void;
	setCamera: (x: number, y: number, zoom: number) => void;
};

const SEED = 0xc0ffee;

// All renderers tint the same white, six-pixel sprite.
export function createBallTexture() {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = BALL_RADIUS * 2;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Unable to create ball texture');
	context.fillStyle = '#fff';
	context.arc(BALL_RADIUS, BALL_RADIUS, BALL_RADIUS, 0, Math.PI * 2);
	context.fill();
	return context;
}

function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

// One input stream for Pixi, Phaser and Bevy, including pointer scatter and camera bounds.
export function createBallScene(options: StartOptions, adapter: Adapter) {
	const { surface } = adapter;
	let rng = mulberry32(SEED);
	let cameraX = SCREEN_W;
	let cameraY = SCREEN_H;
	let zoom = 1;
	let count = 0;
	const keys = new Set<string>();
	let pointer: PointerEvent | undefined;

	function spawn(x: number, y: number) {
		const color = COLORS[Math.floor(rng() * COLORS.length)];
		if (color === undefined) throw new Error('Missing ball color');
		// Bevy uses f32. Make the initial values identical before any engine steps.
		adapter.spawn({
			x: Math.fround(x), y: Math.fround(y), color,
			vx: Math.fround((rng() - 0.5) * 400),
			vy: Math.fround((rng() - 0.5) * 200),
		});
		count++;
	}

	function reset(target: number) {
		adapter.clear();
		count = 0;
		rng = mulberry32(SEED);
		for (let i = 0; i < target; i++) {
			spawn(
				BALL_RADIUS + rng() * (WORLD_W - BALL_RADIUS * 2),
				BALL_RADIUS + rng() * (WORLD_H - BALL_RADIUS * 2),
			);
		}
		cameraX = SCREEN_W;
		cameraY = SCREEN_H;
		zoom = 1;
		adapter.setCamera(cameraX, cameraY, zoom);
	}

	const controls = createBenchmarkControls(options, { ...adapter, reset });
	const listeners = new AbortController();
	const { signal } = listeners;
	surface.addEventListener('pointerdown', e => { if (e.button === 0) pointer = e; }, { signal });
	surface.addEventListener('pointermove', e => { if (pointer) pointer = e; }, { signal });
	function release() { pointer = undefined; }
	surface.addEventListener('pointerleave', release, { signal });
	surface.addEventListener('pointercancel', release, { signal });
	window.addEventListener('pointerup', release, { signal });
	window.addEventListener('blur', () => { keys.clear(); release(); }, { signal });
	window.addEventListener('keydown', e => { if (!(e.target instanceof HTMLInputElement)) keys.add(e.code); }, { signal });
	window.addEventListener('keyup', e => { keys.delete(e.code); }, { signal });

	function moveCamera(x: number, y: number) {
		const halfW = SCREEN_W / (2 * zoom);
		const halfH = SCREEN_H / (2 * zoom);
		cameraX = clamp(x, halfW, WORLD_W - halfW);
		cameraY = clamp(y, halfH, WORLD_H - halfH);
		adapter.setCamera(cameraX, cameraY, zoom);
		controls.invalidateSample();
	}
	surface.addEventListener('wheel', e => {
		zoom = clamp(zoom - Math.sign(e.deltaY) * 0.1, 0.5, 2);
		moveCamera(cameraX, cameraY);
	}, { signal });

	function beforeStep() {
		if (keys.size > 0) {
			const dx = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
			const dy = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
			if (dx || dy) moveCamera(cameraX + dx * 5 / zoom, cameraY + dy * 5 / zoom);
		}
		if (!pointer) return;
		const rect = surface.getBoundingClientRect();
		const x = cameraX + ((pointer.clientX - rect.left) / rect.width - 0.5) * SCREEN_W / zoom;
		const y = cameraY + ((pointer.clientY - rect.top) / rect.height - 0.5) * SCREEN_H / zoom;
		for (let i = 0; i < SPAWN_RATE; i++) {
			spawn(
				clamp(x + (rng() - 0.5) * 40, BALL_RADIUS, WORLD_W - BALL_RADIUS),
				clamp(y + (rng() - 0.5) * 40, BALL_RADIUS, WORLD_H - BALL_RADIUS),
			);
		}
		options.onCountChange(count);
		controls.invalidateSample();
	}

	function destroy() {
		listeners.abort();
		controls.destroy();
	}
	return { beforeStep, frameRendered: controls.frameRendered, destroy };
}
