import { Sprite, Texture, UPDATE_PRIORITY } from 'pixi.js';
import ECSpresso from 'ecspresso';
import { createRenderer2DPlugin, createSpriteComponents } from 'ecspresso/plugins/rendering/renderer2D';
import { createPhysics2DPlugin, createRigidBody, physics2DSystems } from 'ecspresso/plugins/physics/physics2D';
import { defineCollisionLayers, createCircleCollider } from 'ecspresso/plugins/physics/collision';
import { createSpatialIndexPlugin, spatialIndexSystems } from 'ecspresso/plugins/spatial/spatial-index';
import { createCameraPlugin } from 'ecspresso/plugins/spatial/camera';
import { createBallScene, createBallTexture } from './balls';
import {
	SCREEN_W, SCREEN_H, WORLD_W, WORLD_H, BALL_RADIUS, DRAG, RESTITUTION, STEP,
	type StartOptions,
} from './shared';

export async function startECSpresso(options: StartOptions): Promise<() => Promise<void>> {
	const layers = defineCollisionLayers({ ball: ['ball'] });
	const timings = new URLSearchParams(location.search).has('timings');
	const ecs = ECSpresso.create()
		.withFixedTimestep(STEP)
		.withPlugin(createRenderer2DPlugin({
			background: '#1a1a2e',
			camera: true,
			width: SCREEN_W,
			height: SCREEN_H,
			startLoop: false,
			pixiInit: { preference: 'webgl', antialias: false, resolution: 1, autoStart: false },
		}))
		.withPlugin(createSpatialIndexPlugin({ cellSize: 64, phases: ['fixedUpdate'], systemGroup: 'collision' }))
		.withPlugin(createPhysics2DPlugin({ collisionSystemGroup: 'collision', layers }))
		.withPlugin(createCameraPlugin({
			viewportWidth: SCREEN_W, viewportHeight: SCREEN_H,
			initial: { x: SCREEN_W, y: SCREEN_H },
		}))
		.build();

	ecs.addSystem('bounce')
		.inPhase('fixedUpdate')
		.after(physics2DSystems.integrate)
		.before(spatialIndexSystems.rebuild.fixedUpdate, physics2DSystems.collide)
		.setProcessEach({ with: ['localTransform', 'velocity'], mutates: ['localTransform', 'velocity'] }, ({ entity }) => {
			const { localTransform, velocity } = entity.components;
			if (localTransform.x >= BALL_RADIUS && localTransform.x <= WORLD_W - BALL_RADIUS &&
				localTransform.y >= BALL_RADIUS && localTransform.y <= WORLD_H - BALL_RADIUS) return false;
			if (localTransform.x < BALL_RADIUS) {
				localTransform.x = BALL_RADIUS;
				velocity.x = Math.abs(velocity.x);
			} else if (localTransform.x > WORLD_W - BALL_RADIUS) {
				localTransform.x = WORLD_W - BALL_RADIUS;
				velocity.x = -Math.abs(velocity.x);
			}
			if (localTransform.y < BALL_RADIUS) {
				localTransform.y = BALL_RADIUS;
				velocity.y = Math.abs(velocity.y);
			} else if (localTransform.y > WORLD_H - BALL_RADIUS) {
				localTransform.y = WORLD_H - BALL_RADIUS;
				velocity.y = -Math.abs(velocity.y);
			}
		});

	await ecs.initialize();
	const app = ecs.getResource('pixiApp');
	const camera = ecs.getResource('cameraState');
	const texture = Texture.from(createBallTexture().canvas, true);
	const ids: number[] = [];
	const scene = createBallScene(options, {
		label: 'ECSpresso',
		profile: timings ? ecs : undefined,
		surface: app.canvas,
		spawn({ x, y, vx, vy, color }) {
			const sprite = new Sprite(texture);
			sprite.tint = color;
			const entity = ecs.spawn({
				...createSpriteComponents(sprite, { x, y }, { anchor: { x: 0.5, y: 0.5 } }),
				...createRigidBody('dynamic', { mass: 1, restitution: RESTITUTION, drag: DRAG }),
				...createCircleCollider(BALL_RADIUS),
				...layers.ball(),
				velocity: { x: vx, y: vy },
			});
			ids.push(entity.id);
		},
		clear() {
			for (const id of ids) ecs.removeEntity(id);
			ids.length = 0;
		},
		getCount: () => ids.length,
		setCamera(x, y, zoom) {
			camera.setPosition(x, y);
			camera.setZoom(zoom);
		},
		setCollisionEnabled(enabled) {
			if (enabled) ecs.enableSystemGroup('collision');
			else ecs.disableSystemGroup('collision');
		},
	});

	app.ticker.add(() => {
		scene.beforeStep();
		ecs.update(STEP);
	});
	// Pixi submits the render at LOW priority.
	app.ticker.add(scene.frameRendered, undefined, UPDATE_PRIORITY.UTILITY);
	app.start();

	return async function destroy() {
		app.stop();
		scene.destroy();
		await ecs.dispose();
		texture.destroy(true);
	};
}
