use super::*;
use bevy::asset::RenderAssetUsages;
use bevy::camera::{visibility::NoFrustumCulling, Exposure};
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::mesh::PrimitiveTopology;
use std::cell::RefCell;

mod physics;
use physics::{Body, Simulation};

#[derive(Default)]
struct Pending {
	spawns: Vec<(Body, usize)>,
	clear: bool,
	camera: Option<Vec3>,
}

thread_local! {
	static PENDING: RefCell<Pending> = RefCell::default();
}

#[derive(Resource)]
struct Palette(Vec<u32>);

#[derive(Resource)]
struct SphereAssets {
	mesh: Handle<Mesh>,
	colors: Vec<Handle<StandardMaterial>>,
}

#[derive(Component)]
struct Velocity(Vec3);

#[wasm_bindgen]
pub fn start_3d(
	canvas_selector: String,
	width: u32,
	height: u32,
	indexed: bool,
	box_half: f32,
	radius: f32,
	cell_size: f32,
	drag: f32,
	restitution: f32,
	colors: Vec<u32>,
	before_step: js_sys::Function,
	frame_rendered: js_sys::Function,
) {
	let mut app = create_app(canvas_selector, width, height, before_step, frame_rendered);
	app.insert_resource(Simulation { indexed, box_half, radius, cell_size, drag, restitution })
		.insert_resource(Palette(colors))
		.add_systems(Startup, setup)
		.add_systems(Update, (apply_inputs, integrate, collide).chain());
	app.run();
}

#[wasm_bindgen]
pub fn spawn_sphere(x: f32, y: f32, z: f32, vx: f32, vy: f32, vz: f32, color: usize) {
	let body = Body { position: Vec3::new(x, y, z), velocity: Vec3::new(vx, vy, vz) };
	PENDING.with_borrow_mut(|p| p.spawns.push((body, color)));
}

#[wasm_bindgen]
pub fn clear_balls() {
	PENDING.with_borrow_mut(|p| {
		p.spawns.clear();
		p.clear = true;
	});
}

#[wasm_bindgen]
pub fn set_camera(x: f32, y: f32, z: f32) {
	PENDING.with_borrow_mut(|p| p.camera = Some(Vec3::new(x, y, z)));
}

fn box_edges(half: f32) -> Mesh {
	let mut vertices = Vec::with_capacity(24);
	for a in [-half, half] {
		for b in [-half, half] {
			vertices.extend([
				[-half, a, b], [half, a, b],
				[a, -half, b], [a, half, b],
				[a, b, -half], [a, b, half],
			]);
		}
	}
	Mesh::new(PrimitiveTopology::LineList, RenderAssetUsages::RENDER_WORLD)
		.with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vertices)
}

fn setup(
	mut commands: Commands,
	mut meshes: ResMut<Assets<Mesh>>,
	mut materials: ResMut<Assets<StandardMaterial>>,
	sim: Res<Simulation>,
	palette: Res<Palette>,
) {
	let exposure = Exposure::default().exposure();
	commands.spawn((
		Camera3d::default(),
		Projection::Perspective(PerspectiveProjection {
			fov: 60.0_f32.to_radians(), near: 0.1, far: 700.0, ..default()
		}),
		Msaa::Off,
		Tonemapping::None,
		AmbientLight { brightness: 0.5 / (std::f32::consts::PI * exposure), ..default() },
	));
	commands.spawn((
		DirectionalLight { illuminance: 0.8 / exposure, shadows_enabled: false, ..default() },
		Transform::from_xyz(30.0, 50.0, 20.0).looking_at(Vec3::ZERO, Vec3::Y),
	));
	commands.spawn((
		Mesh3d(meshes.add(box_edges(sim.box_half))),
		MeshMaterial3d(materials.add(StandardMaterial {
			base_color: Color::srgb_u8(0x6c, 0x70, 0x86), unlit: true, ..default()
		})),
	));
	let colors = palette.0.iter().map(|&rgb| {
		materials.add(StandardMaterial {
			base_color: Color::srgb_u8((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8),
			perceptual_roughness: 1.0,
			reflectance: 0.0,
			..default()
		})
	}).collect();
	commands.insert_resource(SphereAssets {
		mesh: meshes.add(Sphere::new(sim.radius).mesh().uv(12, 8)),
		colors,
	});
}

fn apply_inputs(
	mut commands: Commands,
	assets: Res<SphereAssets>,
	balls: Query<Entity, With<Velocity>>,
	mut camera: Single<&mut Transform, With<Camera3d>>,
) {
	before_step();
	PENDING.with_borrow_mut(|p| {
		if let Some(position) = p.camera.take() {
			**camera = Transform::from_translation(position).looking_at(Vec3::ZERO, Vec3::Y);
		}
		if p.clear {
			for entity in &balls {
				commands.entity(entity).despawn();
			}
			p.clear = false;
			ENTITY_COUNT.store(0, Ordering::Relaxed);
		}
		if p.spawns.is_empty() { return; }
		ENTITY_COUNT.fetch_add(p.spawns.len() as u32, Ordering::Relaxed);
		for (body, color) in p.spawns.drain(..) {
			commands.spawn((
				Mesh3d(assets.mesh.clone()),
				MeshMaterial3d(assets.colors[color].clone()),
				Transform::from_translation(body.position),
				NoFrustumCulling,
				Velocity(body.velocity),
			));
		}
	});
}

fn integrate(mut balls: Query<(&mut Transform, &mut Velocity)>, sim: Res<Simulation>) {
	let limit = sim.box_half - sim.radius;
	let damping = (1.0 - sim.drag * STEP).max(0.0);
	for (mut transform, mut velocity) in &mut balls {
		velocity.0 *= damping;
		transform.translation += velocity.0 * STEP;
		for axis in 0..3 {
			let coord = &mut transform.translation[axis];
			if *coord < -limit {
				*coord = -limit;
				velocity.0[axis] = velocity.0[axis].abs();
			} else if *coord > limit {
				*coord = limit;
				velocity.0[axis] = -velocity.0[axis].abs();
			}
		}
	}
}

fn collide(
	mut balls: Query<(&mut Transform, &mut Velocity)>,
	sim: Res<Simulation>,
	mut bodies: Local<Vec<Body>>,
	mut grid: Local<physics::Grid>,
) {
	if !COLLISION_ENABLED.load(Ordering::Relaxed) { return; }
	bodies.clear();
	bodies.extend(balls.iter().map(|(t, v)| Body { position: t.translation, velocity: v.0 }));
	if sim.indexed {
		grid.collide(&mut bodies, &sim);
	} else {
		physics::brute_force(&mut bodies, &sim);
	}
	for ((mut transform, mut velocity), body) in balls.iter_mut().zip(bodies.iter()) {
		transform.translation = body.position;
		velocity.0 = body.velocity;
	}
}
