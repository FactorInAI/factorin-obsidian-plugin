import { beforeAll, expect, test } from 'bun:test';

/*
 * Factor.In — FORK-ADDED. Build-output regression guard for the branded bundle.
 *
 * The neutering that makes this fork community-catalog-safe is all build-time
 * (`tsdown.config.ts`): a `resolveId` redirect that strips upstream's remote-code
 * executor, and `renderChunk` passes that strip the module-CDN host and rebrand the
 * product name. None of that is visible to `tsc` or the unit tests — it only exists in
 * `dist/main.js`. An upstream merge that renames `$/e2e-utils` or adds a new "Sync Engine"
 * string would silently reintroduce the leak. This test builds the plugin and asserts the
 * FACTOR.IN.md step 7–8 invariants, turning that manual grep into a CI gate.
 *
 * It shells out to the real `build:plugin` (a subprocess, so the obsidian mock preload
 * does not apply) and reads the emitted artifacts.
 */
const pluginRoot = `${import.meta.dir}/..`;
const distDir = `${import.meta.dir}/../../../dist`;

let mainJs = '';
let stylesCss = '';
let manifest: { id?: string } = {};

beforeAll(async () => {
	const build = Bun.spawnSync({
		cmd: ['bun', 'run', 'build:plugin'],
		cwd: pluginRoot,
		stderr: 'pipe',
		stdout: 'pipe',
	});
	if (build.exitCode !== 0)
		throw new Error(
			`build:plugin failed (exit ${build.exitCode}):\n${build.stderr.toString()}`,
		);

	[mainJs, stylesCss, manifest] = await Promise.all([
		Bun.file(`${distDir}/main.js`).text(),
		Bun.file(`${distDir}/styles.css`).text(),
		Bun.file(`${distDir}/manifest.json`).json() as Promise<{ id?: string }>,
	]);
});

// Negative invariants — upstream identifiers that must never ship (FACTOR.IN.md step 8).
test('bundle ships no remote-code executor', () => {
	expect(mainJs).not.toContain('createObjectURL');
});

test('bundle ships no upstream module-CDN host', () => {
	expect(mainJs).not.toContain('consensia');
});

test('bundle ships no user-facing "Sync Engine" branding', () => {
	expect(mainJs).not.toContain('Sync Engine');
});

/*
 * Positive invariants — the neutering is actually present, so a replace/redirect that
 * silently stops matching fails here instead of passing the negative checks by accident.
 */
test('remote-module loader is the disabled Factor.In stub', () => {
	expect(mainJs).toContain('remote module loading is disabled');
});

test('module-CDN host is rewritten to the inert sentinel', () => {
	expect(mainJs).toContain('factor.in.does.not.load.remote');
});

test('manifest id is the catalog-safe "factorin"', () => {
	expect(manifest.id).toBe('factorin');
});

/*
 * The hyphenated `sync-engine` CSS class names are deliberately retained and must stay
 * in lockstep between the JS that applies them and the stylesheet that defines them — a
 * future over-eager branding strip that renamed only one side would break styling.
 */
test('sync-engine CSS class names stay consistent across main.js and styles.css', () => {
	expect(stylesCss).toContain('sync-engine-');
	expect(mainJs).toContain('sync-engine-');
});
