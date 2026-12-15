import { expect, test } from 'bun:test';
import ECSpresso, { definePlugin, defineSystemRef } from 'ecspresso';

test('observe the plugin write even when the observer has higher priority', async () => {
	const moved = defineSystemRef('movement.integrate');
	const movement = definePlugin('movement')
		.withComponentTypes<{ position: { x: number }; speed: number }>()
		.install(world => {
			world.addSystem('integrate').withRef(moved)
				.setProcessEach(
					{ with: ['position', 'speed'], mutates: ['position'] },
					({ entity, dt }) => {
						entity.components.position.x += entity.components.speed * dt;
					},
				);
		});
	const world = ECSpresso.create().withPlugin(movement).build();
	const observed: number[] = [];
	world.addSystem('observe').after(moved).setPriority(100)
		.setProcessEach({ with: ['position'], changed: ['position'] }, ({ entity }) => {
			observed.push(entity.components.position.x);
		});
	try {
		await world.initialize();
		world.spawn({ position: { x: 0 }, speed: 20 });
		world.update(0.05);
		world.update(0.05); // A second observation needs a mark beyond the spawn.
		expect(observed).toEqual([1, 2]);
	} finally {
		await world.dispose();
	}
});
