import { createTimer } from 'ecspresso/plugins/scripting/timers';
import type { Game } from '../game';
import { gameplay } from '../groups';
import type { AppEvents } from '../types';
import { spawnEnemyFormation } from '../utils';

const DIRECTION_VELOCITIES: Record<
	AppEvents['enemyMove']['direction'],
	{ x: number; y: number }
> = {
	'left': { x: -1, y: 0 },
	'right': { x: 1, y: 0 },
	'down': { x: 0, y: 2 },
};

function startEnemyWave(ecs: Game): void {
	const movementState = ecs.getResource('enemyMovementState');
	movementState.isMovingDown = false;
	movementState.currentDirection = 'right';
	movementState.lastEdgeHit = null;

	spawnEnemyFormation(ecs);
	ecs.eventBus.publish('enemyMove', { direction: 'right' });
}

export default function registerGameLogic(world: Game): void {
	world.addSystem('game-state')
		.setEventHandlers({
			gameInit({ ecs }) {
				const gameState = ecs.getResource('gameState');
				const score = ecs.getResource('score');

				gameState.status = 'ready';
				gameState.level = 1;
				gameState.lives = 3;
				gameState.playerDeathPending = false;
				score.value = 0;

				ecs.eventBus.publish('updateScore', { points: 0 });
				ecs.eventBus.publish('updateLives', { lives: gameState.lives });
			},

			gameStart({ ecs }) {
				const gameState = ecs.getResource('gameState');
				gameState.status = 'playing';
				ecs.enableSystemGroup(gameplay);

				startEnemyWave(ecs);
			},

			gamePause({ ecs }) {
				ecs.getResource('gameState').status = 'paused';
				ecs.disableSystemGroup(gameplay);
			},

			gameResume({ ecs }) {
				ecs.getResource('gameState').status = 'playing';
				ecs.enableSystemGroup(gameplay);
			},

			gameOver({ ecs }) {
				ecs.getResource('gameState').status = 'gameOver';
				ecs.disableSystemGroup(gameplay);
			},

			levelComplete({ ecs }) {
				ecs.getResource('gameState').level += 1;
				ecs.spawn({
					timers: {
						levelTransition: createTimer(1.5, {
							onComplete: ({ entityId }) => {
								ecs.eventBus.publish('levelTransitionComplete');
								ecs.commands.removeEntity(entityId);
							},
						}),
					},
				});
			},

			levelTransitionComplete({ ecs }) {
				const gameState = ecs.getResource('gameState');
				if (gameState.status !== 'playing') return;

				startEnemyWave(ecs);
			},

			descentComplete({ ecs }) {
				const movementState = ecs.getResource('enemyMovementState');
				const enemies = ecs.getEntitiesWithQuery(['enemy', 'worldTransform']);
				const minX = Math.min(
					...enemies.map((enemy) => enemy.components.worldTransform.x),
				);

				movementState.isMovingDown = false;
				movementState.currentDirection = minX < 30 ? 'right' : 'left';
				ecs.eventBus.publish('enemyMove', {
					direction: movementState.currentDirection,
				});
			},

			enemyMove({ data, ecs }) {
				const config = ecs.getResource('config');
				const gameState = ecs.getResource('gameState');
				const enemies = ecs.getEntitiesWithQuery(['enemy', 'velocity']);

				const speedMultiplier = 1.0 + (gameState.level - 1) * 0.2;
				const baseSpeed = config.enemySpeed * speedMultiplier;
				const velocityMultiplier = DIRECTION_VELOCITIES[data.direction];

				for (const enemy of enemies) {
					const { velocity } = enemy.components;
					velocity.x = velocityMultiplier.x * baseSpeed;
					velocity.y = velocityMultiplier.y * baseSpeed;
					ecs.markChanged(enemy.id, 'velocity');
				}
			},
		});
	world.addSystem('enemy-controller')
		.inGroup(gameplay)
		.addQuery('enemies', { with: ['enemy', 'worldTransform'] })
		.withResources(['gameState', 'enemyMovementState', 'bounds', 'score'])
		.setProcess(
			(
				{
					queries: { enemies },
					dt,
					ecs,
					resources: {
						gameState,
						enemyMovementState: movementState,
						bounds,
						score,
					},
				},
			) => {
				if (enemies.length === 0) return;

				const worldTransforms = enemies.map((enemy) => enemy.components.worldTransform);
				const minX = Math.min(...worldTransforms.map((worldTransform) => worldTransform.x));
				const maxX = Math.max(...worldTransforms.map((worldTransform) => worldTransform.x));
				const maxY = Math.max(...worldTransforms.map((worldTransform) => worldTransform.y));

				// Game over if enemies reach bottom
				if (maxY > bounds.height - 100) {
					ecs.eventBus.publish('gameOver', { win: false, score: score.value });
					return;
				}

				// Check for edge hit and trigger descent
				const padding = 30;
				const currentEdge = minX < padding ? 'left' : maxX > bounds.width - padding ? 'right' : null;
				const shouldDescend = currentEdge !== null &&
					currentEdge !== movementState.lastEdgeHit &&
					!movementState.isMovingDown;

				if (shouldDescend) {
					movementState.lastEdgeHit = currentEdge;
					movementState.isMovingDown = true;
					ecs.eventBus.publish('enemyMove', { direction: 'down' });
					ecs.spawn({
						timers: {
							descent: createTimer(0.5, {
								onComplete: ({ entityId }) => {
									ecs.eventBus.publish('descentComplete');
									ecs.commands.removeEntity(entityId);
								},
							}),
						},
					});
				}

				// Random enemy shooting
				if (Math.random() < 0.02 * dt * gameState.level) {
					const randomIndex = Math.floor(Math.random() * enemies.length);
					const randomEnemy = enemies[randomIndex];
					if (randomEnemy) {
						ecs.eventBus.publish('enemyShoot', { enemyId: randomEnemy.id });
					}
				}
			},
		);
	world.addSystem('player-input')
		.inGroup(gameplay)
		.inPhase('preUpdate')
		.withResources(['inputState', 'config'])
		.setProcessEach(
			{ with: ['player', 'velocity'], mutates: ['velocity'] },
			({ entity, resources: { inputState: input, config } }) => {
				entity.components.velocity.x = input.actions.isActive('moveLeft') ? -config.playerSpeed : input.actions.isActive('moveRight') ? config.playerSpeed : 0;
			},
		);
}
