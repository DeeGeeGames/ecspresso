import Phaser from 'phaser';
import { createBallScene, createBallTexture } from './balls';
import {
	SCREEN_W, SCREEN_H, WORLD_W, WORLD_H, BALL_RADIUS, DRAG, RESTITUTION, STEP,
	type StartOptions,
} from './shared';

// Arcade raises drag to the power of dt. Match the per-step linear damping in the other engines.
const damping = (1 - DRAG * STEP) ** (1 / STEP);

export async function startPhaser(options: StartOptions): Promise<() => void> {
	const scene = new Phaser.Scene('stress');
	const ready = Promise.withResolvers<ReturnType<typeof createBallScene>>();
	Object.assign(scene, {
		create() {
			try {
				ready.resolve(createBenchmark());
			} catch (error) {
				ready.reject(error);
			}
		},
	});

	function createBenchmark() {
		if (!scene.textures.addCanvas('ball', createBallTexture().canvas)) throw new Error('Missing ball texture');
		const { world, add } = scene.physics;
		world.setBounds(0, 0, WORLD_W, WORLD_H);
		const cam = scene.cameras.main;
		const balls = add.group({ classType: Phaser.Physics.Arcade.Image, runChildUpdate: false });
		const collider = add.collider(balls, balls);

		const benchmark = createBallScene(options, {
			label: `Phaser ${Phaser.VERSION}`,
			surface: scene.game.canvas,
			spawn({ x, y, vx, vy, color }) {
				const ball: unknown = balls.create(x, y, 'ball');
				if (!(ball instanceof Phaser.Physics.Arcade.Image)) throw new Error('Expected an arcade image');
				ball.setTint(color);
				const body = ball.body;
				if (!(body instanceof Phaser.Physics.Arcade.Body)) throw new Error('Expected an arcade body');
				body.setCircle(BALL_RADIUS);
				body.setBounce(RESTITUTION, RESTITUTION);
				body.setDamping(true);
				body.setDrag(damping, damping);
				body.setCollideWorldBounds(true);
				body.setVelocity(vx, vy);
			},
			clear() { balls.clear(true, true); },
			getCount: () => balls.getLength(),
			setCamera(x, y, zoom) {
				cam.setZoom(zoom);
				cam.centerOn(x, y);
			},
			setCollisionEnabled(enabled) {
				collider.active = enabled;
				world.useTree = enabled;
			},
		});
		scene.events.on(Phaser.Scenes.Events.UPDATE, () => {
			benchmark.beforeStep();
			world.update(0, STEP * 1000);
		});
		scene.game.events.on(Phaser.Core.Events.POST_RENDER, benchmark.frameRendered);
		return benchmark;
	}

	const game = new Phaser.Game({
		type: Phaser.WEBGL,
		width: SCREEN_W,
		height: SCREEN_H,
		backgroundColor: '#1a1a2e',
		antialiasGL: false,
		physics: {
			default: 'arcade',
			arcade: { gravity: { x: 0, y: 0 }, customUpdate: true, fps: 1 / STEP },
		},
		scene,
		banner: false,
	});
	function stopGame() {
		game.destroy(true);
		// Destruction normally waits for another frame, which a hidden demo may never receive.
		game.step(performance.now(), 0);
	}
	try {
		const benchmark = await ready.promise;
		return function destroy() {
			benchmark.destroy();
			game.events.off(Phaser.Core.Events.POST_RENDER, benchmark.frameRendered);
			stopGame();
		};
	} catch (error) {
		stopGame();
		throw error;
	}
}
