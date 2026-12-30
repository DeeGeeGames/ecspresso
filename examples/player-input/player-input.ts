import { createCupTexture, examplePalette } from '../brand';
import { Sprite } from 'pixi.js';
import ECSpresso from 'ecspresso';
import { createInputPlugin, inputControls, gamepadButtonsOn } from 'ecspresso/plugins/input/input';
import { createRenderer2DPlugin, createLocalTransform } from 'ecspresso/plugins/rendering/renderer2D';
import { runPadHandoff } from './pad-handoff';

function element(selector: string) {
	const result = document.querySelector(selector);
	if (!(result instanceof HTMLElement)) throw new Error(`Missing ${selector}`);
	return result;
}

const stick = element('#stick');
const thumb = element('#stick span');
const boost = element('#boost');
const output = element('output');
const report = element('ol');
async function reportPadHandoff() {
	for (const message of await runPadHandoff()) {
		const item = document.createElement('li');
		item.textContent = message;
		report.appendChild(item);
	}
}
// An embedded demo can render before it receives keyboard focus.
void reportPadHandoff();

const ecs = ECSpresso.create()
	.withPlugin(createRenderer2DPlugin({ background: examplePalette.background }))
	.withPlugin(createInputPlugin({
		fixed: true,
		capturePointers: true,
		actions: {
			up: { codes: ['KeyW'], keys: ['ArrowUp'] },
			down: { codes: ['KeyS'], keys: ['ArrowDown'] },
			left: { codes: ['KeyA'], keys: ['ArrowLeft'] },
			right: { codes: ['KeyD'], keys: ['ArrowRight'] },
			stickX: {},
			stickY: {},
			boost: { codes: ['Space'], gamepadButtons: gamepadButtonsOn(0, 0) },
		},
	}))
	.build();

const input = ecs.getResource('inputState');
const controls = inputControls(input);
const touch = controls.virtual();
const radius = 30;
const keys = ['up', 'down', 'left', 'right'] as const;
let presses = 0;

// Each observed press counts, including a quick tap between simulation steps.
ecs.addSystem('drive').inPhase('fixedUpdate')
	.withResources(['pixiApp'])
	.addSingleton('player', { with: ['localTransform'], mutates: ['localTransform'] })
	.setProcess(({ queries, dt, resources }) => {
		const entity = queries.player;
		if (!entity) return;
		const step = controls.fixedStep();
		for (const event of step.transitions) {
			if (event.type === 'activated' && event.action === 'boost') presses++;
		}
		// This application prefers a digital direction, then touch, then the pad.
		const x = Number(step.isActive('right')) - Number(step.isActive('left'));
		const y = Number(step.isActive('down')) - Number(step.isActive('up'));
		const dx = x || touch.value('stickX') || input.gamepads[0]?.axis(0) || 0;
		const dy = y || touch.value('stickY') || input.gamepads[0]?.axis(1) || 0;
		const speed = (step.isActive('boost') ? 500 : 220) / Math.max(1, Math.hypot(dx, dy));
		const { width, height } = resources.pixiApp.screen;
		const pose = entity.components.localTransform;
		pose.x = Math.max(radius, Math.min(width - radius, pose.x + dx * speed * dt));
		pose.y = Math.max(radius, Math.min(height - radius, pose.y + dy * speed * dt));
	});

ecs.addSystem('controls').setProcess(() => {
	const x = touch.value('stickX');
	const y = touch.value('stickY');
	thumb.style.transform = `translate(${x * 35}px, ${y * 35}px)`;
	boost.classList.toggle('held', input.actions.isActive('boost'));
	const direction = keys.filter(key => input.actions.isActive(key)).join(' ') || 'idle';
	const text = `Keys ${direction} · Contacts ${controls.contacts.size} · Boost presses ${presses}`;
	if (output.textContent !== text) output.textContent = text;
});

await ecs.initialize();
const app = ecs.getResource('pixiApp');
const sprite = new Sprite(await createCupTexture(app.renderer, radius));
sprite.anchor.set(0.5);
ecs.spawn({ sprite, ...createLocalTransform(app.screen.width / 2, app.screen.height / 2) });

// Capture keeps a drag attached to the original element. The plugin releases
// numeric sources on pointerup and cancels them on capture loss or reset.
function moveStick(event: PointerEvent) {
	const bounds = stick.getBoundingClientRect();
	const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
	const y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
	const scale = Math.max(1, Math.hypot(x, y));
	touch.set(event.pointerId, 'stickX', x / scale);
	touch.set(event.pointerId, 'stickY', y / scale);
}

const listeners = new AbortController();
const { signal } = listeners;
window.addEventListener('pointerdown', event => {
	if (event.target === stick) moveStick(event);
	if (event.target === boost) touch.press(event.pointerId, 'boost');
}, { signal });
window.addEventListener('pointermove', event => {
	if (stick.hasPointerCapture(event.pointerId)) moveStick(event);
}, { signal });
window.addEventListener('pagehide', event => {
	if (event.persisted) return;
	listeners.abort();
	void ecs.dispose();
}, { signal });
