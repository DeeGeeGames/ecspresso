/** bun run bench:ecs --compare [--count=1000 --frames=300 --dt=0.016] */
import ECSpresso from '../src';
import { createTransformPlugin } from '../src/plugins/spatial/transform';
import { createPhysics2DPlugin, createRigidBody, physics2DSystems } from '../src/plugins/physics/physics2D';
import { defineCollisionLayers, createCircleCollider } from '../src/plugins/physics/collision';
import { createSpatialIndexPlugin } from '../src/plugins/spatial/spatial-index';
import { bounceAxis, physicsArgs, runPhysics } from './physics';

const args = physicsArgs('2D');
const { radius, worldW, worldH } = args;

await runPhysics(args, async function buildWorld(spatial, rng) {
	const layers = defineCollisionLayers({ ball: ['ball'] });
	const builder = ECSpresso.create()
		.withFixedTimestep(args.dt)
		.withPlugin(createTransformPlugin())
		.withPlugin(createPhysics2DPlugin({ gravity: { x: 0, y: 400 }, layers }))
		.disableChangeTracking();
	if (spatial) {
		builder.withPlugin(createSpatialIndexPlugin({
			cellSize: 32,
			phases: ['fixedUpdate'],
			ordering: { fixedUpdate: { after: [physics2DSystems.integrate], before: [physics2DSystems.collide] } },
		}));
	}
	const ecs = builder.build();
	ecs.enableDiagnostics(true);
	ecs.addSystem('bounce')
		.inPhase('fixedUpdate')
		.after(physics2DSystems.collide)
		.setProcessEach({ with: ['localTransform', 'velocity'], mutates: ['localTransform', 'velocity'] }, ({ entity }) => {
			const { localTransform, velocity } = entity.components;
			bounceAxis(localTransform, velocity, 'x', radius, worldW);
			bounceAxis(localTransform, velocity, 'y', radius, worldH);
		});

	await ecs.initialize();
	const bodies = Array.from({ length: args.count }, function spawn() {
		const x = radius + rng() * (worldW - radius * 2);
		const y = radius + rng() * Math.min(worldH / 2, worldH - 2 * radius);
		const position = { x, y, rotation: 0, scaleX: 1, scaleY: 1 };
		const world = { ...position };
		const velocity = { x: (rng() - 0.5) * 400, y: (rng() - 0.5) * 200 };
		ecs.spawn({
			localTransform: position, worldTransform: world, velocity,
			...createRigidBody('dynamic', { mass: 1, restitution: 0.7, drag: 0.01 }),
			...createCircleCollider(radius),
			...layers.ball(),
		});
		return { position, velocity, world };
	});
	const result = { ecs, bodies, contacts: 0 };
	ecs.eventBus.subscribe('physicsCollision', () => { result.contacts++; });
	return result;
});
