import ECSpresso, { defineSystemRef } from 'ecspresso';

export interface Input {
	readonly accept: string | null;
	readonly advance: 1 | 2;
	readonly stopped: boolean;
}

interface Parcel {
	readonly id: string;
	readonly lane: number;
	readonly position: number;
}

export interface Belt {
	readonly parcels: readonly Parcel[];
	readonly deliveries: readonly string[];
}

export const stepSeconds = 1 / 8;
export const grouped = [1 / 16, 1 / 16, 3 / 8] as const;
export const script: readonly Input[] = [
	{ accept: 'A', advance: 1, stopped: false },
	{ accept: null, advance: 1, stopped: false },
	{ accept: 'B', advance: 1, stopped: false },
	{ accept: null, advance: 2, stopped: false },
];

export function emptyBelt(): Belt {
	return { parcels: [], deliveries: [] };
}

// One domain operation. The direct runner and the system share this definition.
export function step(belt: Belt, input: Input, random: () => number): Belt {
	if (input.stopped) return belt;
	const accepted = input.accept === null ? belt.parcels : [
		...belt.parcels, { id: input.accept, lane: Math.floor(random() * 2), position: 0 },
	];
	const moved = accepted.map(parcel => ({ ...parcel, position: parcel.position + input.advance }));
	return {
		parcels: moved.filter(parcel => parcel.position < 3),
		deliveries: [...belt.deliveries, ...moved.filter(parcel => parcel.position >= 3).map(parcel => parcel.id)],
	};
}

// Fixed property order, with only domain values. No display IDs or world handles.
export function project(belt: Belt) {
	return {
		parcels: belt.parcels.map(({ id, lane, position }) => ({ id, lane, position })),
		deliveries: [...belt.deliveries],
	};
}

const advanceBelt = defineSystemRef('conveyor.advance');

export function createConveyor(
	inputAt: (index: number) => Input,
	random: () => number,
	observe?: (index: number, belt: Belt) => void,
) {
	const world = ECSpresso.create()
		.withFixedTimestep(stepSeconds)
		.withResource('simulation', { belt: emptyBelt() })
		.withComponentTypes<{ display: { delivered: number } }>()
		.build();

	const fixed = world.systemScope({ phase: 'fixedUpdate' });
	fixed.addSystem('advance').withRef(advanceBelt).inGroup('gameplay')
		.withResources(['simulation'])
		.setProcess(({ ecs, resources }) => {
			const index = ecs.completedFixedSteps;
			const { simulation } = resources;
			simulation.belt = step(simulation.belt, inputAt(index), random);
			observe?.(index, simulation.belt);
		});

	// An optional display can come and go without gating the simulation.
	fixed.addSystem('display').after(advanceBelt)
		.withResources(['simulation'])
		.addQuery('panels', { with: ['display'], mutates: ['display'] })
		.setProcess(({ resources, queries }) => {
			for (const panel of queries.panels) {
				panel.components.display.delivered = resources.simulation.belt.deliveries.length;
			}
		});
	return world;
}
