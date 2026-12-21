/**
 * Projectile Plugin for ECSpresso
 *
 * Provides projectile movement (homing and linear) and collision integration.
 * Homing projectiles track a target entity's position each frame.
 * Linear projectiles move in a fixed direction.
 * By default, collision events trigger `projectileHit` and `damage`. Opted-in
 * shots resolve their own endpoint or swept contacts during movement.
 */

import { systemGroupFor, type GroupOption, type GroupOptions } from '../../utils/plugin-group';
import { defineSystemRef, type SystemOrderingOptions, definePlugin, type BasePluginOptions } from 'ecspresso';
import type { ComponentsConfig, EventsConfig, Vector2D } from 'ecspresso';
import type { LocalTransform, TransformWorldConfig } from '../spatial/transform';
import type { CollisionComponentTypes, CollisionEventTypes, ColliderHit, ColliderQuery } from '../physics/collision';
import { createColliderQuery } from '../../utils/collision-queries';
import type { DamageEvent } from './health';

// ==================== Component Types ====================

/** Optional per-shot travel and contact behavior. */
export interface ProjectileOptions {
	/** Remaining seconds of movement, measured in the configured phase. */
	lifetime?: number;
	/** Remaining travel distance in world units. */
	range?: number;
	/** Cast the projectile shape over each movement segment. */
	swept?: boolean;
	/** Default: first for swept shots and all for endpoint shots. */
	hitPolicy?: 'first' | 'all';
}

export interface Projectile extends ProjectileOptions {
	damage: number;
	speed: number;
	/** Entity that fired this projectile */
	sourceId: number;
}

/**
 * Homing target — projectile tracks this entity's position each frame.
 */
export interface ProjectileTarget {
	entityId: number;
}

/**
 * Fixed direction for non-homing projectiles (normalized).
 */
export interface ProjectileDirection {
	x: number;
	y: number;
}

/**
 * Component types provided by the projectile plugin.
 */
export interface ProjectileComponentTypes {
	projectile: Projectile;
	projectileTarget: ProjectileTarget;
	projectileDirection: ProjectileDirection;
}

// ==================== Event Types ====================

/**
 * Event fired when a projectile hits a target via collision.
 */
export interface ProjectileHitEvent {
	projectileId: number;
	targetId: number;
	damage: number;
}

/**
 * Event types provided by the projectile plugin.
 */
export interface ProjectileEventTypes {
	projectileHit: ProjectileHitEvent;
	damage: DamageEvent;
}

// ==================== WorldConfig ====================

/**
 * WorldConfig representing the projectile plugin's provided types.
 */
export type ProjectileWorldConfig =
	ComponentsConfig<ProjectileComponentTypes>
	& EventsConfig<ProjectileEventTypes>;

// ==================== Plugin Options ====================

/** Public processing references. Factory before/after options target `homing` only. */
export const projectileSystems = Object.freeze({
	homing: defineSystemRef('combat.projectile.homing'),
	linear: defineSystemRef('combat.projectile.linear'),
});

export interface ProjectileContact<L extends string = string> {
	readonly projectileId: number;
	readonly hit: ColliderHit<L>;
	readonly contacts: readonly ColliderHit<L>[];
}

const defaultGroup = 'combat';

export interface ProjectilePluginOptions<G extends GroupOption = GroupOption<typeof defaultGroup>, L extends string = string> extends BasePluginOptions<G>, SystemOrderingOptions {
	/**
	 * For shots using travel limits, sweeps or an explicit hit policy.
	 * Ignore skips a contact, continue publishes and pierces, and remove
	 * publishes and stops. Return undefined for the shot's default policy.
	 */
	onContact?: (contact: ProjectileContact<L>) => 'ignore' | 'continue' | 'remove' | undefined;
	/**
	 * Whether to auto-publish `damage` events on hit.
	 * Requires the health plugin to be installed. (default: true)
	 */
	publishDamage?: boolean;
}

// ==================== Helper Functions ====================

/**
 * Create a projectile component.
 *
 * @param damage Damage dealt on hit
 * @param speed Movement speed in pixels per second
 * @param sourceId Entity that fired this projectile
 * @param options Optional movement limits and hit policy for a root-space shot
 * @returns Component object suitable for spreading into spawn()
 */
