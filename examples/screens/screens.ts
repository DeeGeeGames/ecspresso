import { createBeanGraphics, examplePalette } from '../brand';
import { Graphics, Text, TextStyle, Container, Sprite } from 'pixi.js';
import ECSpresso from "ecspresso";
import { randomFrom } from '../utils';
import {
	createRenderer2DPlugin,
	createSpriteComponents,
} from "ecspresso/plugins/rendering/renderer2D";
import { createTimerPlugin, createTimer } from "ecspresso/plugins/scripting/timers";

// -- Constants --

const SCREEN_W = 800;
const SCREEN_H = 500;
const GAME_DURATION = 20;
const DOT_COLORS = [0x9d683d, 0xb85b3d, 0x6b4a33, 0xc8956a, 0x8c674c, 0x3c2516] as const;

const nextSpawnInterval = () => 0.4 + Math.random() * 0.7;

// -- ECS setup with screen definitions --

const ecs = ECSpresso
	.create()
	.withPlugin(createRenderer2DPlugin({
		background: examplePalette.background,
		width: SCREEN_W,
		height: SCREEN_H,
	}))
	.withPlugin(createTimerPlugin<'life' | 'gameOver' | 'dotSpawn'>())
	.withComponentTypes<{
		dot: { speed: number };
		clock: true;
	}>()
	.withScreens(screens => screens
		.add('menu', {
			initialState: () => ({}),
		})
		.add('playing', {
			initialState: () => ({ score: 0 }),
		})
		.add('paused', {
			initialState: () => ({}),
		})
		.add('gameOver', {
			initialState: (config: { finalScore: number }) => ({
				finalScore: config.finalScore,
			}),
		})
	)
	.build();

await ecs.initialize();

const pixiApp = ecs.getResource('pixiApp');

// -- UI helpers --

function createLabel(label: string, size: number, color: string): Text {
	const text = new Text({
		text: label,
		style: new TextStyle({
			fontFamily: 'monospace',
			fontSize: size,
			fill: color,
			align: 'center',
		}),
	});
	text.anchor.set(0.5);
	return text;
}

function centeredAt(text: Text, x: number, y: number): Text {
	text.position.set(x, y);
	return text;
}

// -- Screen UI containers --

// Menu
const menuContainer = new Container();
menuContainer.addChild(
	centeredAt(createLabel('Bean Catcher', 44, '#3c2516'), SCREEN_W / 2, SCREEN_H / 2 - 40),
	centeredAt(createLabel('Press SPACE to start', 18, '#6b4a33'), SCREEN_W / 2, SCREEN_H / 2 + 30),
);

// Playing HUD
const hudContainer = new Container();
const scoreText = createLabel('Score: 0', 20, '#3c2516');
scoreText.anchor.set(0, 0);
scoreText.position.set(12, 10);
const timerText = createLabel('20', 20, '#3c2516');
timerText.anchor.set(1, 0);
timerText.position.set(SCREEN_W - 12, 10);
hudContainer.addChild(scoreText, timerText);

// Pause overlay
const pauseContainer = new Container();
pauseContainer.addChild(
	new Graphics().rect(0, 0, SCREEN_W, SCREEN_H).fill({ color: examplePalette.background, alpha: 0.94 }),
	centeredAt(createLabel('PAUSED', 44, '#3c2516'), SCREEN_W / 2, SCREEN_H / 2 - 20),
	centeredAt(createLabel('Press P to resume', 18, '#6b4a33'), SCREEN_W / 2, SCREEN_H / 2 + 30),
);

// Game Over
const gameOverContainer = new Container();
const finalScoreText = centeredAt(createLabel('Score: 0', 28, '#3c2516'), SCREEN_W / 2, SCREEN_H / 2);
gameOverContainer.addChild(
	centeredAt(createLabel('Time\'s Up!', 44, '#b85b3d'), SCREEN_W / 2, SCREEN_H / 2 - 60),
	finalScoreText,
	centeredAt(createLabel('Press SPACE to play again', 18, '#6b4a33'), SCREEN_W / 2, SCREEN_H / 2 + 50),
);

// Add all to stage (hidden by default)
[menuContainer, hudContainer, pauseContainer, gameOverContainer].forEach(c => {
	c.visible = false;
	pixiApp.stage.addChild(c);
});

// -- Dot spawning --

