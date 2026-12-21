import { enableBevy } from '../stress-test/bevy-loader';
import { spheres } from '../stress-test/bevy-runtime';
import { startBenchmarks } from '../stress-test/toolbar';
import { startBevy } from './bevy-version';
import { startECSpresso } from './ecspresso-version';

const modes = ['ecsIndex', 'bevyIndex', 'ecsBrute', 'bevyBrute'] as const;
const labels = {
	ecsIndex: 'ECSpresso · Spatial index',
	ecsBrute: 'ECSpresso · Brute force',
	bevyIndex: 'Bevy · Spatial index',
	bevyBrute: 'Bevy · Brute force',
};

const buttons = await startBenchmarks(modes, labels, (mode, options) => {
	const start = mode === 'bevyIndex' || mode === 'bevyBrute' ? startBevy : startECSpresso;
	const indexed = mode === 'ecsIndex' || mode === 'bevyIndex';
	return start({ ...options, indexed, label: labels[mode] });
}, 'bevyIndex', 'bevyBrute');

await enableBevy(spheres, buttons, 'bevyIndex', 'bevyBrute');