export function createProjectile(
	damage: number,
	speed: number,
	sourceId: number,
	options?: ProjectileOptions,
): Pick<ProjectileComponentTypes, 'projectile'> {
	const projectile = { ...options, damage, speed, sourceId };
	if (usesContactQuery(projectile)) validateTravel(projectile);
	return { projectile };
}

function usesContactQuery(shot: Projectile): boolean {
	return shot.swept === true || shot.hitPolicy !== undefined || shot.lifetime !== undefined || shot.range !== undefined;
}

function validateTravel(shot: Projectile): void {
	if (!Number.isFinite(shot.speed) || shot.speed < 0) throw new RangeError('Invalid projectile speed');
	if (shot.lifetime !== undefined && (!Number.isFinite(shot.lifetime) || shot.lifetime < 0)) {
		throw new RangeError('Invalid projectile lifetime');
	}
	if (shot.range !== undefined && (!Number.isFinite(shot.range) || shot.range < 0)) {
		throw new RangeError('Invalid projectile range');
	}
}

// A limit such as 0.05 seconds can leave a tiny positive remainder after
// three 1/60 steps. Never give that rounding residue its own contact pass.
function remaining(limit: number, consumed: number): number {
	const difference = limit - consumed;
	return difference <= consumed * 1e-10 ? 0 : difference;
}

type ContactQuery<L extends string> = (query: ColliderQuery<L>) => ColliderHit<L>[];

function eligibleContacts<L extends string>(
	query: ContactQuery<L>,
	components: Partial<CollisionComponentTypes<L>>,
	id: number,
	shot: Projectile,
	from: LocalTransform,
	to: Vector2D,
): ColliderHit<L>[] {
	const shape = components.aabbCollider ?? components.circleCollider;
	const layer = components.collisionLayer;
	if (!shape || !layer) return [];
	const exclude = [id, shot.sourceId];
	// Endpoint shots require positive overlap. Rank those overlaps by their
	// actual entry fractions so a first-hit policy also works without a sweep.
	let endpoints: Set<number> | undefined;
	if (!shot.swept) {
		const overlaps = query({ position: to, shape, strict: true, exclude });
		if (!overlaps.length) return [];
		endpoints = new Set(overlaps.map(hit => hit.entityId));
	}
	return query({ from, to, shape, exclude }).filter(hit => hit.layer !== undefined
		&& (layer.collidesWith.includes(hit.layer) || hit.collidesWith.includes(layer.layer))
		&& (!endpoints || endpoints.has(hit.entityId)));
}

/**
 * Create a homing projectile target component.
 *
 * @param entityId Target entity to track
 * @returns Component object suitable for spreading into spawn()
 */
export function createProjectileTarget(entityId: number): Pick<ProjectileComponentTypes, 'projectileTarget'> {
	return { projectileTarget: { entityId } };
}

/**
 * Create a fixed-direction projectile component (auto-normalizes).
 *
 * @param x Direction x
 * @param y Direction y
 * @returns Component object suitable for spreading into spawn()
 */
export function createProjectileDirection(x: number, y: number): Pick<ProjectileComponentTypes, 'projectileDirection'> {
	const len = Math.sqrt(x * x + y * y);
	if (len === 0) return { projectileDirection: { x: 0, y: -1 } };
	return { projectileDirection: { x: x / len, y: y / len } };
}

// ==================== Plugin Factory ====================

const systemLabels = {
	homing: 'projectile-homing',
	linear: 'projectile-linear',
	collision: 'projectile-collision',
} as const;

/**
 * Create a projectile plugin for ECSpresso.
 *
 * Provides homing and linear projectile movement systems, plus
 * automatic collision-to-damage integration.
 * When the collision plugin uses a typed layer map, pass the same layer union
 * as the second generic parameter, for example
 * `createProjectilePlugin<'combat', LayersOf<typeof layers>>()`.
 *
 * @example
 * ```typescript
 * // Spawn a homing projectile:
 * ecs.spawn({
 *   ...createProjectile(10, 400, turretId),
 *   ...createProjectileTarget(enemyId),
 *   ...createLocalTransform(x, y),
 *   ...createCircleCollider(4),
 *   ...collisionLayers.turretProjectile(),
 *   sprite: bulletSprite,
 *   renderLayer: 'projectiles',
 * });
 * ```
 */
