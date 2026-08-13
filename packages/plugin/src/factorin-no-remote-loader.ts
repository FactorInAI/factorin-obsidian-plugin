import type { DataAdapter } from 'obsidian';

/*
 * Factor.In — FORK-ADDED. Build-time replacement for upstream's `test/e2e-utils.ts`
 * remote-module loader, wired in via a `resolve.alias` in `tsdown.config.ts`.
 *
 * Upstream's loader executes downloaded module JS with
 * `import(URL.createObjectURL(new Blob([file])))`. The branded build never downloads
 * modules (default `moduleSources: []`, auto-update off, the Factor.In backend is
 * compiled in), so shipping that executor is dead weight and a policy liability —
 * Obsidian prohibits downloading and running remote code. Aliasing the import here
 * keeps the `import(blob)` primitive out of `main.js` entirely; tsc still resolves
 * the real `$/e2e-utils` (the alias applies only to the bundle), so types are unaffected.
 *
 * If anything ever reaches this (e.g. a hand-placed module file), it throws instead of
 * executing. The signature is a superset of every call site in `Extensibility.ts`.
 */
export default function loadModule(
	_options: { integrity: string; adapter: DataAdapter } & ({ path: string } | { module: string }),
): Promise<never> {
	return Promise.reject(new Error('Factor.In: remote module loading is disabled in this build.'));
}
