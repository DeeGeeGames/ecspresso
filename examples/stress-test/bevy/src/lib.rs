use bevy::prelude::*;
use bevy::render::{Render, RenderApp, RenderSystems};
use bevy::window::{Window, WindowPlugin, WindowResolution};
use bevy::winit::WinitSettings;
use std::cell::OnceCell;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use wasm_bindgen::prelude::*;

#[cfg(not(feature = "three-d"))]
mod circles;
#[cfg(feature = "three-d")]
mod spheres;

const STEP: f32 = 1.0 / 60.0;

// Each benchmark session owns its own single-threaded wasm instance and iframe.
thread_local! {
	static BEFORE_STEP: OnceCell<js_sys::Function> = const { OnceCell::new() };
	static FRAME_RENDERED: OnceCell<js_sys::Function> = const { OnceCell::new() };
}

static COLLISION_ENABLED: AtomicBool = AtomicBool::new(true);
static ENTITY_COUNT: AtomicU32 = AtomicU32::new(0);

fn create_app(
	canvas_selector: String,
	width: u32,
	height: u32,
	before_step: js_sys::Function,
	frame_rendered: js_sys::Function,
) -> App {
	console_error_panic_hook::set_once();
	BEFORE_STEP.with(|f| f.set(before_step).unwrap());
	FRAME_RENDERED.with(|f| f.set(frame_rendered).unwrap());

	let mut app = App::new();
	app.insert_resource(ClearColor(Color::srgb_u8(0x1a, 0x1a, 0x2e)))
		.add_plugins(DefaultPlugins.set(WindowPlugin {
			primary_window: Some(Window {
				canvas: Some(canvas_selector),
				resolution: WindowResolution::new(width, height)
					.with_scale_factor_override(1.0),
				fit_canvas_to_parent: true,
				prevent_default_event_handling: false,
				..default()
			}),
			..default()
		}))
		// The controls live in the parent page. Losing canvas focus must not
		// switch only Bevy into Winit's low-power update mode.
		.insert_resource(WinitSettings::continuous());
	app.sub_app_mut(RenderApp)
		.add_systems(Render, frame_rendered_callback.after(RenderSystems::Render));
	app
}

fn before_step() {
	BEFORE_STEP.with(|f| f.get().unwrap().call0(&JsValue::UNDEFINED).unwrap());
}

fn frame_rendered_callback() {
	FRAME_RENDERED.with(|f| f.get().unwrap().call0(&JsValue::UNDEFINED).unwrap());
}

#[wasm_bindgen]
pub fn set_collision_enabled(enabled: bool) {
	COLLISION_ENABLED.store(enabled, Ordering::Relaxed);
}

#[wasm_bindgen]
pub fn get_count() -> u32 {
	ENTITY_COUNT.load(Ordering::Relaxed)
}
