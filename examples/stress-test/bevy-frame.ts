import { circles, spheres } from './bevy-runtime';

try {
	const build = new URLSearchParams(location.search).get('build') === spheres.name ? spheres : circles;
	const moduleUrl = new URL(`./bevy/pkg/${build.name}.js`, document.baseURI).href;
	const module: unknown = await import(moduleUrl);
	if (!build.isRuntime(module) || !('default' in module) || typeof module.default !== 'function') {
		throw new Error('Invalid Bevy WebAssembly module');
	}
	await module.default();
	Object.assign(window, { bevyRuntime: module });
	window.parent.postMessage({ type: 'bevy-ready' }, location.origin);
} catch (error) {
	window.parent.postMessage({ type: 'bevy-error', message: String(error) }, location.origin);
}
