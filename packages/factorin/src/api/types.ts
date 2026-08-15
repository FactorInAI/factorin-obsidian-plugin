/**
 * Shapes of the Factor.In REST API (`https://api.factorin.com/api/v1`) as the
 * plugin consumes them — see the Overview document §6.1.
 *
 * These are the *normalized* forms: `driveUrl` is camelCase even though the wire
 * carries `drive_url`, because everything past `api/` should read like the rest
 * of this package. The raw wire shapes live next to the normalization that
 * consumes them — `client.ts` for `/me`, `workflows.ts` for `/workflows` — and
 * nowhere else.
 */

import type { FactorinServerConfig } from '../config';

/**
 * Access level a token scope carries. A scope the token lacks is omitted from
 * the payload entirely (equivalently "none") — never assume a scope is present.
 */
export type FactorinAccess = 'read' | 'write';

/**
 * The grants carried by the pasted token, from `GET /me` → `token.permissions`.
 *
 * - `drive: 'write'` → bidirectional vault sync; `'read'` → pull-only.
 * - `workflows` gates the workflow UI (Overview document §8) — cached in memory
 *   by the module, never persisted.
 */
export type FactorinPermissions = {
	content?: FactorinAccess;
	drive?: FactorinAccess;
	workflows?: FactorinAccess;
};

/** An account the token can reach. `driveUrl` is the account's WebDAV mount root. */
export type FactorinAccount = {
	/** The account-scoped Drive endpoint, e.g. `https://drive.factorin.com/acme/`. */
	driveUrl: string;
	id: number;
	name: string;
	/** The user's personal account — the connect flow's default selection. */
	personal?: boolean;
	role?: string;
	/** Doubles as the WebDAV Basic-auth username (decorative; Overview §6.0). */
	slug: string;
};

/**
 * The bootstrap: everything `GET /me` tells us about a token — who it belongs
 * to, what it may do, and which accounts it unlocks. Fetched once per connect
 * and once per startup re-auth (Overview §6.3); never persisted whole.
 */
export type FactorinBootstrap = {
	accounts: Array<FactorinAccount>;
	/**
	 * Server-driven settings (max file size, sync cadence, rate limits) the connect
	 * flow overlays onto the store. Every field optional — omitted ones fall back to
	 * {@link FactorinServerConfig}'s home in `../config`. `{}` on an older deploy.
	 */
	config: FactorinServerConfig;
	email?: string;
	id: number;
	name: string;
	token: { permissions: FactorinPermissions };
};

/**
 * How a run treats the content it is pointed at (Overview document §8.2a):
 * `inline` rewrites in place, `sequence` runs a multi-step prompt chain, `task`
 * dispatches the note as an agent task.
 */
export type FactorinWorkflowMode = 'inline' | 'sequence' | 'task';

/**
 * Where a run's result lands: a new version of the content item, or a
 * point-in-time `Snapshot` beside it.
 */
export type FactorinWorkflowOutputType = 'ContentVersion' | 'Snapshot';

/**
 * The run lifecycle: `pending → running → (waiting) → completed | failed |
 * stopped`. The last three are terminal — the only states the poller stops on.
 */
export type FactorinWorkflowStatus =
	| 'completed'
	| 'failed'
	| 'pending'
	| 'running'
	| 'stopped'
	| 'waiting';

/**
 * Everything `POST /workflows` needs. The server resolves `contentPath` itself
 * at dispatch time, so there is no id to look up first — and no rename race
 * between a lookup and the POST.
 */
export type FactorinWorkflowTrigger = {
	/** From `moduleSettings.accountSlug`. */
	accountSlug: string;
	/**
	 * The active file's vault-relative path, sent **as-is**: the vault root is
	 * the account's Drive root (Overview §7), so no prefix or leading slash.
	 */
	contentPath: string;
	inputs?: Record<string, unknown>;
	mode: FactorinWorkflowMode;
	outputType: FactorinWorkflowOutputType;
	/** A prompt note to run the content through, itself path-addressed. */
	promptContentPath?: string;
};

/** One artefact a finished run produced, addressed both ways like the run itself. */
export type FactorinWorkflowOutput = {
	contentItemId: number;
	contentPath: string;
	id: number;
	/** The server's class name for the artefact, e.g. `ContentVersion`. */
	type: string;
};

/**
 * A run as `GET /workflows/:id` reports it. It carries **both** the server-minted
 * `contentItemId` and the `contentPath`, so the plugin can map a run back to a
 * vault file without keeping an id table of its own.
 */
export type FactorinWorkflowRun = {
	completedAt?: string;
	contentItemId?: number;
	contentPath?: string;
	friendlyName: string;
	/** Server-minted; once created, runs are keyed by this and never by path. */
	id: string;
	outputs: Array<FactorinWorkflowOutput>;
	startedAt?: string;
	status: FactorinWorkflowStatus;
};

/**
 * The 202 from `POST /workflows` — id, status and name only. Everything else
 * (outputs, timestamps) arrives by polling `GET /workflows/:id`.
 */
export type FactorinWorkflowStarted = {
	friendlyName: string;
	id: string;
	status: FactorinWorkflowStatus;
};
