import { describe, expect, test } from 'bun:test';
import ECSpresso from '../../ecspresso';
import { createTransformPlugin, createTransform, transformSystems } from '../spatial/transform';
import { createCollisionPlugin, defineCollisionLayers, type LayersOf } from '../physics/collision';
import { createSpatialIndexPlugin } from '../spatial/spatial-index';
import {
	createProjectile, createProjectileDirection, createProjectilePlugin, createProjectileTarget,
	type ProjectileOptions, type ProjectilePluginOptions,
} from './projectile';

const dt = 1 / 60;
const shape = { width: 1, height: 1 };
const layers = defineCollisionLayers({ shot: ['enemy', 'solid'], enemy: [], solid: [], scenery: [] });
type Layer = LayersOf<typeof layers>;

function setup(options?: ProjectilePluginOptions<'combat', Layer>) {
	const world = ECSpresso.create().withFixedTimestep(dt)
		.withPlugin(createTransformPlugin())
		.withPlugin(createCollisionPlugin({ layers }))
		.withPlugin(createSpatialIndexPlugin({ cellSize: 2 }))
		.withPlugin(createProjectilePlugin<'combat', Layer>({ phase: 'fixedUpdate', ...options }))
		.build();
	const hits: number[] = [];
	const damage: number[] = [];
	world.eventBus.subscribe('projectileHit', event => hits.push(event.targetId));
	world.eventBus.subscribe('damage', event => damage.push(event.entityId));
	function target(x: number, layer: Layer = 'enemy') {
		return world.spawn({ ...createTransform(x, 0), ...layers[layer](), aabbCollider: shape });
	}
	const source = target(1);
	function shoot(options?: ProjectileOptions, homing?: number, speed = 600) {
		return world.spawn({
			...createTransform(0, 0), ...layers.shot(), aabbCollider: shape,
			...createProjectile(2, speed, source.id, options),
			...homing === undefined ? createProjectileDirection(1, 0) : createProjectileTarget(homing),
		});
	}
	return { world, target, shoot, hits, damage };
}

