/**
 * Input Plugin for ECSpresso
 *
 * Resource-only plugin — input is polled via the `inputState` resource. Provides
 * frame-accurate keyboard, pointer (mouse + touch via PointerEvent), up to 4
 * gamepads, and unified + per-player action maps.
 *
 * Mutation model: DOM events accumulate into `raw` between frames and are
 * flattened once per frame into a stable `frame` object whose Sets are cleared
 * and refilled in place (no per-frame allocations). Gamepads are polled once
 * per frame via `navigator.getGamepads()` (or an injected poll function).
 * Unified and per-player action states ping-pong two Sets (`active` / `prev`)
 * so edge detection costs nothing beyond one `.add()` per active action.
 */

import { systemGroupFor, type GroupOption, type GroupOptions } from '../../utils/plugin-group';
import { defineSystemRef, type SystemOrderingOptions, definePlugin, type BasePluginOptions, type Vector2D } from 'ecspresso';

import { createVirtualInput, type VirtualInput } from './virtual-input';
export type { InputSource, VirtualInput } from './virtual-input';
import { createStepBuffer, type FixedInput, type SampledFixedInput } from './fixed-input';
export type { FixedInput, InputTransition, SampledFixedInput } from './fixed-input';
export { rebindAction, restoreActionBindings, type BindingEdit, type BindingEditResult, type BindingRestore } from './action-bindings';

// ==================== Public Types ====================

// Key codes per the UI Events spec (KeyboardEvent.key values)
// https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_key_values

type LowercaseLetter =
	| 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
	| 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';

type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

type Punctuation =
	| '`' | '~' | '!' | '@' | '#' | '$' | '%' | '^' | '&' | '*' | '(' | ')'
	| '-' | '_' | '=' | '+' | '[' | '{' | ']' | '}' | '\\' | '|'
	| ';' | ':' | "'" | '"' | ',' | '<' | '.' | '>' | '/' | '?';

type ModifierKey =
	| 'Alt' | 'AltGraph' | 'CapsLock' | 'Control' | 'Fn' | 'FnLock'
	| 'Hyper' | 'Meta' | 'NumLock' | 'ScrollLock' | 'Shift'
	| 'Super' | 'Symbol' | 'SymbolLock';

type WhitespaceKey = 'Enter' | 'Tab' | ' ';

type NavigationKey =
	| `Arrow${'Down' | 'Left' | 'Right' | 'Up'}`
	| 'End' | 'Home' | 'PageDown' | 'PageUp';

type EditingKey =
	| 'Backspace' | 'Clear' | 'Copy' | 'CrSel' | 'Cut' | 'Delete'
	| 'EraseEof' | 'ExSel' | 'Insert' | 'Paste' | 'Redo' | 'Undo';

type UIKey =
	| 'Accept' | 'Again' | 'Attn' | 'Cancel' | 'ContextMenu' | 'Escape'
	| 'Execute' | 'Find' | 'Finish' | 'Help' | 'Pause' | 'Play'
	| 'Props' | 'Select' | 'ZoomIn' | 'ZoomOut';

type DeviceKey =
	| 'BrightnessDown' | 'BrightnessUp' | 'Eject' | 'Hibernate'
	| 'LogOff' | 'Power' | 'PowerOff' | 'PrintScreen' | 'Standby' | 'WakeUp';

type IMEKey =
	| 'AllCandidates' | 'Alphanumeric' | 'CodeInput' | 'Compose' | 'Convert'
	| 'FinalMode' | 'GroupFirst' | 'GroupLast' | 'GroupNext' | 'GroupPrevious'
	| 'ModeChange' | 'NextCandidate' | 'NonConvert' | 'PreviousCandidate'
	| 'Process' | 'SingleCandidate'
	| 'HangulMode' | 'HanjaMode' | 'JunjaMode'
	| 'Eisu' | 'Hankaku' | 'Hiragana' | 'HiraganaKatakana' | 'KanaMode'
	| 'KanjiMode' | 'Katakana' | 'Romaji' | 'Zenkaku' | 'ZenkakuHankaku';

type FunctionKey =
	| `F${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24}`
	| 'Soft1' | 'Soft2' | 'Soft3' | 'Soft4';

type PhoneKey =
	| 'AppSwitch' | 'Call' | 'Camera' | 'CameraFocus' | 'EndCall'
	| 'GoBack' | 'GoHome' | 'HeadsetHook' | 'LastNumberRedial'
	| 'Notification' | 'MannerMode' | 'VoiceDial';

type MultimediaKey =
	| 'ChannelDown' | 'ChannelUp'
	| `Media${
		'FastForward' | 'Pause' | 'Play' | 'PlayPause'
		| 'Record' | 'Rewind' | 'Stop' | 'TrackNext' | 'TrackPrevious'
	}`;

type AudioKey =
	| `Audio${
		'BalanceLeft' | 'BalanceRight' | 'BassDown' | 'BassBoostDown'
		| 'BassBoostToggle' | 'BassBoostUp' | 'BassUp' | 'FaderFront' | 'FaderRear'
		| 'SurroundModeNext' | 'TrebleDown' | 'TrebleUp'
		| 'VolumeDown' | 'VolumeMute' | 'VolumeUp'
	}`
	| `Microphone${'Toggle' | 'VolumeDown' | 'VolumeMute' | 'VolumeUp'}`;

type TVKey =
	| 'TV'
	| `TV${
		'3DMode' | 'AntennaCable' | 'AudioDescription' | 'AudioDescriptionMixDown'
		| 'AudioDescriptionMixUp' | 'ContentsMenu' | 'DataService' | 'Input'
		| 'InputComponent1' | 'InputComponent2' | 'InputComposite1' | 'InputComposite2'
		| 'InputHDMI1' | 'InputHDMI2' | 'InputHDMI3' | 'InputHDMI4' | 'InputVGA1'
		| 'MediaContext' | 'Network' | 'NumberEntry' | 'Power' | 'RadioService'
		| 'Satellite' | 'SatelliteBS' | 'SatelliteCS' | 'SatelliteToggle'
		| 'TerrestrialAnalog' | 'TerrestrialDigital' | 'Timer'
	}`;

