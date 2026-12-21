import { startECSpresso } from './ecspresso-version';
import { startPhaser } from './phaser-version';
import { startBevy } from './bevy-version';
import { startBenchmarks } from './toolbar';

const engines = ['ecspresso', 'phaser', 'bevy'] as const;
const labels = { ecspresso: 'ECSpresso', phaser: 'Phaser', bevy: 'Bevy' };
const starters = { ecspresso: startECSpresso, phaser: startPhaser, bevy: startBevy };
const buttons = await startBenchmarks(engines, labels, (engine, options) => starters[engine](options), 'bevy');

async function artifactExists(file: string): Promise<boolean> {
	const url = new URL(`./bevy/pkg/${file}`, document.baseURI);
	return fetch(url, { method: 'HEAD' }).then(response => response.ok).catch(() => false);
}
const bevyAvailable = (await Promise.all(['bevy_stress_test.js', 'bevy_stress_test_bg.wasm'].map(artifactExists))).every(Boolean);
const bevyButton = buttons.get('bevy');
if (!bevyButton) throw new Error('Bevy button is missing');
bevyButton.disabled = !bevyAvailable;
bevyButton.title = bevyAvailable ? '' : 'Bevy is not built. See examples/stress-test/README.md for setup.';
