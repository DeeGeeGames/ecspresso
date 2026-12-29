import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const paths = process.argv.slice(2);
assert(paths.length, 'Pass one or more Chrome executable paths');
const source = await Bun.file('dist/index.js').text();

for (const executablePath of paths) {
	const browser = await chromium.launch({ executablePath });
	try {
		const page = await browser.newPage();
		console.log(`Checking plugin callbacks in Chrome ${browser.version()}`);
		const calls = await page.evaluate(async js => {
			const { getOrInsert, getOrInsertComputed } = Map.prototype;
			// Load the emitted module directly, without a bundler or source aliases.
			const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
			const { default: ECSpresso, definePlugin } = await import(url);
			const calls = [];
			const plugin = definePlugin('callbacks').install(world => {
				world.onComponentAdded('health', ({ value }) => calls.push(['added', value]));
				world.onComponentRemoved('health', ({ value }) => calls.push(['removed', value]));
				world.eventBus.subscribe('tick', value => calls.push(['tick', value]));
			});
			const world = ECSpresso.create().withPlugin(plugin).build();
			const offAdd = world.onComponentAdded('health', ({ value }) => calls.push(['second add', value]));
			const offRemove = world.onComponentRemoved('health', ({ value }) => calls.push(['second remove', value]));
			const { id } = world.spawn({ health: 0 });
			world.removeComponent(id, 'health');
			offAdd();
			offRemove();
			world.addComponent(id, 'health', 2);
			world.removeComponent(id, 'health');
			world.eventBus.publish('tick', 3);
			await world.dispose();
			if (Map.prototype.getOrInsert !== getOrInsert || Map.prototype.getOrInsertComputed !== getOrInsertComputed) {
				throw new Error('ECSpresso changed Map.prototype');
			}
			return calls;
		}, source);
		assert.deepEqual(calls, [
			['added', 0], ['second add', 0], ['removed', 0], ['second remove', 0],
			['added', 2], ['removed', 2], ['tick', 3],
		]);
	} finally {
		await browser.close();
	}
}
