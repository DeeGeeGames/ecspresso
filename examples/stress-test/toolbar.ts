import { createEngineSwitcher } from './engine-switcher';
import type { StartOptions } from './shared';

export async function startBenchmarks<Engine extends string>(
	engines: readonly [Engine, ...Engine[]],
	labels: Record<Engine, string>,
	start: (engine: Engine, options: StartOptions) => Promise<() => void | Promise<void>>,
	...disabled: Engine[]
) {
	const state = { entityCount: 50, collisionEnabled: true };

	const toolbar = document.createElement('div');
	toolbar.className = 'benchmark-modes';
	toolbar.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:999999;display:grid;grid-auto-flow:column;gap:6px;padding:6px;font:13px/1 monospace;background:rgba(20,20,30,0.85);border:1px solid #555;border-radius:6px';
	const buttons = new Map(engines.map(function createButton(engine) {
		const button = document.createElement('button');
		button.textContent = labels[engine];
		button.style.cssText = 'padding:6px 14px;font:13px/1 monospace;border:1px solid #555;border-radius:4px;cursor:pointer';
		button.disabled = disabled.includes(engine);
		button.addEventListener('click', () => {
			status.hidden = true;
			void switcher.switchTo(engine);
		});
		toolbar.appendChild(button);
		return [engine, button] as const;
	}));
	document.body.appendChild(toolbar);

	const status = document.createElement('div');
	status.className = 'benchmark-status';
	status.setAttribute('role', 'status');
	status.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:999999;color:#fff;background:#2a2a3e;padding:6px;font:13px monospace';
	status.hidden = true;
	document.body.appendChild(status);

	let failed = false;
	const switcher = createEngineSwitcher<Engine>({
		async start(engine) {
			return start(engine, {
				initialCount: state.entityCount,
				collisionEnabled: state.collisionEnabled,
				onCollisionChange(enabled) { state.collisionEnabled = enabled; },
				onCountChange(count) { state.entityCount = count; },
			});
		},
		onActive(engine) {
			if (engine === null) {
				failed = false;
				status.textContent = 'Starting benchmark…';
			}
			status.hidden = engine !== null && !failed;
			buttons.forEach((button, candidate) => {
				const active = candidate === engine;
				button.style.background = active ? '#0f0' : '#2a2a3e';
				button.style.color = active ? '#000' : '#fff';
				button.style.fontWeight = active ? 'bold' : 'normal';
				button.setAttribute('aria-pressed', String(active));
			});
		},
		onError(error) {
			failed = true;
			status.textContent = `Unable to start benchmark: ${error instanceof Error ? error.message : String(error)}`;
			status.hidden = false;
		},
	});

	await switcher.switchTo(engines[0]);
	return buttons;
}