export function createProjectilePlugin<const G extends GroupOption = GroupOption<typeof defaultGroup>, L extends string = string>(
	...args: GroupOptions<ProjectilePluginOptions<G, L>, G, typeof defaultGroup>
) {
	const [options] = args;
	const systemGroup = systemGroupFor<G, typeof defaultGroup>(defaultGroup, args);
	const {
		priority = 300,
		phase = 'update',
		publishDamage = true,
	} = options ?? {};

	return definePlugin('projectile')
		.withComponentTypes<ProjectileComponentTypes>()
		.withEventTypes<ProjectileEventTypes>()
		.withLabels(...Object.values(systemLabels))
		.withGroups(systemGroup)
		.requires<
			TransformWorldConfig &
			EventsConfig<CollisionEventTypes<L>>
		>()
		.install((world) => {
			function publishHit(projectileId: number, targetId: number, shot: Projectile) {
				world.eventBus.publish('projectileHit', { projectileId, targetId, damage: shot.damage });
				if (publishDamage) {
					world.eventBus.publish('damage', { entityId: targetId, amount: shot.damage, sourceId: shot.sourceId });
				}
			}

			function liveTarget(hit: ColliderHit<L>): boolean {
				return world.getEntity(hit.entityId) !== undefined;
			}

			// Query contacts during movement, before this phase's command flush.
			// Sample target poses once per batch and never mutate the solver.
			function advance(
				id: number, position: LocalTransform, dx: number, dy: number, dt: number,
				query: ContactQuery<L>, homing: boolean,
			) {
				const components: (Partial<CollisionComponentTypes<L>> & { projectile?: Projectile }) | undefined = world.getEntity(id)?.components;
				const shot = components?.projectile;
				if (!shot) return;
				validateTravel(shot);
				if (world.getParent(id) !== null) throw new Error('Projectile contact queries require a root-space projectile');
				const duration = Math.min(shot.lifetime ?? Infinity, dt);
				const length = Math.hypot(dx, dy);
				const distance = length ? Math.min(shot.speed * duration, shot.range ?? Infinity, homing ? length : Infinity) : 0;
				const scale = length ? distance / length : 0;
				const x = position.x;
				const y = position.y;
				const to = { x: x + dx * scale, y: y + dy * scale };
				const candidates = eligibleContacts(query, components, id, shot, position, to);
				const contacts = options?.onContact ? candidates.filter(liveTarget) : candidates;
				const first = shot.hitPolicy ? shot.hitPolicy === 'first' : shot.swept;
				if (homing && length > distance) position.rotation = Math.atan2(dy, dx);
				position.x = to.x;
				position.y = to.y;
				let remove = false;
				let fraction = 1;
				for (const hit of contacts) {
					// Synchronous subscribers may have removed an entity since
					// sampling. Queued removals stay visible until playback.
					if (!liveTarget(hit)) continue;
					const action = options?.onContact?.({ projectileId: id, hit, contacts });
					if (options?.onContact) {
						if (world.entityManager.isClosed || world.getComponent(id, 'projectile') !== shot) return;
						if (action === 'ignore' || !liveTarget(hit)) continue;
					}
					const stop = action === 'remove' || (action === undefined && first);
					if (stop && shot.swept) {
						fraction = hit.fraction;
						position.x = x + (to.x - x) * fraction;
						position.y = y + (to.y - y) * fraction;
					}
					publishHit(id, hit.entityId, shot);
					if (world.entityManager.isClosed || world.getComponent(id, 'projectile') !== shot) return;
					if (action !== 'continue') remove = true;
					if (stop) break;
				}

				if (shot.lifetime !== undefined || shot.range !== undefined) {
					if (shot.lifetime !== undefined) shot.lifetime = remaining(shot.lifetime, duration * fraction);
					if (shot.range !== undefined) shot.range = remaining(shot.range, distance * fraction);
					world.markChanged(id, 'projectile');
				}
				if (remove || shot.lifetime === 0 || shot.range === 0) world.commands.removeEntity(id);
			}

			// Homing projectiles — track target position each frame
			world
				.addSystem(systemLabels.homing)
				.withRef(projectileSystems.homing)
				.before(...options?.before ?? [])
				.after(...options?.after ?? [])
				.setPriority(priority)
				.inPhase(phase)
				.inGroup(systemGroup)
				.addQuery('homing', {
					with: ['projectile', 'projectileTarget', 'localTransform'],
				})
				.setProcess(({ queries, ecs, dt }) => {
					let query: ContactQuery<L> | undefined;
					for (const entity of queries.homing) {
						const { projectile, projectileTarget } = entity.components;

						// Target no longer exists — remove projectile
						if (!ecs.getEntity(projectileTarget.entityId)) {
							ecs.commands.removeEntity(entity.id);
							continue;
						}

						const targetTransform = ecs.getComponent(projectileTarget.entityId, 'worldTransform');
						if (!targetTransform) {
							ecs.commands.removeEntity(entity.id);
							continue;
						}

						const localTransform = ecs.getComponent(entity.id, 'localTransform');
						if (!localTransform) continue;
						const dx = targetTransform.x - localTransform.x;
						const dy = targetTransform.y - localTransform.y;
						if (usesContactQuery(projectile)) {
							query ??= createColliderQuery<L>(world);
							try {
								advance(entity.id, localTransform, dx, dy, dt, query, true);
							} finally {
								if (!ecs.entityManager.isClosed) ecs.markChanged(entity.id, 'localTransform');
							}
							if (ecs.entityManager.isClosed) return;
							continue;
						}
						const distSq = dx * dx + dy * dy;
						const step = projectile.speed * dt;

						if (distSq <= step * step) {
							localTransform.x = targetTransform.x;
							localTransform.y = targetTransform.y;
						} else {
							const dist = Math.sqrt(distSq);
							localTransform.x += (dx / dist) * step;
							localTransform.y += (dy / dist) * step;
							localTransform.rotation = Math.atan2(dy, dx);
						}
						ecs.markChanged(entity.id, 'localTransform');
					}
				});

			// Linear projectiles — move in fixed direction
			world
				.addSystem(systemLabels.linear)
				.withRef(projectileSystems.linear)
				.setPriority(priority)
				.inPhase(phase)
				.inGroup(systemGroup)
				.addQuery('linear', {
					with: ['projectile', 'projectileDirection', 'localTransform'],
					mutates: ['localTransform'],
				})
				.setProcess(({ queries, dt }) => {
					let query: ContactQuery<L> | undefined;
					for (const entity of queries.linear) {
						const { projectile, projectileDirection, localTransform, projectileTarget } = entity.components;
						if (usesContactQuery(projectile)) {
							if (projectileTarget) continue;
							query ??= createColliderQuery<L>(world);
							advance(entity.id, localTransform, projectileDirection.x, projectileDirection.y, dt, query, false);
							if (world.entityManager.isClosed) return;
							continue;
						}
						const step = projectile.speed * dt;
						localTransform.x += projectileDirection.x * step;
						localTransform.y += projectileDirection.y * step;
					}
				});

			// Collision integration — route collision events to projectileHit + damage
			world
				.addSystem(systemLabels.collision)
				.inGroup(systemGroup)
				.setEventHandlers({
					collision({ data, ecs }) {
						if (!ecs.getEntity(data.entityA) || !ecs.getEntity(data.entityB)) return;

						const projectileA = ecs.getComponent(data.entityA, 'projectile');
						const projectileB = ecs.getComponent(data.entityB, 'projectile');

						const isAProjectile = projectileA !== undefined;
						const projectileData = isAProjectile ? projectileA : projectileB;
						if (!projectileData || usesContactQuery(projectileData)) return;

						const projectileId = isAProjectile ? data.entityA : data.entityB;
						const targetId = isAProjectile ? data.entityB : data.entityA;

						// Don't hit the entity that fired this projectile
						if (targetId === projectileData.sourceId) return;

						publishHit(projectileId, targetId, projectileData);
						ecs.commands.removeEntity(projectileId);
					},
				});
		});
}