describe('projectile contact policy', () => {
	test('legacy movement misses thin targets and still publishes for both endpoint overlaps', () => {
		const { world, target, shoot, hits, damage } = setup();
		target(5);
		const a = target(10);
		const b = target(10);
		const shot = shoot();
		world.update(dt);
		expect(hits).toEqual([a.id, b.id]);
		expect(damage).toEqual(hits);
		expect(shot.components.localTransform.x).toBe(10);
	});

	test('first hit uses the nearest eligible target regardless of creation order and ignores queued collisions', () => {
		for (const reverse of [true, false]) {
			const { world, target, shoot, hits, damage } = setup();
			target(2, 'scenery');
			const early = reverse ? target(10) : undefined;
			const near = target(5);
			const far = early ?? target(10);
			const shot = shoot({ swept: true });
			// The native event can also arrive before fixed command playback.
			world.addSystem('late-contact').inPhase('fixedUpdate').setPriority(-1).setProcess(() => {
				expect(world.getEntity(shot.id)).toBeDefined();
				world.eventBus.publish('collision', {
					entityA: shot.id, entityB: far.id, layerA: 'shot', layerB: 'enemy', normalX: 1, normalY: 0, depth: 1,
				});
			});
			world.update(dt);
			expect(hits).toEqual([near.id]);
			expect(damage).toEqual(hits);
			expect(shot.components.localTransform.x).toBe(4);
			expect(world.getEntity(shot.id)).toBeUndefined();
		}
	});

	test('synchronous removals invalidate later contacts without splitting hit and damage', () => {
		const batch = setup();
		const a = batch.target(4);
		const b = batch.target(8);
		const first = batch.shoot({ swept: true });
		const second = batch.shoot({ swept: true });
		batch.world.eventBus.subscribe('damage', ({ entityId }) => { batch.world.removeEntity(entityId); });
		batch.world.update(dt);
		expect(batch.hits).toEqual([a.id, b.id]);
		expect(batch.damage).toEqual(batch.hits);
		expect(first.components.localTransform.x).toBeCloseTo(3);
		expect(second.components.localTransform.x).toBeCloseTo(7);

		const pierce = setup({ onContact: () => 'continue' });
		const enemy = pierce.target(4);
		pierce.target(8);
		pierce.shoot({ swept: true });
		pierce.world.eventBus.subscribe('projectileHit', ({ projectileId }) => { pierce.world.removeEntity(projectileId); });
		pierce.world.update(dt);
		expect(pierce.hits).toEqual([enemy.id]);
		expect(pierce.damage).toEqual(pierce.hits);
	});

	test('endpoint first chooses one hit and piercing never double-reports a native endpoint', () => {
		const first = setup();
		const a = first.target(10);
		first.target(10);
		first.shoot({ hitPolicy: 'first' });
		first.world.update(dt);
		expect(first.hits).toEqual([a.id]);
		expect(first.damage).toEqual(first.hits);

		const pierce = setup({ onContact: () => 'continue' });
		const enemy = pierce.target(10);
		const shot = pierce.shoot({ swept: true });
		pierce.world.update(dt);
		expect(pierce.hits).toEqual([enemy.id]);
		expect(pierce.world.getEntity(shot.id)).toBeDefined();
		pierce.world.update(dt);
		expect(pierce.hits).toEqual([enemy.id, enemy.id]);
		expect(pierce.damage).toEqual(pierce.hits);
	});

	test('a caller can pierce, prefer a tied solid and suppress automatic damage', () => {
		const { world, target, shoot, hits, damage } = setup({
			publishDamage: false,
			onContact({ hit, contacts }) {
				if (hit.layer === 'solid') return 'remove';
				return contacts.some(c => c.layer === 'solid' && c.fraction === hit.fraction) ? 'ignore' : 'continue';
			},
		});
		const first = target(3);
		target(6);
		const wall = target(6, 'solid');
		target(9);
		const shot = shoot({ swept: true });
		world.update(dt);
		expect(hits).toEqual([first.id, wall.id]);
		expect(damage).toEqual([]);
		expect(shot.components.localTransform.x).toBe(5);
		expect(world.getEntity(shot.id)).toBeUndefined();
	});

	test('range and lifetime clip linear and homing segments before inclusive contact and expiry', () => {
		for (const homing of [false, true]) {
			for (const range of [3, 6]) {
				const { world, target, shoot, hits, damage } = setup();
				const enemy = target(5);
				const shot = shoot({ swept: true, lifetime: 4 / 600, range }, homing ? enemy.id : undefined);
				world.update(dt);
				expect(shot.components.localTransform.x).toBeCloseTo(Math.min(4, range));
				expect(hits).toEqual(range === 3 ? [] : [enemy.id]);
				expect(damage).toEqual(hits);
				expect(world.getEntity(shot.id)).toBeUndefined();
			}
		}
	});

	test('zero-step frames and zero speed, then three steps expire without a rounding-residue step', () => {
		const { world, target, shoot, hits, damage } = setup({ onContact: () => 'continue' });
		const enemy = target(0);
		const shot = shoot({ swept: true, lifetime: 0.05, range: 12 }, undefined, 0);
		world.update(dt / 2);
		expect(shot.components.projectile.lifetime).toEqual(0.05);
		expect(hits).toEqual([]);
		world.update(3 * dt);
		expect(world.getEntity(shot.id)).toBeUndefined();
		expect(shot.components.localTransform.x).toBe(0);
		expect(shot.components.projectile.range).toBe(12);
		world.update(dt);
		expect(hits).toEqual([enemy.id, enemy.id, enemy.id]);
		expect(damage).toEqual(hits);
		expect(() => shoot({ lifetime: -1 })).toThrow(RangeError);
		expect(() => shoot({ range: Infinity })).toThrow(RangeError);
		expect(() => shoot({ swept: true }, undefined, NaN)).toThrow(RangeError);
	});

	test('a thrown contact policy still marks the homing pose it observed', () => {
		const { world, target, shoot } = setup({ onContact() { throw new Error('contact failed'); } });
		world.addSystem('watch-movement')
			.addQuery('moved', { with: ['localTransform', 'projectile'], changed: ['localTransform'] })
			.setProcess(() => {});
		const shot = shoot({ swept: true }, target(15).id);
		world.update(dt);
		expect(shot.components.localTransform.x).toBe(10);
		expect(() => world.update(dt)).toThrow('contact failed');
		expect(shot.components.localTransform.x).toBe(15);
		expect(world.getEntitiesWithQuery(['projectile'], [], ['localTransform']).map(entity => entity.id)).toEqual([shot.id]);
	});

	test('teardown from a hit callback stops further travel and change marks', async () => {
		for (const homing of [false, true]) {
			const { world, target, shoot } = setup();
			await world.initialize();
			try {
				const enemy = target(5);
				shoot({ swept: true, range: 12 }, homing ? enemy.id : undefined);
				const next = shoot({ swept: true, range: 12 }, homing ? enemy.id : undefined);
				world.eventBus.subscribe('projectileHit', () => { void world.dispose(); });
				world.update(dt);
				expect(next.components.localTransform.x).toBe(0);
			} finally {
				await world.dispose();
			}
		}
	});

	test('a child hurtbox is sampled after explicit fixed propagation', () => {
		const world = ECSpresso.create().withFixedTimestep(dt)
			.withPlugin(createTransformPlugin({ phase: 'fixedUpdate' }))
			.withPlugin(createCollisionPlugin({ layers }))
			.withPlugin(createProjectilePlugin<'combat', Layer>({
				phase: 'fixedUpdate', after: [transformSystems.propagate], publishDamage: false,
			})).build();
		const owner = world.spawn(createTransform(4, 0));
		const child = world.spawnChild(owner.id, { ...createTransform(1, 0), ...layers.enemy(), aabbCollider: shape });
		const damage: number[] = [];
		world.eventBus.subscribe('projectileHit', ({ targetId, damage }) => {
			expect(targetId).toBe(child.id);
			world.eventBus.publish('damage', { entityId: world.getParent(targetId) ?? targetId, amount: damage });
		});
		world.eventBus.subscribe('damage', event => damage.push(event.entityId));
		world.spawn({
			...createTransform(0, 0), ...layers.shot(), aabbCollider: shape,
			...createProjectile(2, 600, 0, { swept: true }), ...createProjectileDirection(1, 0),
		});
		world.update(dt);
		expect(damage).toEqual([owner.id]);
	});
});
