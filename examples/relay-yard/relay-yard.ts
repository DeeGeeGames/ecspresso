import ECSpresso from 'ecspresso';
import { createGroupComponents, createRenderer3DPlugin } from 'ecspresso/plugins/rendering/renderer3D';
import { transform3DSystems } from 'ecspresso/plugins/spatial/transform3D';
import { interval, receiver, schedule } from './schedule';
import { createStage } from './stage';
import { bays, order, position, type Cart } from './yard';

function element(id: string) {
	const value = document.getElementById(id);
	if (!value) throw new Error('Missing ' + id);
	return value;
}

async function run() {
	await using setup = new AsyncDisposableStack();
	const stage = createStage(element('stage'), setup);
	const { renderer, scene, camera } = stage;
	let paused = false;
	let hold = false;
	let single = false;
	let updates = 0;
	let draws = 0;
	const signal = receiver();
	const world = ECSpresso.create()
		.withFixedTimestep(interval)
		.withPlugin(schedule(() => hold ? 'hold' : 'advance', signal.emit))
		.withPlugin(createRenderer3DPlugin({
			renderer, scene, camera, startLoop: false,
			renderFrame(frame) {
				// The launch and return can arrive before the first draw of a step.
				stage.showBeam(signal.beam);
				frame.renderer.render(frame.scene, frame.camera);
				draws++;
			},
		}))
		.build();
	setup.defer(() => world.dispose());
	world.addSystem('place-carts').inPhase('postUpdate').before(transform3DSystems.propagate)
		.withResources(['yard'])
		.setProcessEach({ with: ['cartView', 'localTransform3D'], mutates: ['localTransform3D'] },
			({ entity, resources }) => {
				const { cartView, localTransform3D } = entity.components;
				const bay = resources.yard.slots[cartView];
				Object.assign(localTransform3D, position(bay), { ry: 2 * Math.PI * bay / bays });
			});
	await world.initialize();
	const yard = world.getResource('yard');
	function mount(id: Cart) {
		return world.spawn({ cartView: id, ...createGroupComponents(stage.cart(id)) }).id;
	}
	mount('A');
	let middle: number | undefined = mount('B');
	mount('C');

	const pause = element('pause');
	const lead = element('lead');
	const view = element('view');
	const listen = setup.adopt(new AbortController(), controller => controller.abort());
	function click(target: HTMLElement, action: () => void) {
		target.addEventListener('click', action, { signal: listen.signal });
	}
	function refresh() {
		pause.textContent = paused ? 'Resume' : 'Pause';
		lead.textContent = hold ? 'Release A' : 'Hold A';
		view.textContent = middle === undefined ? 'Restore B' : 'Remove B view';
	}
	click(pause, () => { paused = !paused; refresh(); });
	click(lead, () => { hold = !hold; refresh(); });
	click(element('step'), () => { paused = single = true; refresh(); });
	click(view, () => {
		if (middle === undefined) middle = mount('B');
		else {
			world.removeEntity(middle);
			middle = undefined;
		}
		refresh();
	});
	refresh();

	let last = performance.now();
	function frame(now: number) {
		const dt = single ? interval : paused ? 0 : Math.max(0, now - last) / 1000;
		single = false;
		last = now;
		world.update(dt);
		updates++;
		element('tick').textContent = String(yard.tick).padStart(3, '0');
		element('scan').textContent = signal.beam?.cart ?? (signal.beam ? 'Clear' : 'Ready');
		for (const id of order) {
			element(id).textContent = String(yard.slots[id]).padStart(2, '0');
		}
		element('frames').textContent = updates + ' updates / ' + draws + ' draws';
		handle = requestAnimationFrame(frame);
	}
	let handle = requestAnimationFrame(frame);
	setup.defer(() => cancelAnimationFrame(handle));
	window.addEventListener('pageshow', () => { last = performance.now(); }, { signal: listen.signal });
	return setup.move();
}

let active = await run();
let closing = false;
let restarting = false;
element('restart').onclick = async () => {
	if (restarting || closing) return;
	restarting = true;
	try {
		await active.disposeAsync();
		active = await run();
		if (closing) await active.disposeAsync();
	} finally {
		restarting = false;
	}
};
window.addEventListener('pagehide', event => {
	if (!event.persisted) {
		closing = true;
		void active.disposeAsync();
	}
});
