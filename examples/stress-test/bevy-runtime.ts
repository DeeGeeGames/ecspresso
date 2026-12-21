interface CommonRuntime {
	set_collision_enabled: (enabled: boolean) => void;
	get_count: () => number;
	clear_balls: () => void;
	set_camera: (x: number, y: number, zOrZoom: number) => void;
}

interface CircleRuntime extends CommonRuntime {
	start: (canvasSelector: string, texture: Uint8Array, beforeStep: () => void, frameRendered: () => void) => void;
	spawn_at: (x: number, y: number, vx: number, vy: number, color: number) => void;
}

interface SphereRuntime extends CommonRuntime {
	start_3d: (
		canvasSelector: string, width: number, height: number, indexed: boolean,
		boxHalf: number, radius: number, cellSize: number, drag: number, restitution: number,
		colors: Uint32Array, beforeStep: () => void, frameRendered: () => void,
	) => void;
	spawn_sphere: (x: number, y: number, z: number, vx: number, vy: number, vz: number, colorIndex: number) => void;
}

function hasControls(value: unknown): value is CommonRuntime {
	return typeof value === 'object' && value !== null
		&& 'set_collision_enabled' in value && typeof value.set_collision_enabled === 'function'
		&& 'get_count' in value && typeof value.get_count === 'function'
		&& 'clear_balls' in value && typeof value.clear_balls === 'function'
		&& 'set_camera' in value && typeof value.set_camera === 'function';
}

export interface BevyBuild<Runtime> {
	name: string;
	isRuntime: (value: unknown) => value is Runtime;
}

export const circles: BevyBuild<CircleRuntime> = {
	name: 'bevy_stress_test',
	isRuntime(value): value is CircleRuntime {
		return hasControls(value)
			&& 'start' in value && typeof value.start === 'function'
			&& 'spawn_at' in value && typeof value.spawn_at === 'function';
	},
};

export const spheres: BevyBuild<SphereRuntime> = {
	name: 'bevy_stress_test_3d',
	isRuntime(value): value is SphereRuntime {
		return hasControls(value)
			&& 'start_3d' in value && typeof value.start_3d === 'function'
			&& 'spawn_sphere' in value && typeof value.spawn_sphere === 'function';
	},
};
