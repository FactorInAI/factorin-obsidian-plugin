import UnoCSS from '@unocss/postcss';
import postcssMergeRules from 'postcss-merge-rules';
import { defineConfig } from 'tsdown';
import solid from 'unplugin-solid/rolldown';
import man from '../../manifest.json' with { type: 'json' };

const dev = process.env.MODE === 'dev';
const buildingPlugin = process.env.BUILD === 'plugin';
const dtsPass = process.env.PASS === 'dts';

/*
 * Factor.In — FORK EDIT. Redirect upstream's remote-module executor
 * (`test/e2e-utils.ts`, imported as `$/e2e-utils`) to an owned stub so the
 * `import(URL.createObjectURL(blob))` primitive never lands in `main.js`. The alias
 * applies to the bundle only; tsc still resolves the real file, so types are unchanged.
 * Runs from cwd `packages/plugin` (see `build:plugin`), matching the relative paths below.
 */
const NO_REMOTE_LOADER = `${process.cwd()}/src/factorin-no-remote-loader.ts`;

const redirectRemoteLoader = {
	enforce: 'pre' as const,
	name: 'factorin-redirect-remote-loader',
	resolveId(source: string) {
		return source === '$/e2e-utils' ? NO_REMOTE_LOADER : undefined;
	},
};

/*
 * Factor.In — FORK EDIT. Strip the upstream module CDN host from the shipped bundle.
 * `sync.consensia.cc` appears in `en.ts` (a doc link) and `Extensibility.ts`
 * (`OFFICIAL_SOURCE` + the legacy-migration URLs); none are fetched in the branded
 * build (module sources are empty and the executor above is stubbed), but a Factor.In
 * product should not ship a competitor's domain. Rewritten to an obviously-inert
 * sentinel host in the final chunk — never resolved or fetched, so the dead URLs read
 * as self-documenting (`…does.not.load.remote/modules.json`) rather than a
 * real-looking endpoint.
 */
const INERT_MODULE_HOST = 'factor.in.does.not.load.remote';
const stripUpstreamModuleHost = {
	name: 'factorin-strip-upstream-module-host',
	renderChunk(code: string) {
		return code.includes('sync.consensia.cc')
			? code.replaceAll('sync.consensia.cc', INERT_MODULE_HOST)
			: undefined;
	},
};

/*
 * Factor.In — FORK EDIT. Rebrand upstream's product name out of the shipped bundle.
 * "Sync Engine" leaks into user-facing prose — settings descriptions (`en.ts`) and
 * thrown error messages (`Bootstrap.ts`, `fs/wrappers/asymmetric-storage.ts`). Rewriting
 * it in the final chunk leaves those upstream files unedited (low merge surface) and
 * auto-catches any new user-facing "Sync Engine" string a future merge adds. Safe because
 * a space cannot appear in a JS identifier, so the match only ever hits display strings.
 * Case-sensitive by design; the branding sweep (FACTOR.IN.md step 7) still greps *source*
 * for other spellings. Deliberately NOT touched: `sync-engine` (hyphen) — those are
 * load-bearing internals, never user-visible: CSS class names that must match `styles.css`,
 * and `STORAGE_NAME`, the persisted IndexedDB namespace (renaming it orphans user data).
 */
const rebrandUserFacingText = {
	name: 'factorin-rebrand-user-facing-text',
	renderChunk(code: string) {
		return code.includes('Sync Engine')
			? code.replaceAll('Sync Engine', 'Factor.In')
			: undefined;
	},
};

const sharedConfig = defineConfig({
	deps: { neverBundle: ['obsidian'], onlyBundle: false },
	minify: true,
	outExtensions: () => ({ dts: '.spec.d.ts', js: '.js' }),
});

const pluginConfig = defineConfig({
	...sharedConfig,
	clean: !dev,
	copy: [{ from: '../../manifest.json', to: '../../dist' }],
	css: {
		fileName: 'styles.css',
		minify: true,
		postcss: { plugins: [UnoCSS(), postcssMergeRules()] },
		transformer: 'postcss',
	},
	define: {
		'Bun.env.VERSION': JSON.stringify(man.version),
		// Factor.In — FORK EDIT. Build-time API host override for non-prod envs;
		// unset → production. Drive host is not injected — it comes from /me.
		'Bun.env.FACTORIN_API_BASE': JSON.stringify(
			process.env.FACTORIN_API_BASE ?? 'https://api.factorin.com/api/v1',
		),
	},
	dts: false,
	entry: { main: 'src/index.ts' },
	format: 'cjs',
	inputOptions: {
		resolve: {
			aliasFields: [['browser']],
			conditionNames: ['browser'],
			mainFields: ['browser', 'module', 'main'],
		},
	},
	outDir: '../../dist',
	outputOptions: { codeSplitting: false },
	platform: 'browser',
	// Fixes SolidJS cannot attach eventListeners to elements existing on another window
	// Factor.In — FORK EDIT: `redirectRemoteLoader` + `stripUpstreamModuleHost`
	// + `rebrandUserFacingText` (see above).
	plugins: [
		redirectRemoteLoader,
		solid({ solid: { delegateEvents: false } }),
		stripUpstreamModuleHost,
		rebrandUserFacingText,
	],
	target: 'es2024',
});

const sdkConfig = defineConfig({
	...sharedConfig,
	clean: !dev && dtsPass,
	/**
	 * Factor.In — FORK EDIT: `@factorin/module` is external to the SDK build only.
	 *
	 * `src/index.ts` imports it, and `src/sdk/index.ts` re-exports `Context`, which is
	 * defined in terms of it — so `packages/factorin/src/index.ts` lands in the dts
	 * graph. tsgo runs on `packages/plugin/tsconfig.json`, whose `include` is confined
	 * to this package, so it emits no declaration for that file and the dts build dies
	 * with `tsgo did not generate dts file for packages/factorin/src/index.ts`.
	 *
	 * Marking it external is the same escape hatch `obsidian` already uses: its types
	 * are all over this SDK's public surface precisely because it is never bundled.
	 * `dist/index.d.ts` keeps a bare `import … from '@factorin/module'`, which resolves
	 * through the workspace link in-repo and is not checked anyway (root tsconfig sets
	 * `skipLibCheck`). Deliberately NOT in `sharedConfig`: `pluginConfig` must keep
	 * inlining Factor.In into `main.js`, which ships as a single file.
	 */
	deps: {
		neverBundle: ['obsidian', '@factorin/module'],
		onlyBundle: false,
	},
	dts: dtsPass,
	entry: { dev: 'src/sdk/dev.ts', index: 'src/sdk/index.ts' },
	unbundle: !dtsPass,
});

export default buildingPlugin ? pluginConfig : sdkConfig;
