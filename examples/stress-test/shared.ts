import type ECSpresso from 'ecspresso';

export const SCREEN_W = 1920;
export const SCREEN_H = 1080;
export const WORLD_W = SCREEN_W * 4;
export const WORLD_H = SCREEN_H * 4;
export const BALL_RADIUS = 3;
export const SPAWN_RATE = 5;
export const STEP = 1 / 60;
export const DRAG = 0.01;
export const RESTITUTION = 1;
export const COLORS = [0xff6b6b, 0x4ecdc4, 0x45b7d1, 0xf9ca24, 0xa29bfe, 0xfd79a8, 0x00cec9, 0xe17055];

export type StartOptions = {
	initialCount: number;
	onCountChange: (count: number) => void;
	collisionEnabled?: boolean;
	onCollisionChange?: (enabled: boolean) => void;
};

export type Benchmark = {
	label: string;
	profile?: Pick<ECSpresso, 'systemTimings' | 'phaseTimings' | 'enableDiagnostics'>;
	reset: (count: number) => void;
	getCount: () => number;
	setCollisionEnabled: (enabled: boolean) => void;
};

const WARMUP = 30;
const SAMPLE = 120;

export function createBenchmarkControls(options: StartOptions, benchmark: Benchmark) {
	const { profile } = benchmark;
	const label = profile ? `${benchmark.label} · profiling` : benchmark.label;
	const wrap = document.createElement('div');
	wrap.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:999999;display:flex;gap:6px;align-items:center;padding:6px 10px;font:13px/1 monospace;background:#2a2a3e;color:#fff;border:1px solid #555;border-radius:4px';
	const input = document.createElement('input');
	input.type = 'number';
	input.min = '0';
	input.style.cssText = 'width:90px;padding:4px 6px;font:13px/1 monospace;background:#1a1a2e;color:#0f0;border:1px solid #555;border-radius:3px';
	const btn = document.createElement('button');
	btn.textContent = 'Set';
	btn.title = 'Restart the seeded scene at this ball count';
	btn.style.cssText = 'padding:4px 10px;font:13px/1 monospace;background:#1a1a2e;color:#0f0;border:1px solid #555;border-radius:3px;cursor:pointer';
	wrap.append('Balls', input, btn);

	const toggle = document.createElement('button');
	toggle.style.cssText = 'position:fixed;bottom:12px;right:12px;z-index:999999;padding:6px 14px;font:13px/1 monospace;background:#2a2a3e;border:1px solid #555;border-radius:4px;cursor:pointer';

	const overlay = document.createElement('div');
	overlay.className = 'benchmark-results';
	overlay.style.cssText = 'position:fixed;top:12px;right:12px;z-index:999999;padding:6px 10px;font:12px/1.4 monospace;background:rgba(0,0,0,0.75);color:#0f0;border:1px solid #333;border-radius:4px;pointer-events:none;white-space:pre';
	if (profile) overlay.style.top = '68px';

	// System timings retain the last run even for disabled groups and empty
	// queries. Clear them when the workload changes.
	function resetProfile() {
		if (!profile) return;
		profile.enableDiagnostics(false);
		profile.enableDiagnostics(true);
	}

	let collision = options.collisionEnabled ?? true;
	let frames = 0;
	let liveFrames = 0;
	let sampleStart = 0;
	let sample = '';
	let previousTime = performance.now();

	// Keep live FPS during interaction. Only an uninterrupted seeded run is reproducible.
	function invalidateSample() {
		sample = 'Press Set to resample';
	}

	// Called by the engine after submitting a frame. The UI timer never counts as a frame.
	function frameRendered() {
		liveFrames++;
		if (sample) return;
		frames++;
		if (frames === WARMUP) sampleStart = performance.now();
		if (frames === WARMUP + SAMPLE) {
			const ms = (performance.now() - sampleStart) / SAMPLE;
			sample = `${SAMPLE} frames · ${ms.toFixed(2)} ms/frame`;
		}
	}

	function refresh() {
		const count = benchmark.getCount();
		if (document.activeElement !== input) input.value = String(count);
		const now = performance.now();
		const fps = Math.round(liveFrames * 1000 / (now - previousTime));
		const progress = frames < WARMUP ? 'Warming up…' : `Sampling ${frames - WARMUP}/${SAMPLE}`;
		const lines = [label, `Balls: ${count}  FPS: ${fps}`, sample || progress];
		if (profile) {
			lines.push('', 'Last update (ms)');
			for (const [name, ms] of Object.entries(profile.phaseTimings)) lines.push(`${name} ${ms.toFixed(2)}`);
			lines.push('', 'Systems (ms)');
			for (const [name, ms] of profile.systemTimings) lines.push(`${name} ${ms.toFixed(2)}`);
		}
		overlay.textContent = lines.join('\n');
		previousTime = now;
		liveFrames = 0;
	}

	function setCount(count: number) {
		benchmark.reset(count);
		resetProfile();
		options.onCountChange(count);
		input.value = String(count);
		frames = 0;
		liveFrames = 0;
		sample = '';
		previousTime = performance.now();
		overlay.textContent = `${label}\nWarming up…`;
	}

	function apply() {
		const target = Math.max(0, Math.floor(input.valueAsNumber));
		if (Number.isSafeInteger(target)) setCount(target);
	}
	btn.addEventListener('click', apply);
	input.addEventListener('keydown', e => { if (e.key === 'Enter') apply(); });

	function setCollision(enabled: boolean) {
		collision = enabled;
		toggle.setAttribute('aria-pressed', String(enabled));
		toggle.textContent = `Collision: ${enabled ? 'ON' : 'OFF'}`;
		toggle.style.color = enabled ? '#0f0' : '#f55';
		benchmark.setCollisionEnabled(enabled);
		resetProfile();
		options.onCollisionChange?.(enabled);
		invalidateSample();
	}
	toggle.addEventListener('click', () => setCollision(!collision));
	setCollision(collision);
	setCount(options.initialCount);
	document.body.append(wrap, toggle, overlay);
	function interruptRun() {
		if (!sample) invalidateSample();
	}
	document.addEventListener('visibilitychange', interruptRun);
	window.addEventListener('resize', invalidateSample);
	const timer = setInterval(refresh, 500);
	function destroy() {
		clearInterval(timer);
		document.removeEventListener('visibilitychange', interruptRun);
		window.removeEventListener('resize', invalidateSample);
		wrap.remove();
		toggle.remove();
		overlay.remove();
	}
	return { frameRendered, invalidateSample, destroy };
}