type MediaControllerKey =
	| 'AVRInput' | 'AVRPower'
	| `Color${'F0Red' | 'F1Green' | 'F2Yellow' | 'F3Blue' | 'F4Grey' | 'F5Brown'}`
	| 'ClosedCaptionToggle' | 'Dimmer' | 'DisplaySwap' | 'DVR' | 'Exit'
	| `Favorite${'Clear' | 'Recall' | 'Store'}${0 | 1 | 2 | 3}`
	| 'Guide' | 'GuideNextDay' | 'GuidePreviousDay' | 'Info' | 'InstantReplay'
	| 'Link' | 'ListProgram' | 'LiveContent' | 'Lock'
	| `Media${
		'Apps' | 'AudioTrack' | 'Last' | 'SkipBackward'
		| 'SkipForward' | 'StepBackward' | 'StepForward' | 'TopMenu'
	}`
	| `Navigate${'In' | 'Next' | 'Out' | 'Previous'}`
	| 'NextFavoriteChannel' | 'NextUserProfile' | 'OnDemand' | 'Pairing'
	| `PinP${'Down' | 'Move' | 'Toggle' | 'Up'}`
	| `PlaySpeed${'Down' | 'Reset' | 'Up'}`
	| 'RandomToggle' | 'RcLowBattery' | 'RecordSpeedNext' | 'RfBypass'
	| 'ScanChannelsToggle' | 'ScreenModeNext' | 'Settings' | 'SplitScreenToggle'
	| 'STBInput' | 'STBPower' | 'Subtitle' | 'Teletext'
	| 'VideoModeNext' | 'Wink' | 'ZoomToggle';

type SpeechKey = 'SpeechCorrectionList' | 'SpeechInputToggle';

type DocumentKey =
	| 'Close' | 'New' | 'Open' | 'Print' | 'Save' | 'SpellCheck'
	| 'MailForward' | 'MailReply' | 'MailSend';

type LaunchKey = `Launch${
	| 'Calculator' | 'Calendar' | 'Contacts' | 'Mail' | 'MediaPlayer'
	| 'MusicPlayer' | 'MyComputer' | 'Phone' | 'ScreenSaver' | 'Spreadsheet'
	| 'WebBrowser' | 'WebCam' | 'WordProcessor'
	| `Application${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16}`
}`;

type BrowserKey = `Browser${'Back' | 'Favorites' | 'Forward' | 'Home' | 'Refresh' | 'Search' | 'Stop'}`;

type NumpadKey = 'Decimal' | 'Key11' | 'Key12' | 'Multiply' | 'Add' | 'Divide' | 'Subtract' | 'Separator';

export type KeyCode =
	| LowercaseLetter | Uppercase<LowercaseLetter> | Digit | Punctuation
	| ModifierKey | WhitespaceKey | NavigationKey | EditingKey | UIKey | DeviceKey
	| IMEKey | FunctionKey | PhoneKey | MultimediaKey | AudioKey | TVKey
	| MediaControllerKey | SpeechKey | DocumentKey | LaunchKey | BrowserKey | NumpadKey
	| 'Unidentified' | 'Dead';

/**
 * Physical keyboard locations (KeyboardEvent.code), independent of layout.
 * A missing or Unidentified code contributes only to logical key bindings.
 */
export type PhysicalKey =
	| `Key${Uppercase<LowercaseLetter>}` | `Digit${Digit}`
	| 'Backquote' | 'Backslash' | 'BracketLeft' | 'BracketRight' | 'Comma'
	| 'Equal' | 'IntlBackslash' | 'IntlRo' | 'IntlYen' | 'Minus' | 'Period' | 'Quote'
	| 'Semicolon' | 'Slash' | `${'Alt' | 'Control' | 'Meta' | 'Shift'}${'Left' | 'Right'}`
	| 'Backspace' | 'CapsLock' | 'ContextMenu' | 'Enter' | 'Space' | 'Tab'
	| 'Convert' | 'KanaMode' | `Lang${1 | 2 | 3 | 4 | 5}` | 'NonConvert'
	| 'Delete' | 'Insert' | NavigationKey | 'NumLock'
	| `Numpad${Digit | 'Add' | 'Backspace' | 'Clear' | 'ClearEntry' | 'Comma' | 'Decimal'
		| 'Divide' | 'Enter' | 'Equal' | 'Hash' | 'MemoryAdd' | 'MemoryClear' | 'MemoryRecall'
		| 'MemoryStore' | 'MemorySubtract' | 'Multiply' | 'ParenLeft' | 'ParenRight' | 'Star' | 'Subtract'}`
	| 'Escape' | Extract<FunctionKey, `F${number}`> | 'Fn' | 'FnLock' | 'PrintScreen' | 'ScrollLock' | 'Pause'
	| BrowserKey | 'Eject' | 'LaunchApp1' | 'LaunchApp2' | 'LaunchMail' | 'MediaPlayPause'
	| 'MediaSelect' | 'MediaStop' | 'MediaTrackNext' | 'MediaTrackPrevious' | 'Power' | 'Sleep'
	| 'AudioVolumeDown' | 'AudioVolumeMute' | 'AudioVolumeUp' | 'WakeUp';

export interface KeyboardState {
	isDown(key: KeyCode): boolean;
	justPressed(key: KeyCode): boolean;
	justReleased(key: KeyCode): boolean;
}

export interface PointerState {
	readonly position: Readonly<Vector2D>;
	readonly delta: Readonly<Vector2D>;
	isDown(button: number): boolean;
	justPressed(button: number): boolean;
	justReleased(button: number): boolean;
}

export interface GamepadState {
	readonly connected: boolean;
	readonly id: string | null;
	isDown(button: number): boolean;
	justPressed(button: number): boolean;
	justReleased(button: number): boolean;
	/** Analog button value in [0, 1]. Useful for triggers. Returns 0 when disconnected or out of range. */
	buttonValue(button: number): number;
	/** Deadzone-applied axis value in [-1, 1]. Sticks use radial deadzone on axis pairs (0,1) and (2,3). */
	axis(index: number): number;
	/** Raw axis value in [-1, 1] with no deadzone applied. */
	rawAxis(index: number): number;
}

export interface ActionState<A extends string = string> {
	isActive(action: A): boolean;
	justActivated(action: A): boolean;
	justDeactivated(action: A): boolean;
}

export interface PlayerInput<A extends string = string> {
	readonly actions: ActionState<A>;
	setActionMap(map: ActionMap<A>): void;
	getActionMap(): Readonly<ActionMap<A>>;
}

export interface PointerContact {
	readonly pointerId: number;
	readonly pointerType: string;
	readonly position: Readonly<Vector2D>;
	readonly buttons: readonly number[];
}

export interface PointerTransition {
	readonly type: 'down' | 'up' | 'cancel';
	readonly pointerId: number;
	readonly pointerType: string;
	readonly position: Readonly<Vector2D>;
	readonly button: number;
}

export interface InputControls<A extends string = string> {
	/** Call from eligible fixedUpdate systems. Requires fixed: true at installation. */
	fixedStep(player?: string): FixedInput<A>;
	/** Contribute actions to one player, or to the unified map when omitted. */
	virtual(player?: string): VirtualInput<A>;
	/** Active contacts at the last poll. */
	readonly contacts: ReadonlyMap<number, PointerContact>;
	/** Event-time coordinates of each button change at the last poll. */
	readonly pointerTransitions: readonly PointerTransition[];
	/** Clear held input and edges immediately on a context change. Maps survive. */
	reset(): void;
}

