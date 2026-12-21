import { createBallScene, createBallTexture } from './balls';
import { SCREEN_W, SCREEN_H, type StartOptions } from './shared';
import { circles } from './bevy-runtime';
import { createBevyFrame, startRenderer } from './bevy-loader';

export async function startBevy(options: StartOptions): Promise<() => void> {
	const { wrap, frame, runtime: mod } = await createBevyFrame(circles);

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
		const { beforeStep, frameRendered } = scene;
		await startRenderer(frame, frameRendered, onRender => {
			mod.start('#bevy-stress-canvas', new Uint8Array(pixels.data), beforeStep, onRender);
		});
		return destroy;
	} catch (error) {
		destroy();
		throw error;
	}
}
