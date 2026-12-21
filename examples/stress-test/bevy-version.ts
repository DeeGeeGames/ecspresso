import { createBallScene, createBallTexture } from './balls';
import { SCREEN_W, SCREEN_H, type StartOptions } from './shared';
import { isBevyRuntime, type BevyRuntime } from './bevy-runtime';

function loadRuntime(frame: HTMLIFrameElement): Promise<BevyRuntime> {
	return new Promise((resolve, reject) => {
		const timeoutId = window.setTimeout(() => finish(new Error('Bevy initialization timed out')), 30_000);

		function finish(error?: Error, runtime?: BevyRuntime): void {
			window.clearTimeout(timeoutId);
			window.removeEventListener('message', onMessage);
			if (error) return reject(error);
			if (!runtime) return reject(new Error('Bevy runtime is missing'));
			resolve(runtime);
		}

		function onMessage(event: MessageEvent<unknown>): void {
			if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
			const data = event.data;
			if (typeof data !== 'object' || data === null || !('type' in data)) return;
			if (data.type === 'bevy-error') {
				return finish(new Error('message' in data ? String(data.message) : 'Bevy initialization failed'));
			}
			if (data.type !== 'bevy-ready' || !frame.contentWindow) return;
			const runtime: unknown = Reflect.get(frame.contentWindow, 'bevyRuntime');
			if (!isBevyRuntime(runtime)) return finish(new Error('Invalid Bevy runtime'));
			finish(undefined, runtime);
		}

		window.addEventListener('message', onMessage);
		frame.src = new URL('./bevy-frame.html', document.baseURI).href;
	});
}

export async function startBevy(options: StartOptions): Promise<() => void> {
	const wrap = document.createElement('div');
	wrap.id = 'bevy-stress-wrap';
	const frame = document.createElement('iframe');
	frame.title = 'Bevy benchmark';
	frame.style.cssText = 'border:0;display:block;transform-origin:top left;pointer-events:none';
	wrap.appendChild(frame);
	document.body.appendChild(wrap);

	// Winit uses a scale factor of 1. Fit the iframe visually
	// without changing its internal resolution on resize or high-DPI displays.
	frame.width = String(SCREEN_W);
	frame.height = String(SCREEN_H);
	function fitFrame() {
		frame.style.transform = `scale(${wrap.getBoundingClientRect().width / SCREEN_W})`;
	}
	fitFrame();
	window.addEventListener('resize', fitFrame);

	let scene: ReturnType<typeof createBallScene> | undefined;
	function destroy() {
		scene?.destroy();
		window.removeEventListener('resize', fitFrame);
		wrap.remove();
	}

	try {
		const mod = await loadRuntime(frame);
		scene = createBallScene(options, {
			label: 'Bevy 0.18 (wasm)',
			surface: wrap,
			spawn({ x, y, vx, vy, color }) { mod.spawn_at(x, y, vx, vy, color); },
			clear: mod.clear_balls,
			getCount: mod.get_count,
			setCamera: mod.set_camera,
			setCollisionEnabled: mod.set_collision_enabled,
		});
		const texture = createBallTexture();
		const pixels = texture.getImageData(0, 0, texture.canvas.width, texture.canvas.height);
		mod.start('#bevy-stress-canvas', new Uint8Array(pixels.data), scene.beforeStep, scene.frameRendered);
		return destroy;
	} catch (error) {
		destroy();
		throw error;
	}
}