/** The controls returned by the input plugin, including sampled mouse movement. */
export interface SampledInputControls<A extends string = string> extends InputControls<A> {
	fixedStep(player?: string): SampledFixedInput<A>;
	/** Sum of mouse movementX/Y since the previous poll, in browser units. */
	readonly mouseMovement: Readonly<Vector2D>;
}

// Keep structural InputState providers (for example, UI test doubles) valid.
const controlsKey = Symbol('inputControls');

/** Get the controls supplied by createInputPlugin for this installation. */
export function inputControls<A extends string>(input: InputState<A>): SampledInputControls<A> {
	const controls = input[controlsKey];
	if (!controls) throw new Error('Expected inputState from createInputPlugin');
	return controls;
}

export interface InputState<A extends string = string> {
	readonly [controlsKey]?: SampledInputControls<A>;
	readonly keyboard: KeyboardState;
	readonly pointer: PointerState;
	/** Always length 4 (standard web gamepad slot count). Disconnected slots return `connected: false`. */
	readonly gamepads: ReadonlyArray<GamepadState>;
	/** Unified action state — fires when any bound input (keyboard, pointer, any pad) is active. Intended for menu/shared input. */
	readonly actions: ActionState<A>;
	setActionMap(actions: ActionMap<A>): void;
	getActionMap(): Readonly<ActionMap<A>>;
	/** Register or replace a player's action map. Per-player states are isolated from the unified `actions`. */
	definePlayer(id: string, map: ActionMap<A>): void;
	/** Returns true if the player existed and was removed. */
	removePlayer(id: string): boolean;
	/** Returns a handle to a registered player's input, or undefined if no such player. */
	player(id: string): PlayerInput<A> | undefined;
	playerIds(): readonly string[];
}

export interface GamepadButtonRef {
	pad: number;
	button: number;
}

export interface GamepadAxisRef {
	pad: number;
	axis: number;
	/** Which half of the axis counts as "active". */
	direction: 1 | -1;
	/** Magnitude at which the axis triggers the action. Applied to the deadzone-adjusted axis value. Default: 0.5. */
	threshold?: number;
}

export interface ActionBinding {
	keys?: KeyCode[];
	/** Bind physical locations, e.g. KeyW on both QWERTY and AZERTY. */
	codes?: PhysicalKey[];
	/** Pointer (mouse/touch) button indices — 0 = primary, 1 = auxiliary, 2 = secondary, etc. */
	pointerButtons?: number[];
	gamepadButtons?: GamepadButtonRef[];
	gamepadAxes?: GamepadAxisRef[];
}

export type ActionMap<A extends string = string> = Record<A, ActionBinding>;

export interface InputResourceTypes<A extends string = string> {
	inputState: InputState<A>;
}

/**
 * Minimal gamepad shape required by the injectable poll function. A structural
 * subset of the browser `Gamepad` interface — `navigator.getGamepads()` satisfies
 * it directly, and test doubles can supply just these fields.
 */
export interface GamepadLike {
	id: string;
	connected: boolean;
	buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
	axes: ReadonlyArray<number>;
}

export interface GamepadOptions {
	/** Radial deadzone applied to stick pairs (axes 0,1 and 2,3). Value in [0, 1]. Default: 0.15. */
	deadzone?: number;
	/** Suppress held controls after focus loss, reset or reconnection, independently per slot. */
	waitForNeutral?: {
		/** Require each button to be released before accepting it again. */
		buttons?: boolean;
		/** Maximum released analog value in [0, 1]. Default: 0.05. */
		buttonThreshold?: number;
		/** Require each standard stick to return to its radial deadzone. */
		sticks?: boolean;
	};
	/**
	 * Custom poll function returning up to 4 gamepad slots. Defaults to `navigator.getGamepads()`.
	 * Primarily an injection point for tests; in the browser the default is correct.
	 */
	poll?: () => ReadonlyArray<GamepadLike | null>;
}

/** Public processing references. Factory before/after options target `update` only. */
export const inputSystems = Object.freeze({
	update: defineSystemRef('input.input.update'),
});

const defaultGroup = 'input';

export interface InputPluginOptions<A extends string = string, G extends GroupOption = GroupOption<typeof defaultGroup>> extends BasePluginOptions<G>, SystemOrderingOptions {
	/** Retain up to 256 transitions per map between eligible fixed steps. */
	fixed?: boolean;
	/** Initial unified action map. */
	actions?: ActionMap<A>;
	/** Initial per-player action maps, keyed by player id. */
	players?: Record<string, ActionMap<A>>;
	/** EventTarget to attach listeners to (default: globalThis). Pass a custom target for testability. */
	target?: EventTarget;
	/** Gamepad polling and deadzone configuration. */
	gamepad?: GamepadOptions;
	/**
	 * Optional conversion from raw DOM client coordinates to the space `inputState.pointer.position` should report.
	 * Renderer-agnostic: wire to `clientToLogical(...)` from renderer2D when using `screenScale`, or to a renderer-specific helper.
	 * When omitted, pointer coords remain raw `clientX`/`clientY` (not canvas-relative).
	 */
	coordinateTransform?: (clientX: number, clientY: number) => { x: number; y: number };
	/** Try pointer capture on the pressed element. Defaults to false. */
	capturePointers?: boolean;
	/**
	 * Keys whose browser default behaviour should be suppressed (e.g. `['Tab', ' ', 'ArrowDown']`).
	 * Ignored when `shouldPreventDefault` is provided.
	 */
	preventDefaultKeys?: KeyCode[];
	/** Physical locations to suppress unless shouldPreventDefault is supplied. */
	preventDefaultCodes?: PhysicalKey[];
	/**
	 * Pointer button indices whose browser default behaviour should be suppressed (e.g. `[0, 2]`).
	 * Ignored when `shouldPreventDefault` is provided.
	 */
	preventDefaultPointerButtons?: number[];
	/**
	 * Custom predicate for full control over `preventDefault`. Receives the raw DOM event and returns
	 * `true` to suppress its default behaviour. When provided, `preventDefaultKeys` and
	 * `preventDefaultPointerButtons` are ignored.
	 */
	shouldPreventDefault?: (event: KeyboardEvent | PointerEvent) => boolean;
}

// ==================== Helper Functions ====================

/** Create a single action binding. Identity function that provides type inference for inline literals. */
export function createActionBinding(binding: ActionBinding): ActionBinding {
	return binding;
}

/** Build an array of gamepad button refs scoped to one pad — `gamepadButtonsOn(0, 0, 1, 9)` = pad 0's buttons 0, 1, 9. */
export function gamepadButtonsOn(pad: number, ...buttons: number[]): GamepadButtonRef[] {
	return buttons.map((button) => ({ pad, button }));
}

/** Build a gamepad axis ref. `threshold` defaults to 0.5 at activation time. */
export function gamepadAxisOn(pad: number, axis: number, direction: 1 | -1, threshold?: number): GamepadAxisRef {
	return threshold === undefined ? { pad, axis, direction } : { pad, axis, direction, threshold };
}

