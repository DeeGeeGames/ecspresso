import ECSpresso from 'ecspresso';
import { createGroupComponents, createRenderer3DPlugin } from 'ecspresso/plugins/rendering/renderer3D';
import { transform3DSystems } from 'ecspresso/plugins/spatial/transform3D';
import {
	Group, Vector2, WebGLRenderTarget,
	type Camera, type Scene, type WebGLRenderer,
} from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createParts, viewOwnership } from './ownership';

export interface Pose {
	readonly x: number;
	readonly yaw: number;
}

export const step = 1 / 8;
export const childOffset = 3;

export async function createPresentation(
	renderer: WebGLRenderer,
	scene: Scene,
	camera: Camera,
	initial: Pose,
	advance: (pose: Pose) => Pose,
) {
	// Roll back even if the world initializes only partially.
	await using setup = new AsyncDisposableStack();
	const size = new Vector2();
	const target = setup.adopt(new WebGLRenderTarget(1, 1, { samples: 4 }), value => value.dispose());
	const output = setup.adopt(new OutputPass(), value => value.dispose());
	output.renderToScreen = true;

	const draws = { callbacks: 0, offscreen: 0, final: 0 };
	const motion = { previous: initial, current: initial, paused: false };
	const world = ECSpresso.create()
		.withFixedTimestep(step)
		.withResource('motion', motion)
		.withComponentTypes<{ movingDisplay: true }>()
		.withPlugin(viewOwnership)
		.withPlugin(createRenderer3DPlugin({
			renderer, scene, camera, startLoop: false,
			renderFrame({ renderer, scene, camera, dt }) {
				draws.callbacks++;
				renderer.getDrawingBufferSize(size);
				target.setSize(size.x, size.y);
				renderer.setRenderTarget(target);
				try {
					renderer.render(scene, camera);
					draws.offscreen++;
				} finally {
					renderer.setRenderTarget(null);
				}
				// OutputPass reads the texture and converts to the canvas color
				// space. With renderToScreen the write buffer argument is ignored.
				output.render(renderer, target, target, dt, false);
				draws.final++;
			},
		}))
		.build();
	setup.defer(() => world.dispose());

	world.addSystem('simulate')
		.inPhase('fixedUpdate')
		.withResources(['motion'])
		.setProcess(({ resources: { motion } }) => {
			if (motion.paused) return;
			motion.previous = motion.current;
			motion.current = advance(motion.current);
		});

	world.addSystem('interpolate')
		.inPhase('postUpdate')
		.before(transform3DSystems.propagate)
		.withResources(['motion'])
		.setProcessEach({
			with: ['movingDisplay', 'localTransform3D'],
			mutates: ['localTransform3D'],
		}, ({ entity, ecs, resources: { motion } }) => {
			if (motion.paused) return;
			const { previous, current } = motion;
			const alpha = ecs.interpolationAlpha;
			const delta = current.yaw - previous.yaw;
			const shortest = Math.atan2(Math.sin(delta), Math.cos(delta));
			const local = entity.components.localTransform3D;
			local.x = previous.x + (current.x - previous.x) * alpha;
			local.ry = previous.yaw + shortest * alpha;
		});

	await world.initialize();

	function spawnPair() {
		const a = world.spawn({
			...createGroupComponents(new Group(), { x: initial.x }, { rotation: { y: initial.yaw } }),
			movingDisplay: true,
		});
		const b = world.spawnChild(a.id, createGroupComponents(new Group(), { x: childOffset }, { scale: 0.6 }));
		using parts = createParts('cube');
		parts.mount(a.components.group, 0x47dcca, assets => world.addComponent(a.id, 'viewAssets', assets));
		parts.mount(b.components.group, 0xffae52, assets => world.addComponent(b.id, 'viewAssets', assets));
		return { a, b };
	}

	let pair = spawnPair();
	function teleport(pose: Pose) {
		motion.previous = motion.current = pose;
		// A teleport also updates a frozen display.
		world.mutateComponent(pair.a.id, 'localTransform3D', local => {
			local.x = pose.x;
			local.ry = pose.yaw;
		});
	}

	const lifetime = setup.move();
	return {
		world, draws, motion, teleport,
		get pair() { return pair; },
		pause(paused: boolean) {
			if (motion.paused && !paused) teleport(motion.current);
			motion.paused = paused;
		},
		replaceA() {
			using parts = createParts('gem');
			parts.mount(pair.a.components.group, 0xea7aad, assets => world.addComponent(pair.a.id, 'viewAssets', assets));
		},
		removeB() {
			world.removeEntity(pair.b.id);
		},
		reset() {
			world.removeEntity(pair.a.id); // Cascades to B if still present.
			motion.previous = motion.current = initial;
			motion.paused = false;
			pair = spawnPair();
		},
		dispose: () => lifetime.disposeAsync(),
	};
}
