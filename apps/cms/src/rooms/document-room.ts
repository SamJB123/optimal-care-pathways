/**
 * DocumentRoom — one Durable Object per document (a pathway or a core document),
 * hosting one live body per section. The app-kit DocRoom template supplies the
 * mechanism (collections, row-coupled yjs bodies, tiered facets, presence); this class
 * supplies the policy and the bridge to D1.
 *
 * D1 IS THE TRUTH. A section's resting body is `sections.body_json`. This room:
 *   - materialises a section on first open from its D1 row (`materializeDoc`), so a
 *     brand-new room, a purged one or a migrated one rebuilds itself from D1;
 *   - folds every debounced body change back into the D1 row (`onBodyChanged`) and
 *     announces it on the document's sections topic;
 *   - yields to the row when it moved behind the room's back: a fold that finds the
 *     row's `updated_at`, or what the row holds, other than this room last wrote or
 *     hydrated re-hydrates the live doc FROM the row instead of writing over it (a
 *     reseed, a migration, an admin door — anything that writes D1 without the room).
 *     The replacement is an ordinary edit, so every editor with the section open moves
 *     to the row's body with the room. Every open of a section the room already holds
 *     folds first (`onDocOpened`), so an editor never opens a live body the row has
 *     since replaced;
 *   - never creates sections: the outline (D1) does, through the worker's doors.
 *
 * ROLES come from the auth worker live, keyed by the document's organisation: a
 * viewer reads, a drafter or above edits. Nothing durable about roles lives here.
 */

import { DocRoom, type DocRow, type DocTier, type UserProfiles } from '@aicolab/app-kit/doc-room'
import { and, eq } from 'drizzle-orm'
import {
	hasLayers,
	layeredBody,
	layersOf,
	overlay,
	ownWords,
	parseLayers,
} from '#/content/layers.ts'
import { publishAsFor, publishableHash } from '#/content/publish.ts'
import { emptyBody, type JsonNode } from '#/content/schema.ts'
import { bodyFromRoot, hydrateRoot, replaceRoot } from '#/content/yjs.ts'
import { db, schema } from '#/db/index.ts'
import { publishDocumentRows, publishSectionRows } from '#/lib/live-publish.ts'
import { type Role, tierForRole } from '#/lib/roles.ts'
import { documentRoleOf } from '#/server/access.ts'
import { restingBodiesOf } from '#/server/bodies.ts'
import { reindex } from '#/server/search-index.ts'

type SectionRow = typeof schema.sections.$inferSelect

const ROOM_PREFIX = 'document:'

export const documentRoomName = (documentId: string) => `${ROOM_PREFIX}${documentId}`

/** What a row holds for its live body (the body, or a shared section's layers), as a
 *  hash: what the room compares to know whether the row moved behind it. */
async function printOf(held: unknown): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify(held ?? null))
	const digest = await crypto.subtle.digest('SHA-256', bytes)
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** What the room needs of its document: who works on it, and how its bodies publish. */
interface HostedDocument {
	orgId: string
	subject: string
	kind: 'core' | 'pathway'
}

export class DocumentRoom extends DocRoom {
	#documentId: string | null = null
	#document: Promise<HostedDocument> | null = null