// ==================== Internal Types ====================

interface RawKeyPointerState {
	keysDown: Set<string>;
	keyByCode: Map<string, string>;
	keysPressed: Set<string>;
	keysReleased: Set<string>;
	pointerButtonsDown: Set<number>;
	pointerButtonsPressed: Set<number>;
	pointerButtonsReleased: Set<number>;
	pointerX: number;
	pointerY: number;
	lastPointerX: number;
	lastPointerY: number;
	pointerMoved: boolean;
}

/**
 * Stable per-frame view of keyboard + pointer input. Sets are mutated in place
 * each frame (cleared and refilled from raw), so closures over this object see
 * consistent state throughout a frame without per-frame Set allocation.
 */
interface FrameState {
	keysDown: Set<string>;
	keysPressed: Set<string>;
	keysReleased: Set<string>;
	pointerButtonsDown: Set<number>;
	pointerButtonsPressed: Set<number>;
	pointerButtonsReleased: Set<number>;
	pointerX: number;
	pointerY: number;
	pointerDeltaX: number;
	pointerDeltaY: number;
}

interface PadRuntime {
	connected: boolean;
	id: string | null;
	checkNeutral: boolean;
	blockedButtons: Set<number>;
	blockedSticks: Set<number>;
	buttonsDown: Set<number>;
	buttonsPrev: Set<number>;
	buttonsPressed: Set<number>;
	buttonsReleased: Set<number>;
	buttonValues: number[];
	axes: number[];
	rawAxes: number[];
}

/** Two ping-ponged Sets backing an ActionState. Each frame we swap `active` ↔ `prev`, clear the new `active`, and refill. */
interface ActionSlot<A extends string> {
	buffer?: ReturnType<typeof createStepBuffer<A>>;
	virtual?: ReturnType<typeof createVirtualInput<A>>;
	active: Set<string>;
	prev: Set<string>;
}

// ==================== Helpers ====================

const DEFAULT_AXIS_THRESHOLD = 0.5;
const DEFAULT_DEADZONE = 0.15;
const PAD_COUNT = 4;
const MAX_POINTER_TRANSITIONS = 256;
// PointerEvent.buttons puts secondary before auxiliary, unlike PointerEvent.button.
const BUTTON_MASKS = [1, 4, 2, 8, 16, 32];

// Pointer capture belongs to the DOM element, even when several worlds
// observe the same press. Resetting one must leave other users in control.
const captureUsers = new WeakMap<Element, Map<number, number>>();

function retainCapture(element: Element, id: number) {
	const users = captureUsers.get(element) ?? new Map<number, number>();
	element.setPointerCapture(id);
	users.set(id, (users.get(id) ?? 0) + 1);
	captureUsers.set(element, users);
}

function dropCapture(element: Element, id: number, reset: boolean) {
	const users = captureUsers.get(element);
	const count = users?.get(id);
	if (!users || !count) return;
	if (count > 1) {
		users.set(id, count - 1);
		return;
	}
	users.delete(id);
	if (users.size === 0) captureUsers.delete(element);
	// The browser already releases capture for a terminal pointer event.
	if (reset && element.hasPointerCapture(id)) element.releasePointerCapture(id);
}

function createRawKeyPointerState(): RawKeyPointerState {
	return {
		keysDown: new Set(),
		keyByCode: new Map(),
		keysPressed: new Set(),
		keysReleased: new Set(),
		pointerButtonsDown: new Set(),
		pointerButtonsPressed: new Set(),
		pointerButtonsReleased: new Set(),
		pointerX: 0,
		pointerY: 0,
		lastPointerX: 0,
		lastPointerY: 0,
		pointerMoved: false,
	};
}

function createFrameState(): FrameState {
	return {
		keysDown: new Set(),
		keysPressed: new Set(),
		keysReleased: new Set(),
		pointerButtonsDown: new Set(),
		pointerButtonsPressed: new Set(),
		pointerButtonsReleased: new Set(),
		pointerX: 0,
		pointerY: 0,
		pointerDeltaX: 0,
		pointerDeltaY: 0,
	};
}

function createPadRuntime(checkNeutral = false): PadRuntime {
	return {
		connected: false,
		id: null,
		checkNeutral,
		blockedButtons: new Set(),
		blockedSticks: new Set(),
		buttonsDown: new Set(),
		buttonsPrev: new Set(),
		buttonsPressed: new Set(),
		buttonsReleased: new Set(),
		buttonValues: [],
		axes: [],
		rawAxes: [],
	};
}

function createActionSlot<A extends string>(fixed?: boolean): ActionSlot<A> {
	return { active: new Set(), prev: new Set(), buffer: fixed ? createStepBuffer<A>() : undefined };
}

function refillSet<T>(dest: Set<T>, source: Iterable<T>): void {
	dest.clear();
	for (const item of source) dest.add(item);
}

function updateFrameStateFromRaw(frame: FrameState, raw: RawKeyPointerState): void {
	refillSet(frame.keysDown, raw.keysDown);
	refillSet(frame.keysPressed, raw.keysPressed);
	refillSet(frame.keysReleased, raw.keysReleased);
	refillSet(frame.pointerButtonsDown, raw.pointerButtonsDown);
	refillSet(frame.pointerButtonsPressed, raw.pointerButtonsPressed);
	refillSet(frame.pointerButtonsReleased, raw.pointerButtonsReleased);

	frame.pointerDeltaX = raw.pointerMoved ? raw.pointerX - raw.lastPointerX : 0;
	frame.pointerDeltaY = raw.pointerMoved ? raw.pointerY - raw.lastPointerY : 0;
	frame.pointerX = raw.pointerX;
	frame.pointerY = raw.pointerY;

	raw.keysPressed.clear();
	raw.keysReleased.clear();
	raw.pointerButtonsPressed.clear();
	raw.pointerButtonsReleased.clear();
	raw.lastPointerX = raw.pointerX;
	raw.lastPointerY = raw.pointerY;
	raw.pointerMoved = false;
}

const noGamepads: readonly null[] = [];

function defaultPoll(): ReadonlyArray<GamepadLike | null> {
	try {
		if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
			return navigator.getGamepads();
		}
	} catch (error) {
		// Permissions Policy can expose the method but deny calls in an iframe.
		// Treat this sample like a disconnect. Retry at the next poll.
		if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
	}
	return noGamepads;
}

function applyStickDeadzone(x: number, y: number, deadzone: number, out: number[], baseIndex: number): void {
	const mag = Math.sqrt(x * x + y * y);
	if (mag <= deadzone) {
		out[baseIndex] = 0;
		out[baseIndex + 1] = 0;
		return;
	}
	const scaled = Math.min((mag - deadzone) / (1 - deadzone), 1);
	out[baseIndex] = (x / mag) * scaled;
	out[baseIndex + 1] = (y / mag) * scaled;
}