function spawnDot() {
	const radius = 14 + Math.random() * 14;
	const color = randomFrom(DOT_COLORS);
	const x = radius + Math.random() * (SCREEN_W - radius * 2);
	const speed = 60 + Math.random() * 120;
	const lifetime = (SCREEN_H + radius * 2) / speed;

	const gfx = createBeanGraphics(radius, color);
	const sprite = new Sprite(pixiApp.renderer.generateTexture(gfx));
	sprite.anchor.set(0.5);
	sprite.eventMode = 'static';
	sprite.cursor = 'pointer';

	const entity = ecs.spawn({
		...createSpriteComponents(sprite, { x, y: -radius }, { anchor: { x: 0.5, y: 0.5 } }),
		dot: { speed },
		timers: {
			life: createTimer(lifetime, {
				onComplete: ({ entityId }) => ecs.removeEntity(entityId),
			}),
		},
	});

	sprite.on('pointerdown', () => {
		if (!ecs.isCurrentScreen('playing')) return;
		ecs.getScreenState('playing').score += 1;
		ecs.removeEntity(entity.id);
	});
}

// -- Screen lifecycle: spawn the playing-screen clock entity --

ecs.onScreenEnter('playing', ({ ecs }) => {
	ecs.enableSystemGroup('timers');
	ecs.spawn({
		clock: true,
		timers: {
			gameOver: createTimer(GAME_DURATION, {
				onComplete: () => {
					const state = ecs.getScreenState('playing');
					void ecs.setScreen('gameOver', { finalScore: state.score });
				},
			}),
			dotSpawn: createTimer(nextSpawnInterval()),
		},
	}, { scope: 'playing' });
});

// -- Pause: freeze all timers while the paused overlay is on top --
// The timer plugin's tick system runs globally, so screen-gating doesn't pause it.

// Pause the update system, preserving elapsed time and intentionally inactive slots.
ecs.onScreenEnter('paused', () => ecs.disableSystemGroup('timers'));
ecs.onScreenExit('playing', () => ecs.disableSystemGroup('timers'));
ecs.onScreenResume('playing', () => ecs.enableSystemGroup('timers'));
ecs.disableSystemGroup('timers');

// -- Systems --

// Singleton queries return the first match or undefined; they do not enforce uniqueness.
// Screen UI visibility — runs every frame regardless of current screen
ecs.addSystem('screenUI')
	.inPhase('render')
	.runWhenEmpty() // Menu and game-over UI still render without a gameplay clock.
	.addSingleton('clock', { with: ['clock', 'timers'] })
	.setProcess(({ ecs, queries }) => {
		menuContainer.visible = ecs.isCurrentScreen('menu');
		hudContainer.visible = ecs.isScreenActive('playing');
		pauseContainer.visible = ecs.isCurrentScreen('paused');
		gameOverContainer.visible = ecs.isCurrentScreen('gameOver');

		const playingState = ecs.tryGetScreenState('playing');
		const clock = queries.clock;
		if (playingState && clock) {
			const game = clock.components.timers['gameOver'];
			const remaining = game ? Math.max(0, game.duration - game.elapsed) : 0;
			scoreText.text = `Score: ${playingState.score}`;
			timerText.text = `${Math.ceil(remaining)}`;
		}

		const gameOverState = ecs.tryGetScreenState('gameOver');
		if (gameOverState) {
			finalScoreText.text = `Final Score: ${gameOverState.finalScore}`;
		}
	});

// Dot spawner — re-arms its slot each cycle with a fresh random duration
// These application systems share a playing gate; plugins retain their own groups.
const playing = ecs.systemScope({ inScreens: ['playing'] });

playing.addSystem('dotSpawner')
	.addSingleton('clock', { with: ['clock', 'timers'] })
	.setProcess(({ queries }) => {
		const clock = queries.clock;
		if (!clock) return;
		const slot = ecs.getComponent(clock.id, 'timers')?.['dotSpawn'];
		if (!slot?.justFinished) return;
		spawnDot();
		slot.elapsed = 0;
		slot.duration = nextSpawnInterval();
		slot.active = true;
		ecs.markChanged(clock.id, 'timers');
	});

// Dot movement — lifetime expiry is handled by the timer plugin's onComplete
playing.addSystem('dotMovement')
	.setProcessEach({ with: ['dot', 'localTransform'], mutates: ['localTransform'] }, ({ entity, dt }) => {
		entity.components.localTransform.y += entity.components.dot.speed * dt;
	});

// -- Keyboard input --

document.addEventListener('keydown', (e) => {
	if (e.code === 'Space') {
		e.preventDefault();
		if (ecs.isCurrentScreen('menu') || ecs.isCurrentScreen('gameOver')) {
			void ecs.setScreen('playing', {});
		}
	}

	if (e.code === 'KeyP' || e.code === 'Escape') {
		e.preventDefault();
		if (ecs.isCurrentScreen('playing')) {
			void ecs.pushScreen('paused', {});
		} else if (ecs.isCurrentScreen('paused')) {
			void ecs.popScreen();
		}
	}
});

// -- Start on the menu screen --

await ecs.setScreen('menu', {});
