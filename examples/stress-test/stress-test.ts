import { enableBevy } from './bevy-loader';
import { circles } from './bevy-runtime';
import { startECSpresso } from './ecspresso-version';
import { startPhaser } from './phaser-version';
import { startBevy } from './bevy-version';
import { startBenchmarks } from './toolbar';

const engines = ['ecspresso', 'phaser', 'bevy'] as const;
const labels = { ecspresso: 'ECSpresso', phaser: 'Phaser', bevy: 'Bevy' };
const starters = { ecspresso: startECSpresso, phaser: startPhaser, bevy: startBevy };
const buttons = await startBenchmarks(engines, labels, (engine, options) => starters[engine](options), 'bevy');

await enableBevy(circles, buttons, 'bevy');