function applyAxisDeadzoning(rawAxes: number[], axes: number[], deadzone: number): void {
	axes.length = rawAxes.length;
	let i = 0;
	for (; i < 4 && i + 1 < rawAxes.length; i += 2) {
		applyStickDeadzone(rawAxes[i] ?? 0, rawAxes[i + 1] ?? 0, deadzone, axes, i);
	}
	// Unpaired axes and axes beyond the two standard sticks pass through.
	for (; i < rawAxes.length; i++) {
		axes[i] = rawAxes[i] ?? 0;
	}
}

function neutralPolicy(options: GamepadOptions['waitForNeutral']) {
	if (!options?.buttons && !options?.sticks) return;
	const threshold = options.buttonThreshold ?? 0.05;
	if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
		throw new RangeError('Expected buttonThreshold in [0, 1]');
	}
	return { buttonThreshold: options.buttons ? threshold : undefined, sticks: options.sticks };
}

function sampleButtons(state: PadRuntime, buttons: GamepadLike['buttons'], threshold: number | undefined) {
	state.buttonValues.length = buttons.length;
	for (let b = 0; b < buttons.length; b++) {
		const info = buttons[b];
		state.buttonValues[b] = 0;
		if (!info) continue;
		if (threshold !== undefined && (state.checkNeutral || state.blockedButtons.has(b))) {
			if (info.pressed || info.value > threshold) {
				state.blockedButtons.add(b);
				continue;
			}
			state.blockedButtons.delete(b);
		}
		state.buttonValues[b] = info.value;
		if (info.pressed) state.buttonsDown.add(b);
	}
	for (const b of state.buttonsDown) {
		if (!state.buttonsPrev.has(b)) state.buttonsPressed.add(b);
	}
	for (const b of state.buttonsPrev) {
		if (!state.buttonsDown.has(b)) state.buttonsReleased.add(b);
	}
}

function gateSticks(state: PadRuntime) {
	for (let start = 0; start < 4 && start + 1 < state.axes.length; start += 2) {
		if (!state.checkNeutral && !state.blockedSticks.has(start)) continue;
		if (state.axes[start] === 0 && state.axes[start + 1] === 0) {
			state.blockedSticks.delete(start);
			continue;
		}
		state.blockedSticks.add(start);
		state.axes[start] = state.axes[start + 1] = 0;
	}
}

function pollGamepadsInto(
	pads: PadRuntime[],
	polled: ReadonlyArray<GamepadLike | null>,
	deadzone: number,
	neutral: ReturnType<typeof neutralPolicy>,
): void {
	for (let i = 0; i < PAD_COUNT; i++) {
		const pad = polled[i];
		const state = pads[i];
		if (!state) continue;

		refillSet(state.buttonsPrev, state.buttonsDown);
		state.buttonsDown.clear();
		state.buttonsPressed.clear();
		state.buttonsReleased.clear();

		// A replacement can appear in the same slot without a disconnected poll.
		if (state.connected && (!pad?.connected || state.id !== pad.id)) {
			state.checkNeutral = true;
			state.blockedButtons.clear();
			state.blockedSticks.clear();
		}
		if (!pad?.connected) {
			if (!state.connected) continue;
			for (const b of state.buttonsPrev) state.buttonsReleased.add(b);
			state.connected = false;
			state.id = null;
			state.buttonValues.length = 0;
			state.axes.length = 0;
			state.rawAxes.length = 0;
			continue;
		}

		state.connected = true;
		state.id = pad.id;
		sampleButtons(state, pad.buttons, neutral?.buttonThreshold);
		state.rawAxes.length = pad.axes.length;
		for (let a = 0; a < pad.axes.length; a++) {
			state.rawAxes[a] = pad.axes[a] ?? 0;
		}
		applyAxisDeadzoning(state.rawAxes, state.axes, deadzone);
		if (neutral?.sticks) gateSticks(state);
		state.checkNeutral = false;
	}
}

function isBindingActive(
	binding: ActionBinding,
	raw: RawKeyPointerState,
	pads: ReadonlyArray<PadRuntime>,
): boolean {
	if (binding.codes?.some((code) => raw.keyByCode.has(code))) return true;
	if (binding.keys?.some((k) => raw.keysDown.has(k))) return true;
	if (binding.pointerButtons?.some((b) => raw.pointerButtonsDown.has(b))) return true;
	if (binding.gamepadButtons?.some(({ pad, button }) => pads[pad]?.buttonsDown.has(button) ?? false)) return true;
	if (binding.gamepadAxes?.some(({ pad, axis, direction, threshold = DEFAULT_AXIS_THRESHOLD }) => {
		const value = pads[pad]?.axes[axis] ?? 0;
		return direction > 0 ? value > threshold : value < -threshold;
	})) return true;
	return false;
}

/**
 * Recompute the slot's `active` set in place from `map` against current input sources.
 * Rotates `active` ↔ `prev` (reusing Set instances) so edge detection works with no allocations.
 */
function advanceActionSlot<A extends string>(
	slot: ActionSlot<A>,
	map: ActionMap<A>,
	raw: RawKeyPointerState,
	pads: ReadonlyArray<PadRuntime>,
): void {
	const nextActive = slot.prev;
	slot.prev = slot.active;
	slot.active = nextActive;
	nextActive.clear();

	for (const name in map) {
		if (!Object.hasOwn(map, name)) continue;
		const held = slot.virtual?.contributions.has(name) || isBindingActive(map[name], raw, pads);
		if (held) nextActive.add(name);
		slot.buffer?.observe(name, held);
	}
	// A source can also supply an unbound action on a dynamic (string) map.
	if (slot.virtual) {
		for (const name of slot.virtual.contributions.keys()) nextActive.add(name);
	}
}

function makeActionState<A extends string>(slot: ActionSlot<A>): ActionState<A> {
	return {
		isActive: (action) => slot.active.has(action),
		justActivated: (action) => slot.active.has(action) && !slot.prev.has(action),
		justDeactivated: (action) => !slot.active.has(action) && slot.prev.has(action),
	};
}

// ==================== Plugin Factory ====================

const systemLabel = 'input-state';

