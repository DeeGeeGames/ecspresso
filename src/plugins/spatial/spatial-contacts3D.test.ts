import { expect, test } from 'bun:test';
import ECSpresso from '../../ecspresso';
import type { SpatialIndex3D } from '../../utils/spatial-hash3D';
import { createTransform3DPlugin, createTransform3D, transform3DSystems } from './transform3D';
import { createSpatialIndex3DPlugin, spatialIndex3DSystems } from './spatial-index3D';
import {
	createAABB3DCollider, createCollision3DPlugin, createSphereCollider, defineCollisionLayers, collision3DSystems,
} from '../physics/collision3D';
import { createPhysics3DPlugin, createRigidBody3D, physics3DSystems } from '../physics/physics3D';

const dt = 1 / 60;
const layers = defineCollisionLayers({ body: ['body'] });

async function physicsWorld(indexed: boolean, cellSize = 64) {
	const builder = ECSpresso.create().withFixedTimestep(dt)
		.withPlugin(createTransform3DPlugin())
		.withPlugin(createPhysics3DPlugin({ layers }));
	if (indexed) builder.withPlugin(createSpatialIndex3DPlugin({ cellSize }));
	const world = builder.build();
	await world.initialize();
	const contacts: number[][] = [];
	world.eventBus.subscribe('physics3DCollision', ({ entityA, entityB, depth }) => {
		contacts.push([entityA, entityB, depth]);
	});
	return { world, contacts };
}

async function crossing(indexed: boolean, movingFirst: boolean, sphere: boolean) {
	const { world, contacts } = await physicsWorld(indexed);
	const shape = sphere ? createSphereCollider(1) : createAABB3DCollider(2, 2, 2);
	function wall() {
		return world.spawn({ ...createTransform3D(62, 10, 10), ...createRigidBody3D('static'), ...shape, ...layers.body() });
	}
	const first = movingFirst ? undefined : wall();
	const actor = world.spawn({
		...createTransform3D(66, 10, 10), ...createRigidBody3D('dynamic'), ...shape, ...layers.body(),
		velocity3D: { x: -150, y: 0, z: 0 },
	});
	const fixed = first ?? wall();
	const index = world.tryGetResource<SpatialIndex3D>('spatialIndex3D');
	world.update(dt / 2);
	expect(contacts).toEqual([]);
	expect(actor.components.localTransform3D.x).toBe(66);
	world.update(dt / 2);
	expect(contacts).toEqual(movingFirst ? [[actor.id, fixed.id, 0.5]] : [[fixed.id, actor.id, 0.5]]);
	expect(actor.components.localTransform3D.x).toBe(64);
	if (indexed) expect(index?.getEntry(actor.id)?.x).toBe(64);
	world.update(dt * 2);
	expect(contacts).toHaveLength(1);
	const result = { contacts, actor: actor.components.worldTransform3D, wall: fixed.components.worldTransform3D };
	await world.dispose();
	return result;
}

test('default 3D indexing sees integrated poses for contacts and resolved poses for post-update queries', async () => {
	for (const movingFirst of [false, true]) {
		for (const sphere of [false, true]) {
			expect(await crossing(true, movingFirst, sphere)).toEqual(await crossing(false, movingFirst, sphere));
		}
	}
});

async function chain(indexed: boolean, movingFirst: boolean) {
	const { world, contacts } = await physicsWorld(indexed, 4);
	function spawn(z: number, dynamic: boolean) {
		const offset = dynamic ? 1 : 0;
		return world.spawn({
			...createTransform3D(0, 0, z - offset), ...createRigidBody3D(dynamic ? 'dynamic' : 'static'),
			...createAABB3DCollider(2, 2, 2, 0, 0, offset), ...layers.body(),
		});
	}
	const first = movingFirst ? spawn(2.5, true) : undefined;
	const left = spawn(1.5, false);
	const right = spawn(5.25, false);
	const actor = first ?? spawn(2.5, true);
	world.update(dt);
	expect(contacts).toEqual(movingFirst
		? [[actor.id, left.id, 1], [actor.id, right.id, 0.25]]
		: [[left.id, actor.id, 1], [right.id, actor.id, 0.25]]);
	expect(actor.components.localTransform3D.z).toBe(2.25);
	const result = { contacts, pose: actor.components.worldTransform3D };
	await world.dispose();
	return result;
}

test('correction of either collider carries its offset into a subsequent pair across Z cells', async () => {
	for (const movingFirst of [false, true]) {
		expect(await chain(true, movingFirst)).toEqual(await chain(false, movingFirst));
	}
});

test('an explicitly scheduled movement after a fixed rebuild cannot hide a contact without change tracking', async () => {
	const world = ECSpresso.create().withFixedTimestep(dt)
		.withPlugin(createTransform3DPlugin())
		.withPlugin(createPhysics3DPlugin({ layers }))
		.withPlugin(createSpatialIndex3DPlugin({
			phases: ['fixedUpdate'],
			ordering: { fixedUpdate: { after: [physics3DSystems.integrate] } },
		}))
		.disableChangeTracking().build();
	world.spawn({ ...createTransform3D(62, 0, 0), ...createRigidBody3D('static'), ...createSphereCollider(1), ...layers.body() });
	const actor = world.spawn({ ...createTransform3D(80, 0, 0), ...createRigidBody3D('dynamic'), ...createSphereCollider(1), ...layers.body() });
	world.addSystem('move').inPhase('fixedUpdate')
		.after(spatialIndex3DSystems.rebuild.fixedUpdate).before(physics3DSystems.collide)
		.setProcess(() => { actor.components.localTransform3D.x = 63.5; });
	await world.initialize();
	world.update(dt);
	expect(actor.components.localTransform3D.x).toBe(64);
	world.update(dt / 2);
	expect(world.getResource('spatialIndex3D').getEntry(actor.id)?.x).toBe(80);
	await world.dispose();
});

test('world contacts follow parent motion even with only a local snapshot', async () => {
	for (const phases of [undefined, ['fixedUpdate'], ['postUpdate']] as const) {
		const fixedOnly = phases?.[0] === 'fixedUpdate';
		const world = ECSpresso.create().withFixedTimestep(dt)
			.withPlugin(createTransform3DPlugin())
			.withPlugin(createCollision3DPlugin({ layers }))
			.withPlugin(createSpatialIndex3DPlugin(!phases || fixedOnly ? { phases } : {
				phases,
				ordering: { postUpdate: { after: [transform3DSystems.propagate], before: [collision3DSystems.detect] } },
			}))
			.disableChangeTracking().build();
		await world.initialize();
		const parent = world.spawn(createTransform3D(0, 0, 0));
		const wall = world.spawn({ ...createTransform3D(130, 0, 0), ...createAABB3DCollider(2, 2, 2), ...layers.body() });
		const child = world.spawnChild(parent.id, { ...createTransform3D(2, 0, 0), ...createSphereCollider(1), ...layers.body() });
		const pairs: number[][] = [];
		world.eventBus.subscribe('collision3D', ({ entityA, entityB }) => pairs.push([entityA, entityB]));
		world.update(dt);
		expect(pairs).toEqual([]);
		parent.components.localTransform3D.x = 128;
		world.update(dt / 2);
		expect(pairs).toEqual([[wall.id, child.id]]);
		const index = world.getResource('spatialIndex3D');
		expect(index.getEntry(child.id)?.x).toBe(fixedOnly ? 2 : 130);
		world.removeEntity(wall.id);
		world.removeEntity(child.id);
		world.update(dt);
		expect(index.queryBox(-1, -1, -1, 150, 1, 1)).toEqual([]);
		await world.dispose();
	}
});