	constructor(state: DurableObjectState, env: Cloudflare.Env) {
		super(state, env)
		// The atlas mirror follows the roster from the moment room-service has reconciled
		// it for this incarnation: announced once then, and on every change after. Not a
		// field initialiser: subscribing to a collection starts its sync, and starting the
		// roster's load ahead of the room's own start made reconcile run against an empty
		// roster. Not the join/leave hook: reconcile deletes stale rows straight on the
		// collection, and the hook alone left the mirror naming people who had left while
		// the room was away.
		void this.online.ready.then(() => {
			this.collections.online.subscribeChanges(() => this.#scheduleAnnouncement())
			this.#scheduleAnnouncement()
		})
	}

	/** The document this room hosts, from the room's own name. */
	documentId(): string {
		if (this.#documentId) return this.#documentId
		const name = this.ctx.id.name
		if (!name?.startsWith(ROOM_PREFIX))
			throw new Error(`[document-room] unexpected room name: ${name ?? '<unnamed>'}`)
		this.#documentId = name.slice(ROOM_PREFIX.length)
		return this.#documentId
	}

	/** The document this room hosts: its organisation, subject and kind. Memoised: none of
	 *  them changes under a live room (a finalised import's organisation is set before any
	 *  member can open it). */
	#hosted(): Promise<HostedDocument> {
		this.#document ??= (async () => {
			const row = (
				await db(this.env.DB)
					.select({
						orgId: schema.documents.orgId,
						subject: schema.documents.subject,
						kind: schema.documents.kind,
					})
					.from(schema.documents)
					.where(eq(schema.documents.id, this.documentId()))
					.limit(1)
			)[0]
			if (!row) throw new Error('[document-room] document not found')
			return row
		})()
		return this.#document
	}

	/** The one access rule (access.ts): the user's role on this document's organisation,
	 *  else a reviewer when they belong to the central organisation. */
	async roleFor(userId: string): Promise<Role | null> {
		return documentRoleOf(this.env.AUTH, db(this.env.DB), userId, (await this.#hosted()).orgId)
	}

	// ---- the seams ----------------------------------------------------------

	async tierFor(userId: string): Promise<DocTier | null> {
		return tierForRole(await this.roleFor(userId))
	}

	async profilesFor(userIds: string[]): Promise<UserProfiles> {
		return this.env.AUTH.getUsersByIds(userIds)
	}

	/** Renaming a section is an outline action (D1), never a room action. */
	protected override async canManageDoc(): Promise<boolean> {
		return false
	}

	/** Sections are created by the outline, in D1, never by the room. */
	override async addDoc(): Promise<string> {
		throw new Error('sections are created from the outline')
	}

	/** First open of a section in this room: its D1 row becomes the room's doc row and
	 *  its resting body becomes the live yjs doc. An OWNED section's body is its own; a
	 *  pathway's SHARED section is edited as core's body with the pathway's layers over it,
	 *  every block marked with its layer (decision 161), so the editor locks core's blocks
	 *  and offers the moves. A shared section of a core document has no body here. */
	override async materializeDoc(sectionId: string): Promise<DocRow | null> {
		const row = await this.#row(sectionId)
		if (!row) return null
		const body = await this.#editable(row)
		if (!body) return null
		const inserted = await this.insertDoc({
			id: row.id,
			title: row.title ?? row.address,
			authorId: row.updatedBy ?? 'template',
			authorName: '',
			preview: '',
			createdAt: Date.now(),
			bodyUpdatedAt: 0,
		})
		await this.hydrateBody(row.id, (root) => hydrateRoot(root, body))
		await this.#rememberRow(row.id, row.updatedAt, this.#held(row, row.ownership !== 'owned'))
		return inserted
	}

	/** What a row holds for its live body: an owned section, the body itself; a pathway's
	 *  shared section, only its layers (decision 161). */
	#held(row: SectionRow, layered: boolean): unknown {
		return layered ? (row.layersJson ?? null) : row.bodyJson
	}

	async #row(sectionId: string) {
		return (
			await db(this.env.DB)
				.select()
				.from(schema.sections)
				.where(
					and(eq(schema.sections.id, sectionId), eq(schema.sections.documentId, this.documentId())),
				)
				.limit(1)
		)[0]
	}

	/** Core's body a pathway's shared section is laid over: as published, else its draft. */
	async #coreOf(row: SectionRow): Promise<JsonNode | null> {
		return (await restingBodiesOf(db(this.env.DB), [row]))[row.id]?.core ?? null
	}

	/** Whether a row is a pathway's section laid over core (rather than its own body). */
	async #layered(row: SectionRow): Promise<boolean> {
		return (
			row.ownership === 'shared' && !!row.coreSectionId && (await this.#hosted()).kind === 'pathway'
		)
	}

	/** The body the editor opens for a row: its own, or core with its layers, marked. */
	async #editable(row: SectionRow): Promise<JsonNode | null> {
		if (row.ownership === 'owned') return row.bodyJson ?? emptyBody()
		if (!(await this.#layered(row))) return null
		// Without core's body there is nothing to lay the pathway over: not live.
		const core = await this.#coreOf(row)
		return core ? overlay(core, parseLayers(row.layersJson), 'edit').body : null
	}

	/** A section the room already holds is opened: reconcile with its row first, so a
	 *  row rewritten behind the room (a reseed) is what the editor opens. */
	override async onDocOpened(sectionId: string): Promise<void> {
		await this.#fold(sectionId, Date.now())
	}

	/**
	 * The row as this room last saw it — after hydrating from the row or writing it: its
	 * `updated_at`, and a hash of what it held. A fold that finds either moved knows D1 moved
	 * without the room (a reseed, a migration, an admin door) and yields to it. The hash
	 * catches a writer that rewrites the row without moving its clock: the legacy seed wrote
	 * no `updated_at` at all (5 Nov), so a room holding one of its sections saw 0 before and
	 * after a reseed and wrote its old body back over it. Kept in the room's own storage,
	 * beside the collections, so it survives eviction with the live body. A room from before
	 * the hash has none yet; it is judged by its clock until its next remember.
	 */
	#rowClockKey(sectionId: string): string {
		return `row-clock:${sectionId}`
	}

	#rowPrintKey(sectionId: string): string {
		return `row-print:${sectionId}`
	}

	async #rowSeen(sectionId: string): Promise<{ at: number | null; print: string | null }> {
		const [at, print] = await Promise.all([
			this.ctx.storage.get<number>(this.#rowClockKey(sectionId)),
			this.ctx.storage.get<string>(this.#rowPrintKey(sectionId)),
		])
		return { at: at ?? null, print: print ?? null }
	}

	async #rememberRow(
		sectionId: string,
		at: Date | number | null | undefined,
		held: unknown,
	): Promise<void> {
		const ms = at instanceof Date ? at.getTime() : (at ?? 0)
		await this.ctx.storage.put({
			[this.#rowClockKey(sectionId)]: ms,
			[this.#rowPrintKey(sectionId)]: await printOf(held),
		})
	}

	/** The fold: the live body, as JSON, into the section's D1 row; then the announcement. */
	protected override async onBodyChanged(row: DocRow): Promise<void> {
		await this.foldSection(row.id, row.bodyUpdatedAt || Date.now())
	}

	/**
	 * Write the live body into the row ONLY when its JSON differs from what the row holds.
	 * A body is "touched" without changing — the editor's binding on mount, a snapshot's
	 * pre-fold, a reconnect's re-handshake — and none of those is an edit. The row's
	 * `updated_at` is the section's per-section last-updated, which the published API
	 * serves and Cancer Council keys its display on, so it moves only on content.
	 */
	async #fold(sectionId: string, at: number): Promise<JsonNode> {
		const body = await this.readBody(sectionId, (root) => bodyFromRoot(root))
		const where = and(
			eq(schema.sections.id, sectionId),
			eq(schema.sections.documentId, this.documentId()),
		)
		const current = await this.#row(sectionId)
		if (!current) return body
		const rowAt = current.updatedAt?.getTime() ?? 0
		const seen = await this.#rowSeen(sectionId)
		// What the row holds for this body: an owned section, the body itself; a pathway's
		// shared section, only its layers, read from the body against core (decision 161).
		const layered = await this.#layered(current)
		const core = layered ? await this.#coreOf(current) : null
		const layers = layered && core ? layersOf(body, core, parseLayers(current.layersJson)) : null
		const stored = layered ? (hasLayers(layers) ? layers : null) : body
		const held = this.#held(current, layered)
		const heldPrint = await printOf(held)
		if (JSON.stringify(held) === JSON.stringify(stored)) {
			if (seen.at !== rowAt || seen.print !== heldPrint)
				await this.#rememberRow(sectionId, rowAt, held)
			return body
		}
		// The row is not as this room last saw it — another time, or other contents (or the
		// room never noted it, for a body materialised before this rule): D1 moved without
		// the room, and D1 is the truth. The live doc takes the row's body, and every open
		// editor with it (the replacement is an edit like any other); the projection this
		// causes folds again, finds the bodies equal, and writes nothing.
		if (
			seen.at === null ||
			rowAt !== seen.at ||
			(seen.print !== null && seen.print !== heldPrint)
		) {
			const resting = (await this.#editable(current)) ?? emptyBody()
			await this.hydrateBody(sectionId, (root) => replaceRoot(root, resting))
			await this.#rememberRow(sectionId, rowAt, held)
			return this.readBody(sectionId, (root) => bodyFromRoot(root))
		}
		const hosted = await this.#hosted()
		const publishable = layered && layers && core ? layeredBody(core, layers) : body
		const updated = await db(this.env.DB)
			.update(schema.sections)
			.set({
				...(layered
					? { layersJson: layers && hasLayers(layers) ? layers : null }
					: { bodyJson: body }),
				draftHash: await publishableHash(publishable, hosted.subject, publishAsFor(hosted.kind)),
				updatedAt: new Date(at),
			})
			.where(where)
			.returning()
		const written = updated[0]
		await this.#rememberRow(
			sectionId,
			written?.updatedAt ?? at,
			written ? this.#held(written, layered) : stored,
		)
		if (updated.length > 0) {
			void publishSectionRows(this.documentId(), updated)
			// Search holds the words the section holds itself: for a shared section, what the
			// pathway wrote into it (core's are found through core's section).
			await reindex(
				db(this.env.DB),
				updated.map((row) => ({
					...row,
					body: layered ? ownWords(layers) : (row.bodyJson ?? null),
				})),
			)
		}
		return body
	}

	// ---- who is here, for the atlas ------------------------------------------------------

	#presenceTimer: ReturnType<typeof setTimeout> | null = null

	/** The roster moved: after it settles, the document row says who has it open, so the
	 *  atlas can mark a pathway someone is working in without joining its room. */
	#scheduleAnnouncement(): void {
		if (this.#presenceTimer) clearTimeout(this.#presenceTimer)
		this.#presenceTimer = setTimeout(() => {
			this.#presenceTimer = null
			void this.#announcePresence().catch((error) =>
				console.error(
					'[document-room] presence announcement failed:',
					error instanceof Error ? error.message : error,
				),
			)
		}, 1500)
	}

	/** Who has the document open: the roster rows with a place. A row without one is a
	 *  member whose session outlives the page they left (the client is page-lifetime), and
	 *  that is not "open now" — the place is presence, as in the hive. */
	async #announcePresence(): Promise<void> {
		const ids = this.collections.online.toArray
			.filter((row) => row.place !== null)
			.map((row) => row.userId)
		const people = await this.env.AUTH.getUsersByIds(ids)
		const present = ids.map((id) => ({ id, name: people[id]?.name ?? '' }))
		const updated = await db(this.env.DB)
			.update(schema.documents)
			.set({ present })
			.where(eq(schema.documents.id, this.documentId()))
			.returning()
		void publishDocumentRows(updated)
	}

	// ---- native workerd-RPC doors (`await this.ready` is load-bearing) --------------------

	/** Fold one section's live body into D1 NOW, ahead of the debounce, and return it.
	 *  A snapshot (review, publish) calls this so it reads the body as it is, not as it
	 *  was a few seconds ago. A section the room has never opened is returned from D1. */
	async foldSection(sectionId: string, at = Date.now()): Promise<JsonNode | null> {
		await this.ready
		if (!this.collections.docs.has(sectionId)) {
			const row = (
				await db(this.env.DB)
					.select({ bodyJson: schema.sections.bodyJson })
					.from(schema.sections)
					.where(
						and(
							eq(schema.sections.id, sectionId),
							eq(schema.sections.documentId, this.documentId()),
						),
					)
					.limit(1)
			)[0]
			return row?.bodyJson ?? null
		}
		return this.#fold(sectionId, at)
	}

	/** Fold every section this room has live. Returns how many. */
	async foldAll(): Promise<number> {
		await this.ready
		const ids = this.collections.docs.toArray.map((row) => row.id)
		for (const id of ids) await this.#fold(id, Date.now())
		return ids.length
	}
}

export type { DocRoomCapability } from '@aicolab/app-kit/doc-room'