/**
 * Create an input plugin for ECSpresso.
 *
 * Provides:
 * - Frame-accurate keyboard state (isDown, justPressed, justReleased)
 * - Pointer position/delta and button state (mouse + touch via PointerEvent)
 * - Up to 4 gamepads polled per frame, with radial deadzone on sticks and analog button values
 * - Unified action mapping (keyboard + pointer + any pad)
 * - Per-player action maps for local co-op (`definePlayer`, `player(id)`)
 * - Automatic listener cleanup on detach
 *
 * @example
 * ```typescript
 * const ecs = ECSpresso.create()
 *   .withPlugin(createInputPlugin({
 *     actions: {
 *       jump: { keys: [' ', 'ArrowUp'], gamepadButtons: [{ pad: 0, button: 0 }] },
 *       shoot: { keys: ['z'], pointerButtons: [0] },
 *     },
 *     players: {
 *       p1: { jump: { keys: [' '] }, shoot: { keys: ['z'] } },
 *       p2: {
 *         jump: { gamepadButtons: gamepadButtonsOn(0, 0) },
 *         shoot: { gamepadButtons: gamepadButtonsOn(0, 2) },
 *       },
 *     },
 *   }))
 *   .build();
 *
 * const input = ecs.getResource('inputState');
 * if (input.actions.justActivated('jump')) { ... }              // any source
 * if (input.player('p1')?.actions.isActive('jump')) { ... }      // just player 1
 * if (input.gamepads[0].isDown(0)) { ... }                       // raw pad 0 A-button
 * ```
 */
