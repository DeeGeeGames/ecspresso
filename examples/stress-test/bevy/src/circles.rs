use super::*;
use bevy::asset::RenderAssetUsages;
use bevy::camera::{visibility::NoFrustumCulling, ScalingMode};
use bevy::image::{Image, ImageSampler};
use bevy::render::render_resource::{Extent3d, TextureDimension, TextureFormat};
use std::cell::RefCell;
use std::collections::HashMap;

const SCREEN_W: f32 = 1920.0;
const SCREEN_H: f32 = 1080.0;
const WORLD_W: f32 = SCREEN_W * 4.0;
const WORLD_H: f32 = SCREEN_H * 4.0;
const BALL_RADIUS: f32 = 3.0;
const CELL_SIZE: f32 = 64.0;
const DRAG: f32 = 0.01;

thread_local! {
	static PENDING: RefCell<Pending> = RefCell::default();
}

#[derive(Default)]
struct Pending {
	spawns: Vec<(Vec2, Vec2, Color)>,
	clear: bool,
	camera: Option<(Vec2, f32)>,
}

#[derive(Component)]
struct Ball {
	velocity: Vec2,
}

#[derive(Resource)]
struct CircleTexture(Handle<Image>);

fn make_circle_image(data: Vec<u8>) -> Image {
	let size = (BALL_RADIUS * 2.0) as u32;
	let mut img = Image::new(
		Extent3d { width: size, height: size, depth_or_array_layers: 1 },
		TextureDimension::D2,
		data,
		TextureFormat::Rgba8UnormSrgb,
		RenderAssetUsages::default(),
	);
	img.sampler = ImageSampler::linear();
	img
}

#[wasm_bindgen]
pub fn start(
	canvas_selector: String,
	texture: Vec<u8>,
	before_step: js_sys::Function,
	frame_rendered: js_sys::Function,
) {
	let mut app = create_app(canvas_selector, SCREEN_W as u32, SCREEN_H as u32, before_step, frame_rendered);
	app
		.add_systems(Startup, setup)
		.add_systems(Update, (
			apply_inputs,
			integrate_motion,
			bounce_walls,
			collide_balls,
		).chain());
	let handle = app.world_mut().resource_mut::<Assets<Image>>().add(make_circle_image(texture));
	app.insert_resource(CircleTexture(handle));
	app.run();
}

