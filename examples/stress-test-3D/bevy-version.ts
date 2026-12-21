import { sphericalToCartesian } from 'ecspresso/plugins/spatial/camera3D';
import { createBevyFrame, startRenderer } from '../stress-test/bevy-loader';
import { spheres } from '../stress-test/bevy-runtime';
import { COLORS } from '../stress-test/shared';
import { BOX_HALF, CELL_SIZE, DRAG, RADIUS, RESTITUTION, createSphereScene, type SceneOptions } from './spheres';

export async function startBevy(options: SceneOptions) {
	const { wrap, frame, runtime } = await createBevyFrame(spheres);
	const camera = { x: 0, y: 0, z: 0 };
	let scene: ReturnType<typeof createSphereScene> | undefined;
	function destroy() {
		scene?.destroy();
		wrap.remove();
	}

	try {
		scene = createSphereScene(options, {
			surface: wrap,
			spawn: runtime.spawn_sphere,
			clear: runtime.clear_balls,
			getCount: runtime.get_count,
			setCollisionEnabled: runtime.set_collision_enabled,
			setOrbit(azimuth, elevation, distance) {
				sphericalToCartesian(azimuth, elevation, distance, camera);
				runtime.set_camera(camera.x, camera.y, camera.z);
			},
		});
		const { beforeStep, frameRendered } = scene;
		await startRenderer(frame, frameRendered, onRender => {
			runtime.start_3d(
				'#bevy-stress-canvas', wrap.clientWidth, wrap.clientHeight, options.indexed,
				BOX_HALF, RADIUS, CELL_SIZE, DRAG, RESTITUTION, new Uint32Array(COLORS),
				beforeStep, onRender,
			);
		});
		return destroy;
	} catch (error) {
		destroy();
		throw error;
	}
}