export function createInputPlugin<A extends string = string, const G extends GroupOption = GroupOption<typeof defaultGroup>>(
	...args: GroupOptions<InputPluginOptions<A, G>, G, typeof defaultGroup>
) {
	const [options] = args;
	const systemGroup = systemGroupFor<G, typeof defaultGroup>(defaultGroup, args);
	const {
		priority = 100,
		phase = 'preUpdate',
		target = globalThis,
		gamepad: gamepadOpts = {},
		coordinateTransform,
		shouldPreventDefault,
		preventDefaultKeys,
		preventDefaultCodes,
		preventDefaultPointerButtons,
	} = options ?? {};

	const preventCodeSet = new Set<string>(preventDefaultCodes ?? []);
	const preventKeySet = new Set<string>(preventDefaultKeys ?? []);
	const preventPointerSet = new Set<number>(preventDefaultPointerButtons ?? []);

	function checkPreventDefault(e: KeyboardEvent | PointerEvent): void {
		if (shouldPreventDefault) {
			if (shouldPreventDefault(e)) e.preventDefault();
			return;
		}
		if ('key' in e) {
			if (preventKeySet.has(e.key) || preventCodeSet.has(e.code)) e.preventDefault();
		} else {
			if (preventPointerSet.has(e.button)) e.preventDefault();
		}
	}

	return definePlugin('input')
		.withResourceTypes<InputResourceTypes<A>>()
		.withLabels(systemLabel)
		.withGroups(systemGroup)
		.install((world) => {
			// Option default casts: option defaults of `{}` don't structurally satisfy a narrow `ActionMap<A>`,
			// but at this boundary we know the user either supplied a valid map or is using A = string.
			const unifiedActionMap = { ...(options?.actions ?? {}) } as ActionMap<A>;
			const playerMaps = new Map<string, ActionMap<A>>(
				Object.entries(options?.players ?? {}) as Array<[string, ActionMap<A>]>,
			);

			const deadzone = gamepadOpts.deadzone ?? DEFAULT_DEADZONE;
			const pollFn = gamepadOpts.poll ?? defaultPoll;
			const neutral = neutralPolicy(gamepadOpts.waitForNeutral);
			const blurred = new Set<EventTarget>();
			let hidden = false;

			const raw = createRawKeyPointerState();
			const frame = createFrameState();
			const heldContacts = new Map<number, PointerContact>();
			const contacts = new Map<number, PointerContact>();
			const captures = new Map<number, Element>();
			const pendingPointers: PointerTransition[] = [];
			const pointerTransitions: PointerTransition[] = [];
			const pads: PadRuntime[] = Array.from({ length: PAD_COUNT }, () => createPadRuntime());
			const unifiedSlot = createActionSlot<A>(options?.fixed);
			const playerSlots = new Map<string, ActionSlot<A>>();
			const playerHandles = new Map<string, PlayerInput<A>>();
			const cleanupFns: Array<() => void> = [];

			// Vector2Ds exposed via the resource — updated in place each frame.
			const position: Vector2D = { x: 0, y: 0 };
			const delta: Vector2D = { x: 0, y: 0 };
			const mouseMovement: Vector2D = { x: 0, y: 0 };
			let pendingMouseX = 0;
			let pendingMouseY = 0;
			let mouseLock: Element | null = null;

			let currentUnifiedMap = unifiedActionMap;
			let detached = false;

			const keyboard: KeyboardState = {
				isDown: (key) => frame.keysDown.has(key),
				justPressed: (key) => frame.keysPressed.has(key),
				justReleased: (key) => frame.keysReleased.has(key),
			};

			const pointer: PointerState = {
				position,
				delta,
				isDown: (button) => frame.pointerButtonsDown.has(button),
				justPressed: (button) => frame.pointerButtonsPressed.has(button),
				justReleased: (button) => frame.pointerButtonsReleased.has(button),
			};

			function makeGamepadState(index: number): GamepadState {
				const state = pads[index];
				if (!state) throw new Error(`Invalid gamepad index: ${index}`);
				return {
					get connected() { return state.connected; },
					get id() { return state.id; },
					isDown: (button) => state.buttonsDown.has(button),
					justPressed: (button) => state.buttonsPressed.has(button),
					justReleased: (button) => state.buttonsReleased.has(button),
					buttonValue: (button) => state.buttonValues[button] ?? 0,
					axis: (index) => state.axes[index] ?? 0,
					rawAxis: (index) => state.rawAxes[index] ?? 0,
				};
			}

			const gamepadStates: ReadonlyArray<GamepadState> = Array.from({ length: PAD_COUNT }, (_, i) => makeGamepadState(i));

			const unifiedActions = makeActionState<A>(unifiedSlot);

			function ensurePlayerSlot(id: string): ActionSlot<A> {
				const existing = playerSlots.get(id);
				if (existing) return existing;
				const slot = createActionSlot<A>(options?.fixed);
				playerSlots.set(id, slot);
				return slot;
			}

			function observeMap(slot: ActionSlot<A>, map: ActionMap<A>, cancelled = false, rebase = false) {
				if (!slot.buffer) return;
				if (rebase) slot.buffer.reset();
				for (const name in map) {
					if (!Object.hasOwn(map, name)) continue;
					const held = slot.virtual?.contributions.has(name) || isBindingActive(map[name], raw, pads);
					slot.buffer.observe(name, held, cancelled, rebase);
				}
				if (rebase && slot.virtual) {
					for (const name of slot.virtual.contributions.keys()) slot.buffer.observe(name, true, false, true);
				}
			}

			function observeChanges(pointer?: PointerTransition) {
				if (!unifiedSlot.buffer) return;
				const cancelled = pointer?.type === 'cancel';
				if (pointer) unifiedSlot.buffer.record(pointer);
				observeMap(unifiedSlot, currentUnifiedMap, cancelled);
				for (const [id, map] of playerMaps) {
					const slot = ensurePlayerSlot(id);
					if (pointer) slot.buffer?.record(pointer);
					observeMap(slot, map, cancelled);
				}
			}

			function getSlot(id?: string) {
				const slot = id === undefined ? unifiedSlot : playerSlots.get(id);
				if (!slot) throw new Error(`Unknown player '${id}'`);
				return slot;
			}

			function virtual(id?: string) {
				const slot = getSlot(id);
				slot.virtual ??= createVirtualInput<A>(
					() => !detached && (id === undefined || playerSlots.get(id) === slot),
					(name, cancelled) => {
						if (!slot.buffer) return;
						const map = id === undefined ? currentUnifiedMap : playerMaps.get(id);
						const bound = map && Object.hasOwn(map, name) && isBindingActive(map[name], raw, pads);
						slot.buffer.observe(name, Boolean(bound || slot.virtual?.contributions.has(name)), cancelled);
					},
				);
				return slot.virtual.api;
			}

			function fixedStep(id?: string) {
				const slot = getSlot(id);
				if (!slot.buffer) throw new Error('Enable fixed: true in createInputPlugin before reading fixed input');
				return slot.buffer.read(world.completedFixedSteps);
			}

			function createPlayerHandle(id: string): PlayerInput<A> {
				const slot = ensurePlayerSlot(id);
				return {
					actions: makeActionState<A>(slot),
					setActionMap: (map) => {
						if (playerSlots.get(id) !== slot) throw new Error(`Player '${id}' was removed`);
						playerMaps.set(id, { ...map });
						observeMap(slot, map, false, true);
					},
					getActionMap: () => {
						const map = playerMaps.get(id);
						if (!map || playerSlots.get(id) !== slot) throw new Error(`Player '${id}' was removed`);
						return { ...map };
					},
				};
			}

			for (const id of playerMaps.keys()) {
				playerHandles.set(id, createPlayerHandle(id));
			}

			function syncMouseLock() {
				// The browser can expose a new lock before it dispatches pointerlockchange.
				// Clear once at the boundary, keeping movement from the new context.
				const lock = typeof document === 'undefined' ? null : document.pointerLockElement;
				if (lock === mouseLock) return;
				mouseLock = lock;
				pendingMouseX = pendingMouseY = mouseMovement.x = mouseMovement.y = 0;
				unifiedSlot.buffer?.clearMovement();
				for (const slot of playerSlots.values()) slot.buffer?.clearMovement();
			}

			function reset() {
				pendingMouseX = pendingMouseY = mouseMovement.x = mouseMovement.y = 0;
				heldContacts.clear();
				contacts.clear();
				pendingPointers.length = 0;
				pointerTransitions.length = 0;
				for (const [id, element] of captures) {
					dropCapture(element, id, true);
				}
				captures.clear();
				Object.assign(raw, createRawKeyPointerState());
				Object.assign(frame, createFrameState());
				position.x = position.y = delta.x = delta.y = 0;
				for (const pad of pads) Object.assign(pad, createPadRuntime(true));
				unifiedSlot.virtual?.reset();
				unifiedSlot.buffer?.reset();
				unifiedSlot.active.clear();
				unifiedSlot.prev.clear();
				for (const slot of playerSlots.values()) {
					slot.virtual?.reset();
					slot.buffer?.reset();
					slot.active.clear();
					slot.prev.clear();
				}
			}

			const inputState: InputState<A> = {
				[controlsKey]: { reset, contacts, pointerTransitions, mouseMovement, fixedStep, virtual },
				keyboard,
				pointer,
				gamepads: gamepadStates,
				actions: unifiedActions,
				setActionMap(newMap) {
					currentUnifiedMap = { ...newMap };
					observeMap(unifiedSlot, currentUnifiedMap, false, true);
				},
				getActionMap() {
					return { ...currentUnifiedMap };
				},
				definePlayer(id, map) {
					playerMaps.set(id, { ...map });
					if (!playerHandles.has(id)) playerHandles.set(id, createPlayerHandle(id));
					observeMap(ensurePlayerSlot(id), map, false, true);
				},
				removePlayer(id) {
					const existed = playerMaps.delete(id);
					playerHandles.delete(id);
					const slot = playerSlots.get(id);
					slot?.virtual?.reset();
					slot?.buffer?.reset();
					slot?.active.clear();
					slot?.prev.clear();
					playerSlots.delete(id);
					return existed;
				},
				player(id) {
					return playerHandles.get(id);
				},
				playerIds() {
					return Array.from(playerMaps.keys());
				},
			};

			function keyIdentity(event: KeyboardEvent) {
				return event.code && event.code !== 'Unidentified' ? event.code : `logical:${event.key}`;
			}

			function onKeyDown(event: KeyboardEvent) {
				if (typeof event.key !== 'string') return;
				checkPreventDefault(event);
				const id = keyIdentity(event);
				if (event.repeat || raw.keyByCode.has(id)) return;
				raw.keyByCode.set(id, event.key);
				raw.keysDown.add(event.key);
				raw.keysPressed.add(event.key);
				observeChanges();
			}

			function onKeyUp(event: KeyboardEvent) {
				if (typeof event.key !== 'string') return;
				checkPreventDefault(event);
				const id = keyIdentity(event);
				const key = raw.keyByCode.get(id);
				if (key === undefined) return;
				raw.keyByCode.delete(id);
				// ShiftLeft and ShiftRight can hold the same logical key.
				for (const held of raw.keyByCode.values()) {
					if (held === key) {
						observeChanges();
						return;
					}
				}
				raw.keysDown.delete(key);
				raw.keysReleased.add(key);
				observeChanges();
			}

			function updatePosition(event: PointerEvent) {
				const { clientX: x, clientY: y } = event;
				if (!Number.isFinite(x) || !Number.isFinite(y)) return;
				const point = coordinateTransform?.(x, y);
				raw.pointerX = point?.x ?? x;
				raw.pointerY = point?.y ?? y;
				raw.pointerMoved = true;
			}

			function recordPointer(contact: PointerContact, button: number, type: PointerTransition['type']) {
				const { pointerId, pointerType, position } = contact;
				if (pendingPointers.length === MAX_POINTER_TRANSITIONS) pendingPointers.shift();
				const transition = { type, pointerId, pointerType, position, button };
				pendingPointers.push(transition);
				observeChanges(transition);
			}

			function onPointerDown(event: PointerEvent) {
				const { pointerId = 0, pointerType = '', button } = event;
				if (!Number.isInteger(button) || button < 0) return;
				checkPreventDefault(event);
				const held = heldContacts.get(pointerId);
				if (held?.buttons.includes(button)) return;
				updatePosition(event);
				const contact = {
					pointerId, pointerType,
					position: { x: raw.pointerX, y: raw.pointerY },
					buttons: [...(held?.buttons ?? []), button],
				};
				heldContacts.set(pointerId, contact);
				if (!raw.pointerButtonsDown.has(button)) {
					raw.pointerButtonsDown.add(button);
					raw.pointerButtonsPressed.add(button);
				}
				recordPointer(contact, button, 'down');

				const element = event.target;
				if (!options?.capturePointers || held || typeof Element === 'undefined' || !(element instanceof Element)) return;
				if (typeof element.setPointerCapture !== 'function') return;
				try {
					retainCapture(element, pointerId);
					captures.set(pointerId, element);
				} catch {
					// A synthetic or already-ended contact cannot be captured.
				}
			}

			function onPointerMove(event: PointerEvent) {
				// Compatibility mousemove events can duplicate these deltas.
				if (event.pointerType === 'mouse') {
					syncMouseLock();
					if (Number.isFinite(event.movementX)) pendingMouseX += event.movementX;
					if (Number.isFinite(event.movementY)) pendingMouseY += event.movementY;
				}
				const id = event.pointerId ?? 0;
				const held = heldContacts.get(id);
				// Pointer Events deliver chord changes as moves between the
				// first press and last release. Plain event targets may omit buttons.
				const mask = BUTTON_MASKS[event.button];
				if (held && mask && event.buttons > 0) {
					const pressed = (event.buttons & mask) !== 0;
					if (pressed !== held.buttons.includes(event.button)) {
						if (pressed) onPointerDown(event);
						else endPointer(event);
						return;
					}
				}
				updatePosition(event);
				if (held) heldContacts.set(id, { ...held, position: { x: raw.pointerX, y: raw.pointerY } });
			}

			function endVirtualContact(id: number, cancelled: boolean) {
				unifiedSlot.virtual?.remove(id, cancelled);
				for (const slot of playerSlots.values()) slot.virtual?.remove(id, cancelled);
			}

			function endPointer(event: PointerEvent) {
				const id = event.pointerId ?? 0;
				const held = heldContacts.get(id);
				const cancelled = event.type === 'pointercancel' || event.type === 'lostpointercapture';
				if (!held) {
					// A sibling UI element can start a virtual hold outside the
					// plugin's target. End it without inventing a raw transition.
					if (cancelled || !event.buttons) endVirtualContact(id, cancelled);
					return;
				}
				// A final up also clears stale buttons if a chord change was missed.
				const ended = cancelled || event.buttons === 0;
				if (!cancelled) {
					if (!ended && !held.buttons.includes(event.button)) return;
					checkPreventDefault(event);
				}
				// Lost capture can report synthetic (0,0) coordinates.
				const lost = event.type === 'lostpointercapture';
				if (!lost) updatePosition(event);
				const buttons = ended ? [] : held.buttons.filter(button => button !== event.button);
				const contact = { ...held, buttons, position: lost ? held.position : { x: raw.pointerX, y: raw.pointerY } };
				if (buttons.length) heldContacts.set(id, contact);
				else {
					heldContacts.delete(id);
					const element = captures.get(id);
					if (element) dropCapture(element, id, false);
					captures.delete(id);
				}
				for (const button of held.buttons) {
					if (!ended && button !== event.button) continue;
					if (!buttonHeld(button)) {
						raw.pointerButtonsDown.delete(button);
						raw.pointerButtonsReleased.add(button);
					}
					recordPointer(contact, button, cancelled ? 'cancel' : 'up');
				}
				if (!buttons.length) endVirtualContact(id, cancelled);
			}

			function buttonHeld(button: number) {
				for (const contact of heldContacts.values()) if (contact.buttons.includes(button)) return true;
				return false;
			}

			function addListener<K extends keyof WindowEventMap>(
				type: K, handler: (event: WindowEventMap[K]) => void, source: EventTarget = target,
			) {
				const listener: EventListenerObject = { handleEvent: handler };
				source.addEventListener(type, listener);
				cleanupFns.push(() => source.removeEventListener(type, listener));
			}

			world.addResource('inputState', inputState);

			world
				.addSystem(systemLabel)
				.withRef(inputSystems.update)
				.before(...options?.before ?? [])
				.after(...options?.after ?? [])
				.setPriority(priority)
				.inPhase(phase)
				.inGroup(systemGroup)
				.setOnInitialize(() => {
					function listenForFocus(source: EventTarget) {
						addListener('blur', () => {
							blurred.add(source);
							reset();
						}, source);
						addListener('focus', () => blurred.delete(source), source);
					}
					listenForFocus(target);
					const focusWindow = typeof window === 'undefined' ? target : window;
					if (focusWindow !== target) listenForFocus(focusWindow);
					if (typeof document !== 'undefined') {
						function onVisibilityChange() {
							hidden = document.hidden;
							if (hidden) reset();
						}
						if (neutral) {
							hidden = document.hidden;
							if (document.hasFocus?.() === false) blurred.add(focusWindow);
							if (hidden || blurred.size) reset();
						}
						document.addEventListener('visibilitychange', onVisibilityChange);
						cleanupFns.push(() => document.removeEventListener('visibilitychange', onVisibilityChange));
						document.addEventListener('pointerlockchange', syncMouseLock);
						cleanupFns.push(() => document.removeEventListener('pointerlockchange', syncMouseLock));
					}
					addListener('keydown', onKeyDown);
					addListener('keyup', onKeyUp);
					addListener('pointerdown', onPointerDown);
					addListener('pointermove', onPointerMove);
					for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
						addListener(type, endPointer);
						if (typeof window !== 'undefined' && target !== window) addListener(type, endPointer, window);
					}
				})
				.setOnDetach(() => {
					detached = true;
					for (const cleanup of cleanupFns) cleanup();
					cleanupFns.length = 0;
					reset();
				})
				.setProcess(() => {
					// Pads must be polled before action computation so a single frame reflects
					// both DOM-driven (keyboard/pointer) and polled (gamepad) sources consistently.
					const suspended = neutral && (blurred.size > 0 || hidden);
					if (!suspended) pollGamepadsInto(pads, pollFn(), deadzone, neutral);
					updateFrameStateFromRaw(frame, raw);
					contacts.clear();
					for (const [id, contact] of heldContacts) contacts.set(id, contact);
					pointerTransitions.length = 0;
					pointerTransitions.push(...pendingPointers);
					pendingPointers.length = 0;

					position.x = frame.pointerX;
					position.y = frame.pointerY;
					delta.x = frame.pointerDeltaX;
					delta.y = frame.pointerDeltaY;
					syncMouseLock();
					mouseMovement.x = pendingMouseX;
					mouseMovement.y = pendingMouseY;
					pendingMouseX = pendingMouseY = 0;

					unifiedSlot.buffer?.addMovement(mouseMovement);
					advanceActionSlot(unifiedSlot, currentUnifiedMap, raw, pads);
					for (const [id, map] of playerMaps) {
						const slot = ensurePlayerSlot(id);
						slot.buffer?.addMovement(mouseMovement);
						advanceActionSlot(slot, map, raw, pads);
					}
				});
		});
}
