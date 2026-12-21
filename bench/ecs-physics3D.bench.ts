/** bun run bench:ecs3D --compare [--count=1000 --frames=300 --dt=0.016] */
import ECSpresso from '../src';
import { createTransform3DPlugin } from '../src/plugins/spatial/transform3D';
import { createPhysics3DPlugin, createRigidBody3D, physics3DSystems } from '../src/plugins/physics/physics3D';
import { defineCollisionLayers, createSphereCollider } from '../src/plugins/physics/collision3D';
import { createSpatialIndex3DPlugin } from '../src/plugins/spatial/spatial-index3D';
import { bounceAxis, physicsArgs, runPhysics } from './physics';

const args = physicsArgs('3D');
const { radius, worldW, worldH, worldD } = args;

await runPhysics(args, async function buildWorld(spatial, rng) {
	const layers = defineCollisionLayers({ ball: ['ball'] });
	const builder = ECSpresso.create()
		.withFixedTimestep(args.dt)
		.withPlugin(createTransform3DPlugin())
		.withPlugin(createPhysics3DPlugin({ gravity: { x: 0, y: -40, z: 0 }, layers }))
		.disableChangeTracking();
	if (spatial) {
		builder.withPlugin(createSpatialIndex3DPlugin({
			cellSize: 4,
			phases: ['fixedUpdate'],
			ordering: { fixedUpdate: { after: [physics3DSystems.integrate], before: [physics3DSystems.collide] } },
		}));
	}
	const ecs = builder.build();
	ecs.enableDiagnostics(true);
	ecs.addSystem('bounce')
		.inPhase('fixedUpdate')
		.after(physics3DSystems.collide)
		.setProcessEach({ with: ['localTransform3D', 'velocity3D'], mutates: ['localTransform3D', 'velocity3D'] }, ({ entity }) => {
			const { localTransform3D, velocity3D: velocity } = entity.components;
			bounceAxis(localTransform3D, velocity, 'x', radius, worldW);
			bounceAxis(localTransform3D, velocity, 'y', radius, worldH);
			bounceAxis(localTransform3D, velocity, 'z', radius, worldD);
		});

	await ecs.initialize();
	const bodies = Array.from({ length: args.count }, function spawn() {
		const x = radius + rng() * (worldW - radius * 2);
		const y = radius + rng() * Math.min(worldH / 2, worldH - 2 * radius);
		const z = radius + rng() * (worldD - radius * 2);
		const position = { x, y, z, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 };
		const world = { ...position };
		const velocity = { x: (rng() - 0.5) * 40, y: (rng() - 0.5) * 20, z: (rng() - 0.5) * 40 };
		ecs.spawn({
			localTransform3D: position, worldTransform3D: world, velocity3D: velocity,
			...createRigidBody3D('dynamic', { mass: 1, restitution: 0.7, drag: 0.01 }),
			...createSphereCollider(radius),
			...layers.ball(),
		});
		return { position, velocity, world };
	});
	const result = { ecs, bodies, contacts: 0 };
	ecs.eventBus.subscribe('physics3DCollision', () => { result.contacts++; });
	return result;
});
