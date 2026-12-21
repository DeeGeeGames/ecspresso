import { join } from 'node:path';
import { homepage } from '../package.json';

const docs = join(import.meta.dir, '../docs');
const id = process.env['GA_MEASUREMENT_ID']?.trim();
if (id && /^G-[A-Z0-9]+$/.test(id)) {
	const tag = `<script>
if (location.origin === ${JSON.stringify(new URL(homepage).origin)} && window.self === window.top) {
	window.dataLayer = window.dataLayer || [];
	window.gtag = function () { window.dataLayer.push(arguments); };
	window.gtag('js', new Date());
	window.gtag('config', '${id}', {
		allow_google_signals: false,
		allow_ad_personalization_signals: false
	});
	const script = document.createElement('script');
	script.async = true;
	script.src = 'https://www.googletagmanager.com/gtag/js?id=${id}';
	document.head.append(script);
}
</script>`;

	// Include public pages only. The showcase sandbox and Bevy frame are internal.
	for (const pattern of ['index.html', 'changelog/index.html', 'api/**/*.html', 'examples/**/index.html']) {
		for await (const path of new Bun.Glob(pattern).scan({ cwd: docs, absolute: true })) {
			const html = await Bun.file(path).text();
			await Bun.write(path, html.replace('</head>', tag + '</head>'));
		}
	}
}
