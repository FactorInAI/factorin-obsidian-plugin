// oxlint-disable no-console
/*
 * Factor.In — FORK-ADDED. Release gate for the shipped bundle (FACTOR.IN.md step 7-8).
 *
 * Reads the *already built* `dist/` — it does not rebuild, so it verifies the exact
 * artifacts that get attested and released — and fails (exit 1) if any upstream identifier
 * leaked back in or the branded neutering stopped firing. Wired into `release-plugin.yml`
 * after "Build plugin", so a dirty bundle can never ship. `test/clean-bundle.test.ts`
 * guards the same invariants in CI by building first; this is the last line of defense.
 */
const DIST = `${import.meta.dir}/../dist`;

type Check = { label: string; ok: boolean; detail: string };

function checkBundle(
	mainJs: string,
	stylesCss: string,
	manifestId: string | undefined,
): Array<Check> {
	const absent = (label: string, needle: string): Check => ({
		detail: `main.js must not contain \`${needle}\``,
		label,
		ok: !mainJs.includes(needle),
	});
	const present = (label: string, needle: string): Check => ({
		detail: `main.js must contain \`${needle}\``,
		label,
		ok: mainJs.includes(needle),
	});
	return [
		absent('no remote-code executor', 'createObjectURL'),
		absent('no upstream module-CDN host', 'consensia'),
		absent('no user-facing "Sync Engine" branding', 'Sync Engine'),
		present('remote-loader is the disabled stub', 'remote module loading is disabled'),
		present('module host rewritten to inert sentinel', 'factor.in.does.not.load.remote'),
		{
			detail: `manifest id must be \`factorin\` (got \`${manifestId ?? '<missing>'}\`)`,
			label: 'catalog-safe manifest id',
			ok: manifestId === 'factorin',
		},
		{
			detail: 'sync-engine CSS classes must stay in both main.js and styles.css',
			label: 'CSS class names consistent',
			ok: mainJs.includes('sync-engine-') && stylesCss.includes('sync-engine-'),
		},
	];
}

const [mainJs, stylesCss, manifest] = await Promise.all([
	Bun.file(`${DIST}/main.js`).text(),
	Bun.file(`${DIST}/styles.css`).text(),
	Bun.file(`${DIST}/manifest.json`).json() as Promise<{ id?: string }>,
]).catch((error: unknown) => {
	console.error(`Could not read built dist/ — run \`bun build:plugin\` first.\n${String(error)}`);
	process.exit(1);
});

const checks = checkBundle(mainJs, stylesCss, manifest.id);
for (const { label, ok, detail } of checks) console.log(`${ok ? '✓' : '✗'} ${label} — ${detail}`);

const failed = checks.filter((check) => !check.ok);
if (failed.length) {
	console.error(`\n${failed.length} bundle invariant(s) violated — refusing to release.`);
	process.exit(1);
}
console.log(`\nAll ${checks.length} bundle invariants hold.`);