#[wasm_bindgen]
pub fn spawn_at(x: f32, y: f32, vx: f32, vy: f32, rgb: u32) {
	let color = Color::srgb_u8((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8);
	PENDING.with_borrow_mut(|p| p.spawns.push((Vec2::new(x, -y), Vec2::new(vx, -vy), color)));
}

#[wasm_bindgen]
pub fn clear_balls() {
	PENDING.with_borrow_mut(|p| {
		p.spawns.clear();
		p.clear = true;
	});
}

#[wasm_bindgen]
pub fn set_camera(x: f32, y: f32, zoom: f32) {
	PENDING.with_borrow_mut(|p| p.camera = Some((Vec2::new(x, -y), zoom)));
}

fn setup(mut commands: Commands) {
	commands.spawn((
		Camera2d,
		Msaa::Off,
		Projection::Orthographic(OrthographicProjection {
			scaling_mode: ScalingMode::Fixed { width: SCREEN_W, height: SCREEN_H },
			..OrthographicProjection::default_2d()
		}),
		Transform::from_xyz(SCREEN_W, -SCREEN_H, 0.0),
	));
}

fn apply_inputs(
	mut commands: Commands,
	circle: Res<CircleTexture>,
	balls: Query<Entity, With<Ball>>,
	mut cameras: Query<(&mut Transform, &mut Projection), With<Camera2d>>,
) {
	before_step();
	PENDING.with_borrow_mut(|p| {
		if let Some((center, zoom)) = p.camera.take() {
			let (mut transform, mut projection) = cameras.single_mut().unwrap();
			transform.translation = center.extend(0.0);
			if let Projection::Orthographic(o) = projection.as_mut() {
				o.scale = 1.0 / zoom;
			}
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
		for (pos, velocity, color) in p.spawns.drain(..) {
			commands.spawn((
				Sprite {
					image: circle.0.clone(),
					color,
					..default()
				},
				Transform::from_translation(pos.extend(0.0)),
				// Match Pixi and Phaser: submit every sprite, including those outside the viewport.
				NoFrustumCulling,
				Ball { velocity },
			));
		}
	});
}

fn integrate_motion(mut q: Query<(&mut Transform, &mut Ball)>) {
	let dt = STEP;
	let damping = (1.0 - DRAG * dt).max(0.0);
	for (mut t, mut b) in &mut q {
		b.velocity *= damping;
		t.translation.x += b.velocity.x * dt;
		t.translation.y += b.velocity.y * dt;
	}
}

fn bounce_walls(mut q: Query<(&mut Transform, &mut Ball)>) {
	for (mut t, mut b) in &mut q {
		if t.translation.x < BALL_RADIUS {
			t.translation.x = BALL_RADIUS;
			b.velocity.x = b.velocity.x.abs();
		} else if t.translation.x > WORLD_W - BALL_RADIUS {
			t.translation.x = WORLD_W - BALL_RADIUS;
			b.velocity.x = -b.velocity.x.abs();
		}
		if t.translation.y < -WORLD_H + BALL_RADIUS {
			t.translation.y = -WORLD_H + BALL_RADIUS;
			b.velocity.y = b.velocity.y.abs();
		} else if t.translation.y > -BALL_RADIUS {
			t.translation.y = -BALL_RADIUS;
			b.velocity.y = -b.velocity.y.abs();
		}
	}
}

// Reuse the grid and snapshot across steps. Visiting occupied cells in insertion
// order also keeps contact ordering independent of HashMap's randomized keys.
#[derive(Default)]
struct CollisionScratch {
	data: Vec<(Vec2, Vec2)>,
	grid: HashMap<(i32, i32), Vec<usize>>,
	occupied: Vec<(i32, i32)>,
}

fn collide_balls(mut q: Query<(&mut Transform, &mut Ball)>, mut scratch: Local<CollisionScratch>) {
	if !COLLISION_ENABLED.load(Ordering::Relaxed) { return; }
	let CollisionScratch { data, grid, occupied } = &mut *scratch;
	data.clear();
	data.extend(q.iter().map(|(t, b)| (t.translation.truncate(), b.velocity)));
	if data.len() < 2 { return; }

	for key in occupied.drain(..) {
		grid.get_mut(&key).unwrap().clear();
	}
	for (i, (pos, _)) in data.iter().enumerate() {
		let cx = (pos.x / CELL_SIZE).floor() as i32;
		let cy = (pos.y / CELL_SIZE).floor() as i32;
		let bucket = grid.entry((cx, cy)).or_default();
		if bucket.is_empty() { occupied.push((cx, cy)); }
		bucket.push(i);
	}

	let diameter = BALL_RADIUS * 2.0;
	let r2 = diameter * diameter;
	let neighbor_offsets: [(i32, i32); 5] = [(0, 0), (1, 0), (0, 1), (1, 1), (-1, 1)];

	for &(cx, cy) in occupied.iter() {
		let bucket = &grid[&(cx, cy)];
		for (dx, dy) in neighbor_offsets {
			let Some(other) = grid.get(&(cx + dx, cy + dy)) else { continue; };
			for &i in bucket {
				for &j in other {
					if (dx, dy) == (0, 0) && j <= i { continue; }
					let (pi, vi) = data[i];
					let (pj, vj) = data[j];
					let d = pj - pi;
					let d2 = d.length_squared();
					if d2 >= r2 { continue; }
					let dist = d2.sqrt();
					let nrm = if dist == 0.0 { Vec2::X } else { d / dist };
					let overlap = (diameter - dist) * 0.5;
					data[i].0 = pi - nrm * overlap;
					data[j].0 = pj + nrm * overlap;
					let along = (vj - vi).dot(nrm);
					if along < 0.0 {
						// Equal masses, unit restitution: -(1 + e) * along / 2.
						let imp = -along;
						data[i].1 = vi - nrm * imp;
						data[j].1 = vj + nrm * imp;
					}
				}
			}
		}
	}

	for (i, (mut t, mut b)) in q.iter_mut().enumerate() {
		t.translation.x = data[i].0.x;
		t.translation.y = data[i].0.y;
		b.velocity = data[i].1;
	}
}
