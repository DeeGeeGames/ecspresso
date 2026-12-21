import ECSpresso from 'ecspresso';
import { createTransformPlugin, createTransform } from 'ecspresso/plugins/spatial/transform';
import { createCollisionPlugin, defineCollisionLayers, type LayersOf } from 'ecspresso/plugins/physics/collision';
import {
	createProjectilePlugin, createProjectile, createProjectileDirection,
	type ProjectileOptions,
} from 'ecspresso/plugins/combat/projectile';

const layers = defineCollisionLayers({ shot: ['hurtbox', 'solid'], hurtbox: [], solid: [] });
const shape = { width: 1, height: 1 };
const dt = 1 / 60;

async function fire(name: string, positions: readonly number[], options?: ProjectileOptions, steps = 1, pierce = false) {
	const world = ECSpresso.create().withFixedTimestep(dt)
		.withPlugin(createTransformPlugin({ phase: pierce ? 'fixedUpdate' : 'postUpdate', priority: 500 }))
		.withPlugin(createCollisionPlugin({ layers }))
		.withPlugin(createProjectilePlugin<'combat', LayersOf<typeof layers>>({
			phase: 'fixedUpdate', priority: 300, publishDamage: !pierce,
			onContact({ hit, contacts }) {
				if (!pierce) return;
				if (hit.layer === 'solid') return 'remove';
				// Block damage through a wall even if the hurtbox was created first.
				if (contacts.some(other => other.layer === 'solid' && other.fraction === hit.fraction)) return 'ignore';
				return 'continue';
			},
		})).build();
	await world.initialize();
	try {
		const hits: number[] = [];
		const damage: number[] = [];
		world.eventBus.subscribe('projectileHit', event => {
			hits.push(event.targetId);
			const owner = world.getParent(event.targetId);
			if (pierce && owner !== null) world.eventBus.publish('damage', { entityId: owner, amount: event.damage });
		});
		world.eventBus.subscribe('damage', event => damage.push(event.entityId));
		for (const x of positions) {
			if (!pierce) {
				world.spawn({ ...createTransform(x, 0), ...layers.hurtbox(), aabbCollider: shape });
				continue;
			}
			const owner = world.spawn(createTransform(x - 1, 0));
			world.spawnChild(owner.id, { ...createTransform(1, 0), ...layers.hurtbox(), aabbCollider: shape });
		}
		if (pierce) world.spawn({ ...createTransform(25, 0), ...layers.solid(), aabbCollider: shape });
		const shot = world.spawn({
			...createTransform(0, 0), ...layers.shot(), aabbCollider: shape,
			...createProjectile(1, 600, 0, options), ...createProjectileDirection(1, 0),
		});
		const pose = shot.components.localTransform;
		world.update(dt * steps);
		console.log(name, { steps: world.completedFixedSteps, x: pose.x, hits, damage });
	} finally {
		await world.dispose();
	}
}

await fire('Legacy crossing', [5]);
await fire('Legacy endpoint', [10, 10]);
await fire('Swept crossing', [5], { swept: true });
await fire('First endpoint', [10, 10], { hitPolicy: 'first' });
await fire('Clipped short', [5], { swept: true, range: 3 });
await fire('Pierce until solid', [5, 15, 25], { swept: true, lifetime: 0.1 }, 3, true);
