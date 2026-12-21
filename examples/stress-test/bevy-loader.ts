import type { BevyBuild } from './bevy-runtime';

// Both the examples server and static docs serve the frame and artifacts here.
const base = new URL('../stress-test/', document.baseURI);

export async function enableBevy<Engine extends string>(
	build: BevyBuild<unknown>,
	buttons: ReadonlyMap<Engine, HTMLButtonElement>,
	...engines: Engine[]
) {
	async function exists(suffix: string) {
		const url = new URL(`bevy/pkg/${build.name}${suffix}`, base);
		return fetch(url, { method: 'HEAD' }).then(response => response.ok).catch(() => false);
	}
	const available = (await Promise.all([exists('.js'), exists('_bg.wasm')])).every(Boolean);
	for (const engine of engines) {
		const button = buttons.get(engine);
		if (!button) throw new Error('Bevy button is missing');
		button.disabled = !available;
		button.title = available ? '' : 'Bevy is not built. See examples/stress-test/README.md for setup.';
	}
}

function loadRuntime<T>(frame: HTMLIFrameElement, build: BevyBuild<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const timeoutId = window.setTimeout(() => finish(new Error('Bevy initialization timed out')), 30_000);

		function finish(error?: Error, runtime?: T): void {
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
			if (!build.isRuntime(runtime)) return finish(new Error('Invalid Bevy runtime'));
			finish(undefined, runtime);
		}

		window.addEventListener('message', onMessage);
		const url = new URL('bevy-frame.html', base);
		url.searchParams.set('build', build.name);
		frame.src = url.href;
	});
}

export async function createBevyFrame<T>(build: BevyBuild<T>) {
	const wrap = document.createElement('div');
	wrap.id = 'bevy-stress-wrap';
	const frame = document.createElement('iframe');
	frame.title = 'Bevy benchmark';
	frame.style.cssText = 'border:0;display:block;transform-origin:top left;pointer-events:none';
	wrap.appendChild(frame);
	document.body.appendChild(wrap);

	try {
		const runtime = await loadRuntime(frame, build);
		return { wrap, frame, runtime };
	} catch (error) {
		wrap.remove();
		throw error;
	}
}

// The wasm entry point returns as soon as Winit schedules the app. Keep the
// switch pending until the render loop starts, so startup failures roll back.
export async function startRenderer(
	frame: HTMLIFrameElement,
	frameRendered: () => void,
	start: (onRender: () => void) => void,
) {
	const view = frame.contentWindow;
	if (!view) throw new Error('Bevy frame is missing');
	const ready = Promise.withResolvers<void>();
	let waiting = true;
	const timeout = window.setTimeout(() => ready.reject(new Error('Bevy did not render a frame')), 30_000);
	const listeners = new AbortController();
	const { signal } = listeners;
	view.addEventListener('error', event => ready.reject(new Error(event.message)), { signal });
	view.addEventListener('unhandledrejection', event => ready.reject(event.reason), { signal });
	try {
		start(() => {
			frameRendered();
			if (!waiting) return;
			waiting = false;
			ready.resolve();
		});
		await ready.promise;
	} finally {
		window.clearTimeout(timeout);
		listeners.abort();
	}
}
