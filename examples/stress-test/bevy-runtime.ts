export interface BevyRuntime {
	start: (canvasSelector: string, texture: Uint8Array, beforeStep: () => void, frameRendered: () => void) => void;
	set_collision_enabled: (enabled: boolean) => void;
	get_count: () => number;
	spawn_at: (x: number, y: number, vx: number, vy: number, color: number) => void;
	clear_balls: () => void;
	set_camera: (x: number, y: number, zoom: number) => void;
}

export function isBevyRuntime(value: unknown): value is BevyRuntime {
	return typeof value === 'object' && value !== null
		&& 'start' in value && typeof value.start === 'function'
		&& 'set_collision_enabled' in value && typeof value.set_collision_enabled === 'function'
		&& 'get_count' in value && typeof value.get_count === 'function'
		&& 'spawn_at' in value && typeof value.spawn_at === 'function'
		&& 'clear_balls' in value && typeof value.clear_balls === 'function'
		&& 'set_camera' in value && typeof value.set_camera === 'function';
}
