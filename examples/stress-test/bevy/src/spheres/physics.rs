use bevy::prelude::{IVec3, Resource, Vec3};
use std::collections::HashMap;

#[derive(Resource)]
pub struct Simulation {
	pub indexed: bool,
	pub box_half: f32,
	pub radius: f32,
	pub cell_size: f32,
	pub drag: f32,
	pub restitution: f32,
}

pub struct Body {
	pub position: Vec3,
	pub velocity: Vec3,
}

// Both paths resolve the same equal-mass, frictionless sphere contacts in place.
fn resolve(a: &mut Body, b: &mut Body, sim: &Simulation) {
	let delta = b.position - a.position;
	let distance_squared = delta.length_squared();
	let diameter = 2.0 * sim.radius;
	if distance_squared >= diameter * diameter { return; }

	let distance = distance_squared.sqrt();
	let normal = if distance == 0.0 { Vec3::X } else { delta / distance };
	let correction = normal * ((diameter - distance) * 0.5);
	a.position -= correction;
	b.position += correction;
	let speed = (b.velocity - a.velocity).dot(normal);
	if speed < 0.0 {
		let impulse = normal * (-(1.0 + sim.restitution) * speed * 0.5);
		a.velocity -= impulse;
		b.velocity += impulse;
	}
}

pub fn brute_force(bodies: &mut [Body], sim: &Simulation) {
	for i in 0..bodies.len() {
		let (left, right) = bodies.split_at_mut(i + 1);
		for b in right {
			resolve(&mut left[i], b, sim);
		}
	}
}

#[derive(Default)]
pub struct Grid {
	buckets: HashMap<IVec3, Vec<usize>>,
	occupied: Vec<IVec3>,
	seen: Vec<usize>,
}

// Insert and query every cell touched by the sphere's bounding box, including
// across zero and negative cell boundaries, as in ECSpresso's spatial index.
fn cells(position: Vec3, sim: &Simulation) -> impl Iterator<Item = IVec3> {
	let min = ((position - sim.radius) / sim.cell_size).floor().as_ivec3();
	let max = ((position + sim.radius) / sim.cell_size).floor().as_ivec3();
	(min.x..=max.x).flat_map(move |x| {
		(min.y..=max.y).flat_map(move |y| {
			(min.z..=max.z).map(move |z| IVec3::new(x, y, z))
		})
	})
}

impl Grid {
	pub fn collide(&mut self, bodies: &mut [Body], sim: &Simulation) {
		for key in self.occupied.drain(..) {
			self.buckets.get_mut(&key).unwrap().clear();
		}
		for (i, body) in bodies.iter().enumerate() {
			for cell in cells(body.position, sim) {
				let bucket = self.buckets.entry(cell).or_default();
				if bucket.is_empty() { self.occupied.push(cell); }
				bucket.push(i);
			}
		}
		self.seen.clear();
		self.seen.resize(bodies.len(), usize::MAX);
		for i in 0..bodies.len() {
			let (left, right) = bodies.split_at_mut(i + 1);
			let a = &mut left[i];
			for cell in cells(a.position, sim) {
				let Some(bucket) = self.buckets.get(&cell) else { continue; };
				for &j in bucket {
					// Only consider later bodies, once per pair even across several cells.
					if j <= i || self.seen[j] == i { continue; }
					self.seen[j] = i;
					resolve(a, &mut right[j - i - 1], sim);
				}
			}
		}
	}
}
