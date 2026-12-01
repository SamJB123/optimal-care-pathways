/**
 * The review and publish lifecycle (decisions 95–99, 107–121), as plain functions over
 * the content database and the worker's bindings so the workerd tests exercise them
 * directly; `lifecycle-fns.ts` wraps them as server functions with the caller's identity.
 *
 * THE MODEL. A document always has one DRAFT version whose content is the live
 * `sections` rows; publishing freezes those (resolved, rendered) into `version_sections`,
 * marks the draft published, archives the incumbent and opens the next draft. A review
 * is of the draft and covers the sections whose RESOLVED body differs from the published
 * version; it pins each such section's body hash, and its decision is the roll-up of the
 * sections' (the `review_state` view). Publishing requires the latest review approved
 * with every pinned hash still matching, no blocking placeholder, and — for a pathway —
 * a published core. Review cycles ARE publish cycles: the diff and the change set are
 * always against the published version, never against an earlier review.
 *
 * SHARED CONTENT IS READ, NEVER COPIED. A pathway's shared section resolves to the core
 * section's PUBLISHED body (its draft while the core has never published, so authors can
 * see something); citations name reference rows by id wherever they live.
 */

import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { principleAddresses } from '#/api/principle-addresses.ts'
import { printedSections, printedSourceOf, printedVersionId } from '#/api/printed.ts'
import { cacheTagFor, PUBLISHED_CACHE_TAG } from '#/api/published.ts'
import { blockTargets, refsIn, withBlockRefs } from '#/content/block-refs.ts'
import { type AuthoredChange, changeAuthors, type LayeredSide } from '#/content/change-authors.ts'
import {
	citationNumbers,
	citedBody,
	type DerivedView,
	openChoicesIn,
	openGuidanceIn,
	sectionLabels,
	snapshotCopyIn,
	snapshotFingerprint,
	timeframeRows,
	walkNodes,
} from '#/content/derived.ts'
import { type AnnotatedBody, annotateChanges, bodyHash } from '#/content/diff.ts'
import {
	acknowledged,
	hasLayers,
	type LayerReport,
	layeredBody,
	layerReportOf,
	parseLayers,
	wholeCopy,
} from '#/content/layers.ts'
import { bodyToMarkdown } from '#/content/markdown.ts'
import { parseNotes, parseTicks, type SectionNote, withTicks } from '#/content/notes.ts'
import {
	blockingPlaceholders,
	publishAsFor,
	publishableHash,
	publishBody,
} from '#/content/publish.ts'
import { canOverridePublishCheck, PUBLISH_OVERRIDE_REASON_MAX } from '#/content/publish-override.ts'
import { type JsonNode, withoutIdentity } from '#/content/schema.ts'
import { blockIdsIn, brokenLinks, linkedBlocks } from '#/content/typed-links.ts'
import type { Db } from '#/db/index.ts'
import { inGroups, schema } from '#/db/index.ts'
import type { ReviewChange } from '#/db/schema.ts'
import type { Audience } from '#/ingest/legends.ts'
import { publishDocumentRows, publishSectionRows } from '#/lib/live-publish.ts'
import { outlineOrder } from '#/lib/outline.ts'
import type { PrintedEdition } from '#/lib/printed-edition.ts'
import { OCP_NAMESPACE, ROLE_LADDER, type Role } from '#/lib/roles.ts'
import { documentRoomName } from '#/rooms/document-room.ts'
import { glossaryView } from '#/template/glossary.ts'
import { drawGuide } from '#/template/guide-drawn.ts'
import { blockStates, decidedSlots, ownBlocks, withoutBlocks } from '#/update/review-state.ts'
import { documentRole, type MembershipAuth } from './access.ts'
import { restingBodiesOf } from './bodies.ts'
import { citationView } from './citation-style.ts'
import { printedEditionOf } from './printed-editions.ts'
import { indexPublishedVersion } from './search-index.ts'

type DocumentRow = typeof schema.documents.$inferSelect
type SectionRow = typeof schema.sections.$inferSelect
type VersionRow = typeof schema.versions.$inferSelect
export type ReviewStateRow = typeof schema.reviewState.$inferSelect
export type CommentRow = typeof schema.comments.$inferSelect

/** What the lifecycle needs from the worker: the database, the auth service for roles and
 *  mail, and the document rooms to fold live bodies before a snapshot. */
export interface Lifecycle {
	d: Db
	auth: MembershipAuth & {
		getUserById(userId: string): Promise<{ id: string; name: string; email: string } | null>
		listOrgMembers(
			organizationId: string,
			namespace?: string,
		): Promise<{ userId: string; role: string; name: string; email: string }[]>
		sendNotification(mail: { to: string[]; subject: string; text: string }): Promise<unknown>
	}
	rooms: {
		get(id: DurableObjectId): { foldAll(): Promise<number> }
		idFromName(name: string): DurableObjectId
	}
	/** The central organisation's id (the publisher); null before bootstrap. */
	centralOrgId(): Promise<string | null>
	/** Where the site lives, for links in mail. */
	origin: string
	/** A body as published HTML (decision 97): the site's own renderer, run to a string.
	 *  Injected so this module stays free of the view layer and the runtime tests can
	 *  run it without compiling Solid. */
	renderHtml(body: JsonNode, derived: DerivedView, notes?: readonly SectionNote[]): string
	/** Drop cached responses carrying these tags (the document's PDF, decision 126);
	 *  best-effort, after the publish has committed. */
	purge?(tags: string[]): Promise<void>
}

export class LifecycleRefusal extends Error {}

/** A declaration, not an arrow: only so does a call narrow what follows it (`if (!row)
 *  refuse(…)` leaves `row` defined). */
export function refuse(message: string): never {
	throw new LifecycleRefusal(message)
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

/** The one access rule (access.ts), with the lifecycle's own central-organisation source. */
export async function roleOn(
	lc: Lifecycle,
	userId: string,
	document: DocumentRow,
): Promise<Role | null> {
	return documentRole(lc.auth, userId, document.orgId, await lc.centralOrgId())
}

const atLeast = (role: Role | null, floor: Role): boolean =>
	role !== null && ROLE_LADDER.indexOf(role) >= ROLE_LADDER.indexOf(floor)

export async function requireRole(
	lc: Lifecycle,
	userId: string,
	document: DocumentRow,
	floor: Role,
	what: string,
): Promise<Role> {
	const role = await roleOn(lc, userId, document)
	if (role === null || !atLeast(role, floor))
		refuse(`Only a ${floor === 'member' ? 'drafter' : 'reviewer'} or above may ${what}.`)
	return role
}

async function requireCentral(lc: Lifecycle, userId: string, what: string): Promise<string> {
	const central = await lc.centralOrgId()
	if (!central) refuse('The central organisation has not been set up yet.')
	const membership = await lc.auth.getOrgMembershipById(userId, central, OCP_NAMESPACE)
	if (!membership) refuse(`Only members of the central organisation may ${what}.`)
	return central
}

export async function documentOf(lc: Lifecycle, documentId: string): Promise<DocumentRow> {
	const row = (
		await lc.d.select().from(schema.documents).where(eq(schema.documents.id, documentId)).limit(1)
	)[0]
	if (!row) refuse('Document not found.')
	return row
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

/** The document's draft version, opened now if it has none (a seeded core document, a
 *  document created before versions existed). */
export async function ensureDraft(
	lc: Lifecycle,
	documentId: string,
	userId: string,
): Promise<VersionRow> {
	const existing = (
		await lc.d
			.select()
			.from(schema.versions)
			.where(and(eq(schema.versions.documentId, documentId), eq(schema.versions.status, 'draft')))
			.limit(1)
	)[0]
	if (existing) return existing
	const latest = (
		await lc.d
			.select({ versionNo: schema.versions.versionNo })
			.from(schema.versions)
			.where(eq(schema.versions.documentId, documentId))
			.orderBy(desc(schema.versions.versionNo))
			.limit(1)
	)[0]
	const inserted = await lc.d
		.insert(schema.versions)
		.values({
			id: crypto.randomUUID(),
			documentId,
			status: 'draft',
			versionNo: (latest?.versionNo ?? 0) + 1,
			createdBy: userId,
		})
		.returning()
	const row = inserted[0]
	if (!row) refuse('Could not open a draft version.')
	return row
}

/** The document's published version, or null. */
export async function publishedVersion(lc: Lifecycle, documentId: string) {
	return (
		(
			await lc.d
				.select()
				.from(schema.publishedVersions)
				.where(eq(schema.publishedVersions.documentId, documentId))
				.limit(1)
		)[0] ?? null
	)
}

/** Section id → body as published, for the document's published version. */
async function publishedBodies(
	lc: Lifecycle,
	documentId: string,
): Promise<Map<string, JsonNode | null>> {
	const rows = await lc.d
		.select({
			sectionId: schema.publishedSections.sectionId,
			bodyJson: schema.publishedSections.bodyJson,
		})
		.from(schema.publishedSections)
		.where(eq(schema.publishedSections.documentId, documentId))
	return new Map(rows.map((r) => [r.sectionId, r.bodyJson ?? null]))
}

// ---------------------------------------------------------------------------
// Resolving bodies
// ---------------------------------------------------------------------------

export interface ResolvedSection {
	row: SectionRow
	/** The body this section renders: its own, or its core section's. */
	body: JsonNode | null
	/** Its notes (decision 177): its own, or its core section's, as the body. */
	notes: SectionNote[]
	/** The body as it would publish (guidance stripped, subject filled): what "changed
	 *  since the published version", a review's pin and the diff are all measured on, so
	 *  ticking guidance done or filling the subject is never a change to review. */
	publishable: JsonNode | null
	/** For a shared section: whether the core body is the core's published one or, the
	 *  core never having published, its draft. */
	coreSource: 'published' | 'draft' | null
	/** For a shared section: core's body its layers are laid over (as `coreSource` says);
	 *  null otherwise. What tells a change core's from the pathway's (L-4). */
	core: JsonNode | null
}

/**
 * Every section of a document with its resolved body. A shared section takes the core
 * section's body as PUBLISHED (decision 98); while the core has never published it takes
 * the core's draft, flagged, so a pathway can be authored against a core still in work.
 */
export async function resolveSections(
	lc: Lifecycle,
	documentId: string,
): Promise<ResolvedSection[]> {
	const document = await documentOf(lc, documentId)
	const rows = await lc.d
		.select()
		.from(schema.sections)
		.where(eq(schema.sections.documentId, documentId))
	const coreIds = rows.flatMap((r) =>
		r.ownership === 'shared' && r.coreSectionId ? [r.coreSectionId] : [],
	)
	const cores = new Map<
		string,
		{ body: JsonNode | null; notes: SectionNote[]; source: 'published' | 'draft' }
	>()
	if (coreIds.length > 0) {
		const published = await inGroups(coreIds, (group) =>
			lc.d
				.select({
					sectionId: schema.publishedSections.sectionId,
					bodyJson: schema.publishedSections.bodyJson,
					notesJson: schema.publishedSections.notesJson,
				})
				.from(schema.publishedSections)
				.where(inArray(schema.publishedSections.sectionId, group)),
		)
		for (const p of published)
			cores.set(p.sectionId, {
				body: p.bodyJson ?? null,
				notes: parseNotes(p.notesJson),
				source: 'published',
			})
		const missing = coreIds.filter((id) => !cores.has(id))
		if (missing.length > 0) {
			const drafts = await inGroups(missing, (group) =>
				lc.d
					.select({
						id: schema.sections.id,
						bodyJson: schema.sections.bodyJson,
						notesJson: schema.sections.notesJson,
					})
					.from(schema.sections)
					.where(inArray(schema.sections.id, group)),
			)
			for (const c of drafts)
				cores.set(c.id, {
					body: c.bodyJson ?? null,
					notes: parseNotes(c.notesJson),
					source: 'draft',
				})
		}
	}
	// A slot decided "Nothing to add" or deferred to the next review does not publish (V-2).
	const decided = await decidedSlots(lc.d, documentId)
	const ordered = outlineOrder(rows).map((row) => {
		const shared =
			row.ownership === 'shared' && row.coreSectionId ? cores.get(row.coreSectionId) : undefined
		// A shared section: core's body with this pathway's layers over it (decision 161).
		const body =
			row.ownership === 'shared' && row.coreSectionId
				? layeredBody(shared?.body ?? null, row.layersJson)
				: (row.bodyJson ?? null)
		return { row, shared, body }
	})
	// A pathway's guide draws its timeframes and key definitions from the pathway (Q-2,
	// decision 168): a guide box it has not written reads as its own timeframe.
	if (document.kind === 'pathway') {
		const drawn = drawGuide(
			document.audience,
			ordered.map(({ row, body }) => ({ address: row.address, body })),
		)
		ordered.forEach((entry, i) => {
			entry.body = drawn[i] ?? entry.body
		})
	}
	// A block the document shows by reference in another of its sections reads as that block
	// there (L-8): its words, wherever the block's are.
	const targets = blockTargets(
		ordered.map(({ row, body }) => ({
			address: row.address,
			title: row.title,
			own: ownBlocks(row, body),
		})),
		new Set(ordered.flatMap(({ body }) => refsIn(body))),
	)
	return ordered.map(({ row, shared, body: raw }) => {
		const body = withBlockRefs(raw, targets)
		return {
			row,
			body,
			notes:
				row.ownership === 'shared' && row.coreSectionId
					? withTicks(shared?.notes ?? [], parseTicks(row.ticksJson))
					: parseNotes(row.notesJson),
			publishable: publishBody(
				withoutBlocks(body, decided.get(row.id) ?? new Set()),
				document.subject,
				publishAsFor(document.kind),
			),
			coreSource:
				row.ownership === 'shared' && row.coreSectionId ? (shared?.source ?? 'draft') : null,
			core: row.ownership === 'shared' && row.coreSectionId ? (shared?.body ?? null) : null,
		}
	})
}

export const live = (s: ResolvedSection): boolean => !s.row.hidden && !s.row.apparatus

/** The same content: a block's identity and provenance are not content (F-1). */
const sameBody = (a: JsonNode | null, b: JsonNode | null): boolean =>
	JSON.stringify(a ? withoutIdentity(a) : null) === JSON.stringify(b ? withoutIdentity(b) : null)

/** The live sections whose resolved body differs from the published version's. */
export async function changedSections(
	lc: Lifecycle,
	documentId: string,
): Promise<ResolvedSection[]> {
	return (await reviewableChanges(lc, documentId)).text
}

/** Section id → hidden, as the published version froze it; empty when never published. */
async function hiddenWhenPublished(
	lc: Lifecycle,
	documentId: string,
): Promise<Map<string, boolean>> {
	const published = await publishedVersion(lc, documentId)
	if (!published) return new Map()
	const frozen = await lc.d
		.select({ sectionId: schema.versionSections.sectionId, hidden: schema.versionSections.hidden })
		.from(schema.versionSections)
		.where(eq(schema.versionSections.versionId, published.versionId))
	return new Map(frozen.map((f) => [f.sectionId, f.hidden]))
}

/** A hidden section that stands for its subtree: hidden, and its parent is not. */
const topHidden = <T extends { hidden: boolean; parentId: string | null }>(
	row: T,
	byId: Map<string, T>,
): boolean => row.hidden && !(row.parentId !== null && byId.get(row.parentId)?.hidden)

/**
 * What a review decides and a publish carries, against the published version: the TEXT
 * changes (live sections whose resolved body differs) and the REMOVALS (sections hidden
 * since, each the top of its hidden subtree). A draft that only hides sections is still
 * a change to review and publish.
 */
export async function reviewableChanges(
	lc: Lifecycle,
	documentId: string,
): Promise<{
	text: ResolvedSection[]
	removals: ResolvedSection[]
	/** Both, in reading order. */
	all: { section: ResolvedSection; change: ReviewChange }[]
}> {
	const [resolved, published, before] = await Promise.all([
		resolveSections(lc, documentId),
		publishedBodies(lc, documentId),
		hiddenWhenPublished(lc, documentId),
	])
	const byId = new Map(resolved.map((s) => [s.row.id, s.row]))
	const all = resolved.flatMap((s): { section: ResolvedSection; change: ReviewChange }[] =>
		live(s) && !sameBody(s.publishable, published.get(s.row.id) ?? null)
			? [{ section: s, change: 'text' }]
			: !s.row.apparatus && topHidden(s.row, byId) && before.get(s.row.id) !== true
				? [{ section: s, change: 'removal' }]
				: [],
	)
	return {
		text: all.filter((c) => c.change === 'text').map((c) => c.section),
		removals: all.filter((c) => c.change === 'removal').map((c) => c.section),
		all,
	}
}

/** Fold every live body of the document's room into D1 before reading the draft. */
export async function foldRoom(lc: Lifecycle, documentId: string): Promise<void> {
	await lc.rooms.get(lc.rooms.idFromName(documentRoomName(documentId))).foldAll()
}

// ---------------------------------------------------------------------------
// Events and mail
// ---------------------------------------------------------------------------

export async function record(
	lc: Lifecycle,
	documentId: string,
	kind: string,
	actorId: string,
	detail: Record<string, unknown> = {},
): Promise<void> {
	const actor = await lc.auth.getUserById(actorId)
	await lc.d.insert(schema.events).values({
		id: crypto.randomUUID(),
		documentId,
		kind,
		actorId,
		actorName: actor?.name ?? actorId,
		detail,
	})
}

/** Members of the document's organisation at or above a role, as mail recipients. */
async function recipients(lc: Lifecycle, document: DocumentRow, floor: Role): Promise<string[]> {
	const members = await lc.auth.listOrgMembers(document.orgId, OCP_NAMESPACE)
	return members
		.filter((m) => atLeast(ROLE_LADDER.find((r) => r === m.role) ?? null, floor))
		.map((m) => m.email)
}

/** Best-effort: a notification never fails the action it reports. */
async function notify(lc: Lifecycle, to: string[], subject: string, text: string): Promise<void> {
	try {
		await lc.auth.sendNotification({ to, subject, text })
	} catch (error) {
		console.error(
			'[lifecycle] notification failed:',
			error instanceof Error ? error.message : error,
		)
	}
}

const documentLink = (lc: Lifecycle, documentId: string) => `${lc.origin}/d/${documentId}`

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

/** The latest review of the document's draft, with its derived state; null when none. */
export async function currentReview(
	lc: Lifecycle,
	documentId: string,
	draftId: string,
): Promise<ReviewStateRow | null> {
	const rows = await lc.d
		.select()
		.from(schema.reviewState)
		.where(
			and(eq(schema.reviewState.documentId, documentId), eq(schema.reviewState.versionId, draftId)),
		)
		.orderBy(desc(schema.reviewState.requestedAt))
		.limit(1)
	return rows[0] ?? null
}

/**
 * A drafter asks for review (decision 111): the live bodies are folded, the sections that
 * changed since the published version are pinned by hash, reviewers are told. A request
 * while a review is open supersedes it (the latest review per draft counts).
 */
export async function requestReview(
	lc: Lifecycle,
	input: { documentId: string; userId: string; note: string | null },
): Promise<{ reviewId: string; sections: number; hidden: number; added: number }> {
	const document = await documentOf(lc, input.documentId)
	await requireRole(lc, input.userId, document, 'member', 'request a review')
	await foldRoom(lc, document.id)
	const draft = await ensureDraft(lc, document.id, input.userId)
	const { text, removals } = await reviewableChanges(lc, document.id)
	if (text.length + removals.length === 0)
		refuse('Nothing has changed since the published version.')
	// The template asks teams to report the sections they removed and the subheadings they
	// added when they submit for review: the request says so, in the reviewers' mail.
	const structure = await structureChanges(lc, document.id)
	const reviewId = crypto.randomUUID()
	const pin = async (s: ResolvedSection, change: ReviewChange) => ({
		reviewId,
		sectionId: s.row.id,
		change,
		bodyHash: await bodyHash(s.publishable),
	})
	const pins = await Promise.all([
		...text.map((s) => pin(s, 'text')),
		...removals.map((s) => pin(s, 'removal')),
	])
	await lc.d.batch([
		lc.d.insert(schema.reviews).values({
			id: reviewId,
			documentId: document.id,
			versionId: draft.id,
			requestedBy: input.userId,
			note: input.note,
		}),
		...chunk(pins, 25).map((group) => lc.d.insert(schema.reviewSections).values(group)),
	])
	await record(lc, document.id, 'review.requested', input.userId, {
		reviewId,
		sections: text.length,
		hidden: structure.hidden.length,
		added: structure.added.length,
	})
	const listed = (label: string, items: StructureItem[]) =>
		items.length > 0 ? `\n\n${label}: ${items.map(structureLabel).join('; ')}.` : ''
	const changedLine =
		text.length > 0
			? ` (${text.length} changed section${text.length === 1 ? '' : 's'})`
			: ' (sections removed only)'
	// What the pathway did inside shared sections (L-4): counted, with the sections whose
	// additions stand outside the template's places named, as likely template changes (163).
	const count = (f: (l: LayerReport) => number) => structure.layers.reduce((n, l) => n + f(l), 0)
	const outside = structure.layers.filter((l) => l.inserts.some((i) => !i.invited))
	const layersLine =
		structure.layers.length > 0
			? `\n\nIn sections shared with core: ${count((l) => l.omitted.length)} core block(s) left out, ${count((l) => l.copies.filter((c) => c.kind === 'copy').length)} own copy(ies), ${count((l) => l.copies.filter((c) => c.kind === 'fill').length)} slot(s) filled, ${count((l) => l.inserts.length)} addition(s).${outside.length > 0 ? ` Additions outside the template's places: ${outside.map(structureLabel).join('; ')}.` : ''}`
			: ''
	await notify(
		lc,
		await recipients(lc, document, 'admin'),
		`Review requested: ${document.title}`,
		`A review of "${document.title}" has been requested${changedLine}.${listed('Sections removed', structure.hidden)}${listed('Subheadings added', structure.added)}${layersLine}${input.note ? `\n\n${input.note}` : ''}\n\n${documentLink(lc, document.id)}`,
	)
	return {
		reviewId,
		sections: text.length,
		hidden: structure.hidden.length,
		added: structure.added.length,
	}
}

/** A section a structure report names. */
export interface StructureItem {
	sectionId: string
	address: string
	title: string | null
}

/** How the document's structure differs from its published version, as the template asks
 *  a team to report it: the sections hidden since (every hidden one, if it has never
 *  published) and the subheadings the team added since. */
export interface StructureReport {
	hidden: StructureItem[]
	added: StructureItem[]
	/** What this pathway did to the sections it shares with core, block by block (L-4,
	 *  decisions 161–163), in reading order: only sections with layers. */
	layers: (StructureItem & LayerReport)[]
}

/** A section as a report names it: its heading with its address, else its address. */
const structureLabel = (item: StructureItem): string =>
	item.title ? `${item.title} (${item.address})` : item.address

/** The document's structure report against its published version, in reading order. A
 *  hidden subtree is reported by its top section alone; apparatus is template
 *  scaffolding, never shown, so it is never reported. */
export async function structureChanges(
	lc: Lifecycle,
	documentId: string,
): Promise<StructureReport> {
	const rows = await lc.d
		.select({
			id: schema.sections.id,
			parentId: schema.sections.parentId,
			orderIndex: schema.sections.orderIndex,
			address: schema.sections.address,
			title: schema.sections.title,
			hidden: schema.sections.hidden,
			added: schema.sections.added,
			apparatus: schema.sections.apparatus,
			ownership: schema.sections.ownership,
			coreSectionId: schema.sections.coreSectionId,
			layersJson: schema.sections.layersJson,
		})
		.from(schema.sections)
		.where(eq(schema.sections.documentId, documentId))
	const before = await hiddenWhenPublished(lc, documentId)
	const byId = new Map(rows.map((r) => [r.id, r]))
	const item = (r: (typeof rows)[number]): StructureItem => ({
		sectionId: r.id,
		address: r.address,
		title: r.title,
	})
	const ordered = outlineOrder(rows).filter((r) => !r.apparatus)
	const layers: StructureReport['layers'] = []
	for (const r of ordered) {
		if (r.hidden || r.ownership !== 'shared' || !r.coreSectionId) continue
		const own = parseLayers(r.layersJson)
		if (!hasLayers(own)) continue
		const core = await coreBodyOf(lc, r.coreSectionId)
		if (!core) continue
		layers.push({
			...item(r),
			...layerReportOf(core, own, await coreNotesOf(lc, r.coreSectionId)),
		})
	}
	return {
		hidden: ordered.filter((r) => topHidden(r, byId) && before.get(r.id) !== true).map(item),
		added: ordered.filter((r) => r.added && !before.has(r.id)).map(item),
		layers,
	}
}

/** One section's decision by a reviewer (decision 95); the roll-up follows in the view. */
export async function decideSection(
	lc: Lifecycle,
	input: {
		reviewId: string
		sectionId: string
		decision: 'approved' | 'changes_requested'
		note: string | null
		userId: string
	},
): Promise<ReviewStateRow> {
	const review = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!review) refuse('Review not found.')
	if (review.superseded !== 0) refuse('A later review request has replaced this one.')
	const document = await documentOf(lc, review.documentId)
	await requireRole(lc, input.userId, document, 'admin', 'decide a review')
	const updated = await lc.d
		.update(schema.reviewSections)
		.set({
			decision: input.decision,
			note: input.note,
			decidedBy: input.userId,
			decidedAt: new Date(),
		})
		.where(
			and(
				eq(schema.reviewSections.reviewId, input.reviewId),
				eq(schema.reviewSections.sectionId, input.sectionId),
			),
		)
		.returning()
	if (updated.length === 0) refuse('That section is not part of this review.')
	const after = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!after) refuse('Review not found.')
	await reviewDecided(lc, document, review, after, input.userId)
	return after
}

/** A review that has just come to a decision: recorded, and its requester told. */
async function reviewDecided(
	lc: Lifecycle,
	document: DocumentRow,
	review: typeof schema.reviewState.$inferSelect,
	after: typeof schema.reviewState.$inferSelect,
	userId: string,
): Promise<void> {
	if (after.decision === null || review.decision !== null) return
	await record(lc, document.id, 'review.decided', userId, {
		reviewId: review.reviewId,
		decision: after.decision,
	})
	const requester = await lc.auth.getUserById(review.requestedBy)
	if (requester)
		await notify(
			lc,
			[requester.email],
			`Review ${after.decision === 'approved' ? 'approved' : 'needs changes'}: ${document.title}`,
			`The review of "${document.title}" is ${after.decision === 'approved' ? 'approved in full' : 'asking for changes'}.\n\n${documentLink(lc, document.id)}`,
		)
}

/** What "Approve as issued" records on each section it approves. */
export const AS_ISSUED_NOTE =
	'Approved as issued: the template’s own words, which no one has edited in the CMS.'

/**
 * Approve as issued: on a core document's review, every section still undecided that no person
 * has edited (its words the template's as seeded, its author 'template') approved in one step,
 * each noted so. A core's first edition is its template as Cancer Australia issued it, read
 * from the Word file and checked against it paragraph by paragraph (the round trip): there is
 * nothing in such a section for a reviewer to judge. A section someone edited keeps its own
 * review. The central team's (a core's admin) to do.
 */
export async function approveAsIssued(
	lc: Lifecycle,
	input: { reviewId: string; userId: string },
): Promise<{ approved: number; state: typeof schema.reviewState.$inferSelect }> {
	const review = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!review) refuse('Review not found.')
	if (review.superseded !== 0) refuse('A later review request has replaced this one.')
	const document = await documentOf(lc, review.documentId)
	if (document.kind !== 'core') refuse('Only a core document is approved as issued.')
	await requireRole(lc, input.userId, document, 'admin', 'decide a review')
	const untouched = await lc.d
		.select({ sectionId: schema.reviewSections.sectionId })
		.from(schema.reviewSections)
		.innerJoin(schema.sections, eq(schema.sections.id, schema.reviewSections.sectionId))
		.where(
			and(
				eq(schema.reviewSections.reviewId, input.reviewId),
				isNull(schema.reviewSections.decision),
				isNull(schema.sections.updatedBy),
			),
		)
	const ids = untouched.map((r) => r.sectionId)
	const now = new Date()
	await inGroups(ids, (group) =>
		lc.d
			.update(schema.reviewSections)
			.set({ decision: 'approved', note: AS_ISSUED_NOTE, decidedBy: input.userId, decidedAt: now })
			.where(
				and(
					eq(schema.reviewSections.reviewId, input.reviewId),
					inArray(schema.reviewSections.sectionId, group),
				),
			)
			.returning({ sectionId: schema.reviewSections.sectionId }),
	)
	const after = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!after) refuse('Review not found.')
	await reviewDecided(lc, document, review, after, input.userId)
	return { approved: ids.length, state: after }
}

/** What "Approve every undecided section" records on each section it approves. */
export const TOGETHER_NOTE = 'Approved together with every other undecided section, in one step.'

/**
 * Approve every undecided section of a review in one step (decision 199), each noted so: a
 * reviewer's own decision, as each section's is, taken once for all that are left. A section
 * already decided keeps its decision (one sent back stays sent back). A pathway's first
 * edition in the template is every section it has; a core's untouched sections have
 * "Approve as issued", which says why they need no reading.
 */
export async function approveUndecided(
	lc: Lifecycle,
	input: { reviewId: string; userId: string },
): Promise<{ approved: number; state: ReviewStateRow }> {
	const review = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!review) refuse('Review not found.')
	if (review.superseded !== 0) refuse('A later review request has replaced this one.')
	const document = await documentOf(lc, review.documentId)
	await requireRole(lc, input.userId, document, 'admin', 'decide a review')
	const approved = await lc.d
		.update(schema.reviewSections)
		.set({
			decision: 'approved',
			note: TOGETHER_NOTE,
			decidedBy: input.userId,
			decidedAt: new Date(),
		})
		.where(
			and(
				eq(schema.reviewSections.reviewId, input.reviewId),
				isNull(schema.reviewSections.decision),
			),
		)
		.returning({ sectionId: schema.reviewSections.sectionId })
	const after = (
		await lc.d
			.select()
			.from(schema.reviewState)
			.where(eq(schema.reviewState.reviewId, input.reviewId))
			.limit(1)
	)[0]
	if (!after) refuse('Review not found.')
	if (approved.length > 0)
		await record(lc, document.id, 'review.approved-together', input.userId, {
			reviewId: review.reviewId,
			sections: approved.length,
		})
	await reviewDecided(lc, document, review, after, input.userId)
	return { approved: approved.length, state: after }
}

/** A section's row in the current review, with its decision. */
export type ReviewSectionRow = typeof schema.reviewSections.$inferSelect

// ---------------------------------------------------------------------------
// Readiness and publish
// ---------------------------------------------------------------------------

export type GateLevel = 'block' | 'warn' | 'ok'

export interface GateItem {
	key: string
	level: GateLevel
	message: string
	/** Section addresses the item points at, when it is about sections. */
	sections?: string[]
}

/**
 * The publish gate (decision 99): what blocks, what warns, what is fine. Read by the
 * wizard's readiness step and enforced by `publish`.
 */
export async function publishReadiness(
	lc: Lifecycle,
	documentId: string,
	userId: string,
): Promise<{
	items: GateItem[]
	blocked: boolean
	changed: number
}> {
	const document = await documentOf(lc, documentId)
	const draft = await ensureDraft(lc, documentId, userId)
	const resolved = await resolveSections(lc, documentId)
	const { text, removals } = await reviewableChanges(lc, documentId)
	const changes = text.length + removals.length
	const items: GateItem[] = []

	// The text that publishes as written: every live section of a pathway, as it will read
	// (core's with its layers over it, or its own); in a template, the sections every pathway
	// shares word for word. A template section a pathway writes for itself (pathwayOwnership
	// 'owned', decision 186) is a scaffold: its placeholders and guidance are for the pathway,
	// and they gate the pathway's publish, not the template's.
	const asWritten = (s: ResolvedSection): boolean =>
		live(s) && (document.kind === 'pathway' || s.row.pathwayOwnership !== 'owned')
	// Measured on the body as it would publish: a placeholder in drafting guidance (which a
	// pathway publishes without) is not text readers would see.
	const placeholders = resolved.filter(
		(s) => asWritten(s) && blockingPlaceholders(s.publishable) > 0,
	)
	items.push(
		placeholders.length > 0
			? {
					key: 'placeholders',
					level: 'block',
					message: `${placeholders.length} section${placeholders.length === 1 ? ' still has' : 's still have'} placeholder text to replace.`,
					sections: placeholders.map((s) => s.row.address),
				}
			: { key: 'placeholders', level: 'ok', message: 'No placeholder text is left.' },
	)

	// A block shown by reference whose block is gone (L-8): resolving left the reference standing,
	// and a reader would get nothing in its place.
	const dangling = resolved.filter((s) => live(s) && refsIn(s.body).length > 0)
	if (dangling.length > 0)
		items.push({
			key: 'blockRefs',
			level: 'block',
			message: `${dangling.length} section${dangling.length === 1 ? ' shows' : 's show'} a block by reference that is no longer in the document.`,
			sections: dangling.map((s) => s.row.address),
		})

	// A typed link whose target is gone (P-5): a cross-reference to a section (by key) or a
	// block this document no longer shows, or a link to a Principle's section the Principles
	// no longer have. A reader would follow it to nothing.
	const principles = await principleAddresses(lc.d)
	const linkTargets = {
		sections: new Map(
			resolved.filter(live).flatMap((s) => (s.row.key ? [[s.row.key, blockIdsIn(s.body)]] : [])),
		),
		principles: principles ? new Set(Object.keys(principles.byKey)) : null,
	}
	const broken = resolved.filter(
		(s) => asWritten(s) && brokenLinks(s.publishable, linkTargets).length > 0,
	)
	if (broken.length > 0)
		items.push({
			key: 'links',
			level: 'block',
			message: `${broken.length} section${broken.length === 1 ? ' links' : 's link'} to a section or block that is no longer there.`,
			sections: broken.map((s) => s.row.address),
		})

	const guidance = resolved.filter((s) => asWritten(s) && openGuidanceIn(s.body, s.notes) > 0)
	items.push(
		guidance.length > 0
			? {
					key: 'guidance',
					level: 'warn',
					message: `${guidance.length} section${guidance.length === 1 ? ' has' : 's have'} drafting guidance not yet ticked done.`,
					sections: guidance.map((s) => s.row.address),
				}
			: { key: 'guidance', level: 'ok', message: 'All drafting guidance is ticked done.' },
	)

	// The pathway's own copy of the snapshot, taken before the step timeframes last changed
	// (Q-5; decision 169): readers would get a snapshot that no longer matches its steps.
	const timeframesNow = snapshotFingerprint(
		timeframeRows(
			resolved.filter(live).map((s) => ({
				stepNumber: s.row.stepNumber,
				address: s.row.address,
				printedNumber: s.row.printedNumber,
				title: s.row.title,
				body: s.publishable,
			})),
		),
	)
	const staleSnapshots = resolved.filter((s) => {
		const taken = live(s) ? snapshotCopyIn(s.publishable) : null
		return taken !== null && taken !== timeframesNow
	})
	if (staleSnapshots.length > 0)
		items.push({
			key: 'snapshot',
			level: 'warn',
			message:
				'The step timeframes changed since this pathway took its own copy of the snapshot: check its rows.',
			sections: staleSnapshots.map((s) => s.row.address),
		})

	// Alternatives the template offered ("Or" rows) of which the team keeps one: while a
	// group stands, readers would be published both.
	const choices = resolved.filter((s) => asWritten(s) && openChoicesIn(s.body) > 0)
	items.push(
		choices.length > 0
			? {
					key: 'choices',
					level: 'warn',
					message: `${choices.length} section${choices.length === 1 ? ' still offers' : 's still offer'} alternatives to choose between.`,
					sections: choices.map((s) => s.row.address),
				}
			: {
					key: 'choices',
					level: 'ok',
					message: 'Every alternative the template offered has been chosen.',
				},
	)

	if (changes === 0)
		items.push({
			key: 'changes',
			level: 'block',
			message: 'Nothing has changed since the published version.',
		})
	else
		items.push({
			key: 'changes',
			level: 'ok',
			message: [
				text.length > 0 ? `${text.length} section${text.length === 1 ? '' : 's'} changed` : null,
				removals.length > 0
					? `${removals.length} section${removals.length === 1 ? '' : 's'} removed`
					: null,
			]
				.filter((part) => part !== null)
				.join(' and ')
				.concat(' since the published version.'),
			sections: [...text, ...removals].map((s) => s.row.address),
		})

	const review = await currentReview(lc, documentId, draft.id)
	if (!review)
		items.push({
			key: 'review',
			level: 'block',
			message: 'No review has been requested for this draft.',
		})
	else if (review.decision !== 'approved')
		items.push({
			key: 'review',
			level: 'block',
			message:
				review.decision === 'changes_requested'
					? 'The review asked for changes.'
					: `The review is open: ${review.decided} of ${review.total} sections decided.`,
		})
	else {
		const { stale, unreviewed } = await reviewDrift(lc, review.reviewId, resolved, {
			text,
			removals,
		})
		if (stale.length > 0)
			items.push({
				key: 'review',
				level: 'block',
				message: `${stale.length} approved section${stale.length === 1 ? ' has' : 's have'} changed since the review; ask for review again.`,
				sections: stale,
			})
		else if (unreviewed.length > 0)
			items.push({
				key: 'review',
				level: 'block',
				message: `${unreviewed.length} section${unreviewed.length === 1 ? ' has' : 's have'} changed since the review was requested; ask for review again.`,
				sections: unreviewed,
			})
		else items.push({ key: 'review', level: 'ok', message: 'The review is approved in full.' })
	}

	if (document.kind === 'pathway') {
		// Review states per block (V-1, U-5): an open clinical review blocks; developer and
		// data-team reviews, and words with no source in the edition or the template, are
		// counted until cleared.
		const states = await blockStates({ d: lc.d, document, sections: resolved })
		const open = (need: string) =>
			states.filter((b) => b.reviews.some((r) => r.need === need && r.clearedAt === null))
		const clinical = open('clinical')
		items.push(
			clinical.length > 0
				? {
						key: 'clinical',
						level: 'block',
						message: `${clinical.length} block${clinical.length === 1 ? ' waits' : 's wait'} on clinical review.`,
						sections: [...new Set(clinical.map((b) => b.address))],
					}
				: { key: 'clinical', level: 'ok', message: 'No block waits on clinical review.' },
		)
		const others = [...open('developer'), ...open('data')]
		if (others.length > 0)
			items.push({
				key: 'reviews',
				level: 'warn',
				message: `${others.length} block${others.length === 1 ? ' waits' : 's wait'} on developer or data-team review.`,
				sections: [...new Set(others.map((b) => b.address))],
			})
		const unsourced = states.filter((b) => b.provenance === 'unsourced' && !b.unsourcedCleared)
		items.push(
			unsourced.length > 0
				? {
						key: 'unsourced',
						level: 'warn',
						message: `${unsourced.length} block${unsourced.length === 1 ? ' has' : 's have'} words found in neither the printed edition nor the template: unsourced, needs review.`,
						sections: [...new Set(unsourced.map((b) => b.address))],
					}
				: {
						key: 'unsourced',
						level: 'ok',
						message: 'Every block’s words are the edition’s or the template’s, or cleared.',
					},
		)
		const deferredSlots = await lc.d
			.select({ sectionId: schema.slotDecisions.sectionId })
			.from(schema.slotDecisions)
			.where(
				and(
					eq(schema.slotDecisions.documentId, documentId),
					eq(schema.slotDecisions.kind, 'deferred'),
				),
			)
		if (deferredSlots.length > 0) {
			const addressOf = new Map(resolved.map((s) => [s.row.id, s.row.address]))
			items.push({
				key: 'deferred',
				level: 'ok',
				message: `${deferredSlots.length} slot${deferredSlots.length === 1 ? ' is' : 's are'} deferred to the next review and will not publish.`,
				sections: [...new Set(deferredSlots.map((s) => addressOf.get(s.sectionId) ?? ''))].filter(
					Boolean,
				),
			})
		}
		const shared = resolved.filter((s) => live(s) && s.row.ownership === 'shared')
		const unpublishedCore = shared.filter((s) => s.coreSource === 'draft')
		items.push(
			unpublishedCore.length > 0
				? {
						key: 'core',
						level: 'block',
						message: 'The core content this pathway shares has not been published yet.',
						sections: unpublishedCore.map((s) => s.row.address),
					}
				: {
						key: 'core',
						level: 'ok',
						message: 'Shared sections resolve to the published core content.',
					},
		)
	}

	return { items, blocked: items.some((i) => i.level === 'block'), changed: changes }
}

/**
 * How the draft has moved since a review pinned it. STALE: a pinned text change whose
 * body no longer matches its hash, or a pinned removal shown again. UNREVIEWED: a change
 * the review never saw (made after the request), or one it saw as the other kind (a
 * section edited under review and then hidden). Either means what would publish is not
 * what was approved. Addresses, in reading order.
 */
async function reviewDrift(
	lc: Lifecycle,
	reviewId: string,
	resolved: ResolvedSection[],
	current: { text: ResolvedSection[]; removals: ResolvedSection[] },
): Promise<{ stale: string[]; unreviewed: string[] }> {
	const pins = await lc.d
		.select()
		.from(schema.reviewSections)
		.where(eq(schema.reviewSections.reviewId, reviewId))
	const byId = new Map(resolved.map((s) => [s.row.id, s]))
	const stale: string[] = []
	for (const pin of pins) {
		const section = byId.get(pin.sectionId)
		if (!section) continue
		const moved =
			pin.change === 'removal'
				? !section.row.hidden
				: (await bodyHash(section.publishable)) !== pin.bodyHash
		if (moved) stale.push(section.row.address)
	}
	const pinned = new Map(pins.map((p) => [p.sectionId, p.change]))
	const unreviewed = new Set([
		...current.text.filter((s) => pinned.get(s.row.id) !== 'text').map((s) => s.row.id),
		...current.removals.filter((s) => pinned.get(s.row.id) !== 'removal').map((s) => s.row.id),
	])
	// `resolved` is in reading order; the two lists are read back through it.
	return {
		stale,
		unreviewed: resolved.filter((s) => unreviewed.has(s.row.id)).map((s) => s.row.address),
	}
}

/**
 * Publish the draft (decisions 98, 115): every gate item must be clear; the live bodies
 * are folded, resolved against the published core, stripped of guidance and rendered;
 * the draft becomes the published version, the incumbent is archived, the next draft
 * opens. Central members only.
 */
export async function publish(
	lc: Lifecycle,
	input: {
		documentId: string
		userId: string
		label: string | null
		releaseNotes: string | null
		overrideReason?: string
	},
): Promise<{ versionId: string; versionNo: number }> {
	const document = await documentOf(lc, input.documentId)
	await requireCentral(lc, input.userId, 'publish')
	await foldRoom(lc, document.id)
	const readiness = await publishReadiness(lc, document.id, input.userId)
	const blockers = readiness.items.filter((item) => item.level === 'block')
	const overrideReason = input.overrideReason?.trim()
	if (
		input.overrideReason !== undefined &&
		(!overrideReason || overrideReason.length > PUBLISH_OVERRIDE_REASON_MAX)
	)
		refuse(`Give a reason for publishing anyway (1–${PUBLISH_OVERRIDE_REASON_MAX} characters).`)
	const remaining = overrideReason
		? blockers.filter((item) => !canOverridePublishCheck(item.key))
		: blockers
	if (remaining.length > 0)
		refuse(`Not ready to publish: ${remaining.map((item) => item.message).join(' ')}`)
	const draft = await ensureDraft(lc, document.id, input.userId)
	const incumbent = await publishedVersion(lc, document.id)
	// The incumbent edition's own rows, hidden ones included: a section is unchanged when
	// its body and its hidden flag are both as they were.
	const before = new Map<
		string,
		{ bodyJson: JsonNode | null; hidden: boolean; lastChangedVersionNo: number }
	>()
	if (incumbent) {
		const rows = await lc.d
			.select({
				sectionId: schema.versionSections.sectionId,
				bodyJson: schema.versionSections.bodyJson,
				hidden: schema.versionSections.hidden,
				lastChangedVersionNo: schema.versionSections.lastChangedVersionNo,
			})
			.from(schema.versionSections)
			.where(eq(schema.versionSections.versionId, incumbent.versionId))
		for (const r of rows)
			before.set(r.sectionId, {
				bodyJson: r.bodyJson ?? null,
				hidden: r.hidden,
				lastChangedVersionNo: r.lastChangedVersionNo,
			})
	}
	const resolved = await resolveSections(lc, document.id)
	const publishedResolved = resolved.map((s) => ({ ...s, body: s.publishable }))
	const derived: DerivedView = {
		referenceNumbers: citationNumbers(
			publishedResolved.filter(live).map((s) => citedBody(s.row.titleCitations, s.body)),
		),
		// The published snapshot is drawn from the timeframe boxes being published.
		timeframes: timeframeRows(
			publishedResolved.filter(live).map((s) => ({
				stepNumber: s.row.stepNumber,
				address: s.row.address,
				printedNumber: s.row.printedNumber,
				title: s.row.title,
				body: s.body,
			})),
		),
		map: null,
		// Cross-references print their sections' numbers as this edition publishes them.
		sections: sectionLabels(publishedResolved.filter(live).map((s) => s.row)),
		// A link to a Principle goes where the Principles have it; a block a cross-reference
		// lands on draws its anchor (P-5).
		principles: await principleAddresses(lc.d),
		anchors: [
			...linkedBlocks(publishedResolved.filter(live).map((s) => s.body)),
			...glossaryView(publishedResolved.filter(live).map((s) => ({ key: s.row.key, body: s.body })))
				.anchors,
		],
		// A term links to its glossary entry (V-5).
		glossary: glossaryView(
			publishedResolved.filter(live).map((s) => ({ key: s.row.key, body: s.body })),
		).glossary,
	}
	// The edition's HTML and Markdown print its template revision's citation style (V-8).
	Object.assign(
		derived,
		await citationView(lc.d, document.templateId, Object.keys(derived.referenceNumbers)),
	)
	const coreVersionId = document.kind === 'pathway' ? await coreVersionFor(lc, resolved) : null
	const addressOf = new Map(resolved.map((s) => [s.row.id, s.row.address]))
	const now = new Date()
	const rows = await Promise.all(
		publishedResolved.map(async (s) => {
			const hidden = s.row.hidden || s.row.apparatus
			const was = before.get(s.row.id)
			const unchanged = was !== undefined && was.hidden === hidden && sameBody(s.body, was.bodyJson)
			return {
				versionId: draft.id,
				sectionId: s.row.id,
				parentAddress: s.row.parentId ? (addressOf.get(s.row.parentId) ?? null) : null,
				address: s.row.address,
				key: s.row.key,
				title: s.row.title,
				titleCitations: s.row.titleCitations ?? null,
				printedNumber: s.row.printedNumber,
				orderIndex: s.row.orderIndex,
				ownership: s.row.ownership,
				hidden,
				pointOfCare: s.row.pointOfCare,
				bodyJson: s.body,
				// A template's notes publish with it (decision 177): its own page prints them,
				// and its pathways' shared sections read them. A pathway publishes none.
				notesJson: document.kind === 'core' && s.notes.length > 0 ? s.notes : null,
				// A shared section's layers, frozen with the core version it was resolved
				// against: what tells a later change core's from the pathway's (L-4).
				layersJson:
					s.row.ownership === 'shared' && s.row.coreSectionId ? (s.row.layersJson ?? null) : null,
				bodyHash: await bodyHash(s.body),
				html: s.body
					? lc.renderHtml(s.body, derived, document.kind === 'core' ? s.notes : undefined)
					: null,
				markdown: s.body ? bodyToMarkdown(s.body, derived) : null,
				lastChangedVersionNo: unchanged ? was.lastChangedVersionNo : draft.versionNo,
			}
		}),
	)
	const nextDraftId = crypto.randomUUID()
	const actor = await lc.auth.getUserById(input.userId)
	await lc.d.batch([
		lc.d
			.update(schema.versions)
			.set({
				status: 'published',
				label: input.label,
				releaseNotes: input.releaseNotes,
				coreVersionId,
				publishedAt: now,
				publishedBy: input.userId,
			})
			.where(eq(schema.versions.id, draft.id)),
		...(incumbent
			? [
					lc.d
						.update(schema.versions)
						.set({ status: 'archived' })
						.where(eq(schema.versions.id, incumbent.versionId)),
				]
			: []),
		...chunk(rows, 4).map((group) => lc.d.insert(schema.versionSections).values(group)),
		lc.d.insert(schema.versions).values({
			id: nextDraftId,
			documentId: document.id,
			status: 'draft',
			versionNo: draft.versionNo + 1,
			createdBy: input.userId,
		}),
		lc.d.insert(schema.events).values({
			id: crypto.randomUUID(),
			documentId: document.id,
			kind: 'version.published',
			actorId: input.userId,
			actorName: actor?.name ?? input.userId,
			detail: {
				versionId: draft.id,
				versionNo: draft.versionNo,
				label: input.label,
				...(overrideReason ? { overrideReason, overriddenChecks: blockers } : {}),
			},
		}),
	])
	// The public search index holds this edition now, the document's earlier one gone.
	await indexPublishedVersion(lc.d, document.id, draft.id, rows)
	// A core document's published bodies are what the pathways' shared sections render:
	// their draft hashes move with it.
	if (document.kind === 'core')
		await refreshSharedHashes(lc, new Map(rows.map((r) => [r.sectionId, r.bodyJson])))
	void publishDocumentRows([document])
	if (lc.purge) {
		const tags = [
			PUBLISHED_CACHE_TAG,
			...[document.slug, ...(document.partnerSlug ? [document.partnerSlug] : [])].map(cacheTagFor),
		]
		try {
			await lc.purge(tags)
		} catch (error) {
			console.error(
				'[lifecycle] cache purge failed:',
				error instanceof Error ? error.message : error,
			)
		}
	}
	await notify(
		lc,
		await recipients(lc, document, 'viewer'),
		`Published: ${document.title}, version ${draft.versionNo}`,
		`Version ${draft.versionNo}${input.label ? ` (${input.label})` : ''} of "${document.title}" is published.${
			overrideReason
				? `\n\n${actor?.name ?? input.userId} published it anyway, with these checks outstanding:\n${blockers.map((item) => `- ${item.message}`).join('\n')}\n\nReason: ${overrideReason}`
				: ''
		}${input.releaseNotes ? `\n\n${input.releaseNotes}` : ''}\n\n${documentLink(lc, document.id)}`,
	)
	return { versionId: draft.id, versionNo: draft.versionNo }
}

/**
 * Withdraw a pathway's current edition (decision 199): publishing, undone. The edition is the
 * draft again, under its own number, with the review that approved it; the frozen copy of its
 * sections and the empty draft that followed it go; the edition it replaced is current again
 * (or, where it replaced none, the pathway's printed edition is, decision 198), on the public
 * pages, the API and search. Nothing of the draft is touched: its sections, layers, comments,
 * block reviews and slots are the live ones publishing never wrote to, edits made since the
 * publish included. A review asked for since then moves to the draft with it. Central members
 * only, as publishing is. The mail a publish sent is not recalled: the team is told again.
 *
 * A core's edition is not withdrawn: its pathways' shared sections read it, and an edition a
 * pathway published records the core version it was resolved against.
 */
export async function withdrawEdition(
	lc: Lifecycle,
	input: { documentId: string; userId: string },
): Promise<{ versionNo: number; current: number | 'printed' | null }> {
	const document = await documentOf(lc, input.documentId)
	await requireCentral(lc, input.userId, 'withdraw an edition')
	if (document.kind !== 'pathway')
		refuse(
			'A core document’s edition is not withdrawn: its pathways’ shared sections read it. Publish a correcting edition instead.',
		)
	await foldRoom(lc, document.id)
	const versions = await lc.d
		.select()
		.from(schema.versions)
		.where(eq(schema.versions.documentId, document.id))
	const edition = versions.find((v) => v.status === 'published')
	if (!edition) refuse(`"${document.title}" has no published edition to withdraw.`)
	const following = versions.filter((v) => v.status === 'draft')
	// The edition it replaced: the newest archived one before it.
	const replaced = versions
		.filter((v) => v.status === 'archived' && v.versionNo < edition.versionNo)
		.sort((a, b) => b.versionNo - a.versionNo)[0]
	const followingIds = following.map((v) => v.id)
	await lc.d.batch([
		lc.d.delete(schema.versionSections).where(eq(schema.versionSections.versionId, edition.id)),
		// A review asked for since the publish is of the same live sections: it stays, on the
		// draft the edition becomes.
		...(followingIds.length > 0
			? [
					lc.d
						.update(schema.reviews)
						.set({ versionId: edition.id })
						.where(inArray(schema.reviews.versionId, followingIds)),
					lc.d.delete(schema.versions).where(inArray(schema.versions.id, followingIds)),
				]
			: []),
		lc.d
			.update(schema.versions)
			.set({
				status: 'draft',
				label: null,
				releaseNotes: null,
				coreVersionId: null,
				publishedAt: null,
				publishedBy: null,
			})
			.where(eq(schema.versions.id, edition.id)),
		...(replaced
			? [
					lc.d
						.update(schema.versions)
						.set({ status: 'published' })
						.where(eq(schema.versions.id, replaced.id)),
				]
			: []),
	])
	await record(lc, document.id, 'version.withdrawn', input.userId, {
		versionId: edition.id,
		versionNo: edition.versionNo,
		label: edition.label,
	})
	// Public search holds what is current now: the edition it replaced, else the printed
	// edition, else nothing of this document.
	const printed = replaced ? null : await printedSourceOf(lc.d, document.slug)
	if (replaced)
		await indexPublishedVersion(
			lc.d,
			document.id,
			replaced.id,
			await lc.d
				.select()
				.from(schema.versionSections)
				.where(eq(schema.versionSections.versionId, replaced.id)),
		)
	else if (printed)
		await indexPublishedVersion(
			lc.d,
			document.id,
			printedVersionId(printed),
			await printedSections(lc.d, printed),
		)
	else await indexPublishedVersion(lc.d, document.id, edition.id, [])
	void publishDocumentRows([document])
	if (lc.purge) {
		const tags = [
			PUBLISHED_CACHE_TAG,
			...[document.slug, ...(document.partnerSlug ? [document.partnerSlug] : [])].map(cacheTagFor),
		]
		try {
			await lc.purge(tags)
		} catch (error) {
			console.error(
				'[lifecycle] cache purge failed:',
				error instanceof Error ? error.message : error,
			)
		}
	}
	const now = replaced
		? `Version ${replaced.versionNo} is the current edition again.`
		: printed
			? 'The printed edition is the current edition again.'
			: 'The document has no published edition.'
	await notify(
		lc,
		await recipients(lc, document, 'viewer'),
		`Withdrawn: ${document.title}, version ${edition.versionNo}`,
		`Version ${edition.versionNo}${edition.label ? ` (${edition.label})` : ''} of "${document.title}" has been withdrawn and is the draft again; nothing in the draft has changed. ${now}\n\n${documentLink(lc, document.id)}`,
	)
	return {
		versionNo: edition.versionNo,
		current: replaced ? replaced.versionNo : printed ? 'printed' : null,
	}
}

/** The core's published version a pathway's shared sections were resolved against. */
async function coreVersionFor(lc: Lifecycle, resolved: ResolvedSection[]): Promise<string | null> {
	const coreSectionId = resolved.find((s) => s.row.ownership === 'shared' && s.row.coreSectionId)
		?.row.coreSectionId
	if (!coreSectionId) return null
	const core = (
		await lc.d
			.select({ documentId: schema.sections.documentId })
			.from(schema.sections)
			.where(eq(schema.sections.id, coreSectionId))
			.limit(1)
	)[0]
	if (!core) return null
	return (await publishedVersion(lc, core.documentId))?.versionId ?? null
}

/** After a core document publishes: every pathway section sharing one of its sections
 *  re-hashes against the body just published (`coreBodies`: core section id → body). */
async function refreshSharedHashes(
	lc: Lifecycle,
	coreBodies: Map<string, JsonNode | null>,
): Promise<void> {
	const ids = [...coreBodies.keys()]
	const shared = await inGroups(ids, (group) =>
		lc.d
			.select({
				id: schema.sections.id,
				coreSectionId: schema.sections.coreSectionId,
				layersJson: schema.sections.layersJson,
				draftHash: schema.sections.draftHash,
				subject: schema.documents.subject,
			})
			.from(schema.sections)
			.innerJoin(schema.documents, eq(schema.documents.id, schema.sections.documentId))
			.where(
				and(eq(schema.sections.ownership, 'shared'), inArray(schema.sections.coreSectionId, group)),
			),
	)
	const updates = []
	for (const s of shared) {
		if (!s.coreSectionId) continue
		const hash = await publishableHash(
			layeredBody(coreBodies.get(s.coreSectionId) ?? null, s.layersJson),
			s.subject,
		)
		if (hash !== s.draftHash)
			updates.push(
				lc.d.update(schema.sections).set({ draftHash: hash }).where(eq(schema.sections.id, s.id)),
			)
	}
	for (const group of chunk(updates, 50)) {
		const [first, ...rest] = group
		if (first) await lc.d.batch([first, ...rest])
	}
}

/** The body a shared section renders: its core section's as published, else its draft. */
async function coreBodyOf(lc: Lifecycle, coreSectionId: string): Promise<JsonNode | null> {
	const published = (
		await lc.d
			.select({ bodyJson: schema.publishedSections.bodyJson })
			.from(schema.publishedSections)
			.where(eq(schema.publishedSections.sectionId, coreSectionId))
			.limit(1)
	)[0]
	if (published) return published.bodyJson ?? null
	const draft = (
		await lc.d
			.select({ bodyJson: schema.sections.bodyJson })
			.from(schema.sections)
			.where(eq(schema.sections.id, coreSectionId))
			.limit(1)
	)[0]
	return draft?.bodyJson ?? null
}

/** A core section's notes from the same version `coreBodyOf` reads (decision 177). */
async function coreNotesOf(lc: Lifecycle, coreSectionId: string): Promise<SectionNote[]> {
	const published = (
		await lc.d
			.select({ notesJson: schema.publishedSections.notesJson })
			.from(schema.publishedSections)
			.where(eq(schema.publishedSections.sectionId, coreSectionId))
			.limit(1)
	)[0]
	if (published) return parseNotes(published.notesJson)
	const draft = (
		await lc.d
			.select({ notesJson: schema.sections.notesJson })
			.from(schema.sections)
			.where(eq(schema.sections.id, coreSectionId))
			.limit(1)
	)[0]
	return parseNotes(draft?.notesJson)
}

// ---------------------------------------------------------------------------
// The state a page reads
// ---------------------------------------------------------------------------

/** A section's decision in the current review, as the page carries it. */
export interface SectionDecisionWire {
	decision: 'approved' | 'changes_requested' | null
	note: string | null
	decidedBy: string | null
	decidedAt: number | null
}

export interface SectionChange {
	sectionId: string
	address: string
	/** New or changed text, or the section removed (hidden since the published version). */
	change: ReviewChange
	/** The body annotated against the published version; for a removal, the text readers
	 *  lose, struck through. In a pathway's section shared with core, each mark says who
	 *  made it (L-4). */
	annotated: AnnotatedBody
	/** In a pathway's section shared with core: what core changed and what the pathway
	 *  changed, block by block (L-4, change-authors.ts). Empty elsewhere: a section of the
	 *  document's own is its own team's throughout. */
	authors: AuthoredChange[]
	/** The section's row in the current review, when it is under review. */
	decision: SectionDecisionWire | null
}

export interface DocumentState {
	draft: { versionId: string; versionNo: number }
	published: {
		versionId: string
		versionNo: number
		label: string | null
		releaseNotes: string | null
		publishedAt: number | null
	} | null
	/** A pathway's printed edition: its published record while it has published no edition
	 *  in the CMS (decision 166). */
	printed: PrintedEdition | null
	review:
		| (Omit<ReviewStateRow, 'requestedAt'> & { requestedAt: number; requestedByName: string })
		| null
	/** What changed since the published version — text changes and removals, in reading
	 *  order — with their annotated bodies and review decisions: what review mode paints
	 *  (decision 108, 112). */
	changes: SectionChange[]
	/** Sections removed and subheadings added since the published version: what a review
	 *  request reports, as the template asks. */
	structure: StructureReport
	role: Role
	central: boolean
}

/** Everything the workspace needs about where the document stands. */
export async function documentState(
	lc: Lifecycle,
	documentId: string,
	userId: string,
): Promise<DocumentState> {
	const document = await documentOf(lc, documentId)
	const role = await roleOn(lc, userId, document)
	if (!role) refuse('You are not a member of this document.')
	const central = await lc.centralOrgId()
	const isCentral =
		central !== null &&
		(await lc.auth.getOrgMembershipById(userId, central, OCP_NAMESPACE)) !== null
	const draft = await ensureDraft(lc, documentId, userId)
	const published = await publishedVersion(lc, documentId)
	const review = await currentReview(lc, documentId, draft.id)
	const decisions = review
		? await lc.d
				.select()
				.from(schema.reviewSections)
				.where(eq(schema.reviewSections.reviewId, review.reviewId))
		: []
	const decisionOf = new Map(
		decisions.map((d): [string, SectionDecisionWire] => [
			d.sectionId,
			{
				decision: d.decision,
				note: d.note,
				decidedBy: d.decidedBy,
				decidedAt: d.decidedAt?.getTime() ?? null,
			},
		]),
	)
	const previous = await publishedBodies(lc, documentId)
	const layeredThen = await publishedLayering(lc, published)
	const changes = (await reviewableChanges(lc, documentId)).all.map(
		({ section: s, change }): SectionChange => {
			// In a pathway's section shared with core, who made each change (L-4).
			const coreSectionId =
				document.kind === 'pathway' && change === 'text' && s.row.ownership === 'shared'
					? s.row.coreSectionId
					: null
			const authors = coreSectionId
				? changeAuthors({
						published: layeredThen(s.row.id, coreSectionId),
						now: { core: s.core, layers: parseLayers(s.row.layersJson) },
						subject: document.subject,
					})
				: null
			return {
				sectionId: s.row.id,
				address: s.row.address,
				change,
				annotated:
					change === 'removal'
						? annotateChanges(previous.get(s.row.id) ?? s.publishable, null)
						: annotateChanges(
								previous.get(s.row.id) ?? null,
								s.publishable,
								(id) => authors?.byBlock[id] ?? null,
							),
				authors: authors?.changes ?? [],
				decision: decisionOf.get(s.row.id) ?? null,
			}
		},
	)
	const requester = review ? await lc.auth.getUserById(review.requestedBy) : null
	return {
		draft: { versionId: draft.id, versionNo: draft.versionNo },
		published: published
			? {
					versionId: published.versionId,
					versionNo: published.versionNo,
					label: published.label,
					releaseNotes: published.releaseNotes,
					publishedAt: published.publishedAt?.getTime() ?? null,
				}
			: null,
		printed: document.kind === 'pathway' ? await printedEditionOf(lc.d, document.slug) : null,
		review: review
			? {
					...review,
					requestedAt: review.requestedAt.getTime(),
					requestedByName: requester?.name ?? 'Someone',
				}
			: null,
		changes,
		structure: await structureChanges(lc, documentId),
		role,
		central: isCentral,
	}
}

/**
 * How a pathway's sections stood when it last published, for telling a change since core's
 * from its own (L-4): for a section shared then, its layers as frozen and the core section's
 * body in the core version the edition was resolved against; 'own' for a section that was
 * the pathway's own copy then; null where there is no edition, or the section was not in it.
 */
async function publishedLayering(
	lc: Lifecycle,
	published: Awaited<ReturnType<typeof publishedVersion>>,
): Promise<(sectionId: string, coreSectionId: string) => LayeredSide | 'own' | null> {
	if (!published) return () => null
	const frozen = await lc.d
		.select({
			sectionId: schema.versionSections.sectionId,
			ownership: schema.versionSections.ownership,
			layersJson: schema.versionSections.layersJson,
		})
		.from(schema.versionSections)
		.where(eq(schema.versionSections.versionId, published.versionId))
	const pathway = new Map(frozen.map((f) => [f.sectionId, f]))
	const core = new Map<string, JsonNode | null>()
	if (published.coreVersionId) {
		const rows = await lc.d
			.select({
				sectionId: schema.versionSections.sectionId,
				bodyJson: schema.versionSections.bodyJson,
			})
			.from(schema.versionSections)
			.where(eq(schema.versionSections.versionId, published.coreVersionId))
		for (const r of rows) core.set(r.sectionId, r.bodyJson ?? null)
	}
	return (sectionId, coreSectionId) => {
		const then = pathway.get(sectionId)
		if (!then) return null
		if (then.ownership !== 'shared') return 'own'
		return { core: core.get(coreSectionId) ?? null, layers: parseLayers(then.layersJson) }
	}
}

/** The document's versions, newest first. */
export async function versionsOf(lc: Lifecycle, documentId: string) {
	const rows = await lc.d
		.select()
		.from(schema.versions)
		.where(eq(schema.versions.documentId, documentId))
		.orderBy(desc(schema.versions.versionNo))
	return rows.map((v) => ({
		id: v.id,
		status: v.status,
		versionNo: v.versionNo,
		label: v.label,
		releaseNotes: v.releaseNotes,
		createdAt: v.createdAt.getTime(),
		publishedAt: v.publishedAt?.getTime() ?? null,
		publishedBy: v.publishedBy,
	}))
}

// ---------------------------------------------------------------------------
// Comments and suggestions (decisions 99, 110, 120)
// ---------------------------------------------------------------------------

export async function listComments(
	lc: Lifecycle,
	documentId: string,
	userId: string,
): Promise<CommentRow[]> {
	const document = await documentOf(lc, documentId)
	if (!(await roleOn(lc, userId, document))) refuse('You are not a member of this document.')
	return lc.d
		.select()
		.from(schema.comments)
		.where(eq(schema.comments.documentId, documentId))
		.orderBy(schema.comments.createdAt)
}

export async function addComment(
	lc: Lifecycle,
	input: {
		documentId: string
		sectionId: string
		kind: 'comment' | 'suggestion'
		body: string
		userId: string
		/** The comment this answers, in the same section's thread. */
		replyTo?: string | null
		/** People the comment names with @: each is emailed, if they may read the document. */
		mentions?: string[]
		/** The block it is about, by id (V-6); null or absent for the whole section. */
		anchor?: string | null
		/** The words the writer selected in that block. */
		quote?: string | null
		/** Who it is for (V-6), in the legends' own terms (decision 182). */
		audiences?: Audience[]
	},
): Promise<CommentRow> {
	const document = await documentOf(lc, input.documentId)
	await requireRole(lc, input.userId, document, 'member', 'comment')
	const section = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.id, input.sectionId))
			.limit(1)
	)[0]
	if (!section || section.documentId !== document.id) return refuse('Section not found.')
	if (input.kind === 'suggestion' && section.ownership !== 'shared')
		refuse('A suggestion is for a shared section; comment on an owned one instead.')
	// The block it names must be one of the section's as it reads now (its own, or core's with
	// this pathway's layers over it).
	const anchor = input.replyTo ? null : (input.anchor ?? null)
	if (anchor) {
		const resting = (await restingBodiesOf(lc.d, [section]))[section.id]
		const ids = new Set<string>()
		for (const body of [resting?.body, resting?.core])
			if (body)
				walkNodes(body, (n) => {
					if (typeof n.attrs?.blockId === 'string') ids.add(n.attrs.blockId)
				})
		if (!ids.has(anchor)) refuse('That block is not in this section any more.')
	}
	if (input.replyTo) {
		const parent = (
			await lc.d
				.select()
				.from(schema.comments)
				.where(eq(schema.comments.id, input.replyTo))
				.limit(1)
		)[0]
		if (!parent || parent.sectionId !== input.sectionId)
			refuse('That comment is not in this section’s thread.')
	}
	const body = input.body.trim()
	if (body.length === 0) refuse('Write something first.')
	const actor = await lc.auth.getUserById(input.userId)
	const inserted = await lc.d
		.insert(schema.comments)
		.values({
			id: crypto.randomUUID(),
			documentId: document.id,
			sectionId: input.sectionId,
			kind: input.kind,
			replyTo: input.replyTo ?? null,
			body,
			authorId: input.userId,
			authorName: actor?.name ?? input.userId,
			anchor,
			quote: anchor ? input.quote?.trim() || null : null,
			audiences: input.audiences && input.audiences.length > 0 ? input.audiences : null,
		})
		.returning()
	const row = inserted[0]
	if (!row) refuse('Could not save the comment.')
	await notifyMentioned(lc, {
		document,
		section,
		body,
		authorName: actor?.name ?? 'Someone',
		mentions: (input.mentions ?? []).filter((id) => id !== input.userId),
	})
	if (input.kind === 'suggestion') {
		await record(lc, document.id, 'suggestion.made', input.userId, { sectionId: input.sectionId })
		const central = await lc.centralOrgId()
		if (central) {
			const members = await lc.auth.listOrgMembers(central, OCP_NAMESPACE)
			await notify(
				lc,
				members.map((m) => m.email),
				`Suggested change to shared content: ${document.title}`,
				`${actor?.name ?? 'A drafter'} suggests a change to a shared section of "${document.title}":\n\n${body}\n\n${documentLink(lc, document.id)}`,
			)
		}
	}
	return row
}

export async function resolveComment(
	lc: Lifecycle,
	input: { commentId: string; userId: string; resolved: boolean },
): Promise<CommentRow> {
	const comment = (
		await lc.d
			.select()
			.from(schema.comments)
			.where(eq(schema.comments.id, input.commentId))
			.limit(1)
	)[0]
	if (!comment) refuse('Comment not found.')
	const document = await documentOf(lc, comment.documentId)
	await requireRole(lc, input.userId, document, 'member', 'resolve a comment')
	const updated = (
		await lc.d
			.update(schema.comments)
			.set(
				input.resolved
					? { resolvedAt: new Date(), resolvedBy: input.userId }
					: { resolvedAt: null, resolvedBy: null },
			)
			.where(eq(schema.comments.id, input.commentId))
			.returning()
	)[0]
	if (!updated) refuse('Comment not found.')
	return updated
}

/** A section as mail names it: its number and title. */
const sectionName = (s: {
	printedNumber: string | null
	title: string | null
	address: string
}): string => [s.printedNumber, s.title].filter((part) => part).join(' ') || s.address

/** Email each person a comment names (with @), if they may read the document. Best-effort,
 *  like every notification. */
async function notifyMentioned(
	lc: Lifecycle,
	input: {
		document: DocumentRow
		section: { printedNumber: string | null; title: string | null; address: string }
		body: string
		authorName: string
		mentions: string[]
	},
): Promise<void> {
	const addresses: string[] = []
	for (const userId of new Set(input.mentions)) {
		if (!(await roleOn(lc, userId, input.document))) continue
		const person = await lc.auth.getUserById(userId)
		if (person?.email) addresses.push(person.email)
	}
	if (addresses.length === 0) return
	await notify(
		lc,
		addresses,
		`${input.authorName} mentioned you: ${input.document.title}`,
		`${input.authorName} mentioned you in a comment on ${sectionName(input.section)} of "${input.document.title}":\n\n${input.body}\n\n${documentLink(lc, input.document.id)}`,
	)
}

/**
 * The central team answers a suggestion (decision 26): the reply joins the suggestion's
 * own thread, on the pathway's section, where its drafter reads it in their margin; it may
 * resolve the suggestion in the same act. The drafter is emailed.
 */
export async function replyToSuggestion(
	lc: Lifecycle,
	input: { suggestionId: string; body: string | null; resolve: boolean; userId: string },
): Promise<CommentRow | null> {
	await requireCentral(lc, input.userId, 'answer a suggestion')
	const suggestion = (
		await lc.d
			.select()
			.from(schema.comments)
			.where(eq(schema.comments.id, input.suggestionId))
			.limit(1)
	)[0]
	if (suggestion?.kind !== 'suggestion') return refuse('Suggestion not found.')
	const body = input.body?.trim() ?? ''
	if (body.length === 0 && !input.resolve) refuse('Write a reply, or resolve the suggestion.')
	const document = await documentOf(lc, suggestion.documentId)
	const actor = await lc.auth.getUserById(input.userId)
	const reply =
		body.length > 0
			? ((
					await lc.d
						.insert(schema.comments)
						.values({
							id: crypto.randomUUID(),
							documentId: suggestion.documentId,
							sectionId: suggestion.sectionId,
							kind: 'comment',
							replyTo: suggestion.id,
							body,
							authorId: input.userId,
							authorName: actor?.name ?? input.userId,
						})
						.returning()
				)[0] ?? null)
			: null
	if (input.resolve && !suggestion.resolvedAt)
		await lc.d
			.update(schema.comments)
			.set({ resolvedAt: new Date(), resolvedBy: input.userId })
			.where(eq(schema.comments.id, suggestion.id))
	await record(lc, document.id, 'suggestion.answered', input.userId, {
		suggestionId: suggestion.id,
		resolved: input.resolve,
	})
	const drafter = await lc.auth.getUserById(suggestion.authorId)
	if (drafter?.email)
		await notify(
			lc,
			[drafter.email],
			`${input.resolve ? 'Your suggestion is resolved' : 'A reply to your suggestion'}: ${document.title}`,
			`You suggested a change to shared content in "${document.title}":\n\n${suggestion.body}\n\n${
				body.length > 0 ? `${actor?.name ?? 'The central team'} replied:\n\n${body}\n\n` : ''
			}${input.resolve ? 'The central team has marked it resolved.\n\n' : ''}${documentLink(lc, document.id)}`,
		)
	return reply
}

/** A suggestion as the central team reads it: who, where, the words, and its thread. */
export interface SuggestionWire {
	id: string
	body: string
	/** The words of core's it is about, when it was made on a block (L-2). */
	quote: string | null
	anchor: string | null
	authorName: string
	createdAt: number
	resolvedAt: number | null
	/** The core section it is about. */
	coreSectionId: string | null
	/** The pathway it came from, and its section there; `diverged` when the pathway holds its
	 *  own copy of any of the section's blocks (decisions 162, 186). */
	pathway: { documentId: string; title: string; sectionId: string; diverged: boolean }
	replies: { id: string; body: string; authorName: string; createdAt: number }[]
}

/** Suggestions made on any pathway's shared sections that render this core document's
 *  sections, for the central team (decision 26), newest first, with their replies. */
export async function suggestionsForCore(
	lc: Lifecycle,
	coreDocumentId: string,
	userId: string,
): Promise<SuggestionWire[]> {
	await requireCentral(lc, userId, 'read suggestions')
	const shared = lc.d
		.select({ id: schema.sections.id })
		.from(schema.sections)
		.where(eq(schema.sections.documentId, coreDocumentId))
	const rows = await lc.d
		.select({
			comment: schema.comments,
			coreSectionId: schema.sections.coreSectionId,
			ownership: schema.sections.ownership,
			layersJson: schema.sections.layersJson,
			pathwayTitle: schema.documents.title,
		})
		.from(schema.comments)
		.innerJoin(schema.sections, eq(schema.sections.id, schema.comments.sectionId))
		.innerJoin(schema.documents, eq(schema.documents.id, schema.comments.documentId))
		.where(
			and(eq(schema.comments.kind, 'suggestion'), inArray(schema.sections.coreSectionId, shared)),
		)
		.orderBy(desc(schema.comments.createdAt))
	const ids = rows.map((r) => r.comment.id)
	const replies =
		ids.length > 0
			? await inGroups(ids, (group) =>
					lc.d
						.select()
						.from(schema.comments)
						.where(inArray(schema.comments.replyTo, group))
						.orderBy(schema.comments.createdAt),
				)
			: []
	return rows.map((r) => ({
		id: r.comment.id,
		body: r.comment.body,
		quote: r.comment.quote,
		anchor: r.comment.anchor,
		authorName: r.comment.authorName,
		createdAt: r.comment.createdAt.getTime(),
		resolvedAt: r.comment.resolvedAt?.getTime() ?? null,
		coreSectionId: r.coreSectionId,
		pathway: {
			documentId: r.comment.documentId,
			title: r.pathwayTitle,
			sectionId: r.comment.sectionId,
			// Its own copy of any of the section's blocks, or of the whole (decision 186).
			diverged:
				r.ownership === 'owned' || parseLayers(r.layersJson).copies.some((c) => c.kind === 'copy'),
		},
		replies: replies
			.filter((reply) => reply.replyTo === r.comment.id)
			.map((reply) => ({
				id: reply.id,
				body: reply.body,
				authorName: reply.authorName,
				createdAt: reply.createdAt.getTime(),
			})),
	}))
}

// ---------------------------------------------------------------------------
// Diverge and revert (decisions 26, 118, 162, 186)
// ---------------------------------------------------------------------------

/**
 * A pathway takes its own copy of a whole section of shared content (Diverge, decision 186):
 * the same move as an own copy of one block, at the size of the section. Every block it reads
 * as core's becomes its own copy in its layers, holding what it already did there and
 * remembering core's words (164), so a later core change is shown, each block can return to
 * core, and the review tells its changes from core's (L-4). The section stays tied to core;
 * it reads exactly as before. Return to the shared version undoes it.
 */
export async function divergeSection(lc: Lifecycle, input: { sectionId: string; userId: string }) {
	const row = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.id, input.sectionId))
			.limit(1)
	)[0]
	if (!row) refuse('Section not found.')
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'member', 'diverge a section')
	const coreSectionId = row.coreSectionId
	if (row.ownership !== 'shared' || !coreSectionId)
		return refuse('This section is already the pathway’s own.')
	if (row.pathwayOwnership === 'owned')
		return refuse('The template hands this section to the pathway to write: write in it directly.')
	const core = await coreBodyOf(lc, coreSectionId)
	if (!core) return refuse('Core’s section cannot be read.')
	// What the room holds live is folded first, so the copy takes what the drafter sees.
	await foldRoom(lc, document.id)
	const current = (
		await lc.d.select().from(schema.sections).where(eq(schema.sections.id, row.id)).limit(1)
	)[0]
	const layers = wholeCopy(core, parseLayers(current?.layersJson ?? row.layersJson))
	const updated = await lc.d
		.update(schema.sections)
		.set({
			layersJson: hasLayers(layers) ? layers : null,
			draftHash: await publishableHash(
				layeredBody(core, layers),
				document.subject,
				publishAsFor(document.kind),
			),
			updatedAt: new Date(),
			updatedBy: input.userId,
		})
		.where(eq(schema.sections.id, row.id))
		.returning()
	await record(lc, document.id, 'section.diverged', input.userId, {
		sectionId: row.id,
		address: row.address,
	})
	void publishSectionRows(document.id, updated)
	return updated[0]
}

/**
 * Back to the shared version: everything this pathway did to the section — its own copies,
 * fills, additions and left-out blocks — is dropped, and it reads core as it is. Its ticks on
 * core's notes stay. A section diverged before decision 186 (an owned copy of the body) is
 * tied to core again the same way.
 */
export async function revertSection(lc: Lifecycle, input: { sectionId: string; userId: string }) {
	const row = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.id, input.sectionId))
			.limit(1)
	)[0]
	if (!row) refuse('Section not found.')
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'member', 'revert a section')
	const coreSectionId = row.coreSectionId
	if (!coreSectionId) return refuse('This section has no shared version to return to.')
	const core = await coreBodyOf(lc, coreSectionId)
	const updated = await lc.d
		.update(schema.sections)
		.set({
			ownership: 'shared',
			bodyJson: null,
			notesJson: null,
			layersJson: null,
			...(row.ownership === 'owned' ? { ticksJson: null } : {}),
			draftHash: await publishableHash(core, document.subject),
			updatedAt: new Date(),
			updatedBy: input.userId,
		})
		.where(eq(schema.sections.id, row.id))
		.returning()
	await record(lc, document.id, 'section.reverted', input.userId, {
		sectionId: row.id,
		address: row.address,
	})
	void publishSectionRows(document.id, updated)
	return updated[0]
}

/** A drafter has seen what core changed under one of the pathway's blocks (decision 164,
 *  L-7): the block's record of what core said becomes what core says now, and the mark
 *  goes. The layers change, never the body; the room's next fold keeps the record. */
export async function acknowledgeDrift(
	lc: Lifecycle,
	input: { sectionId: string; blockId: string; userId: string },
): Promise<void> {
	const row = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.id, input.sectionId))
			.limit(1)
	)[0]
	if (!row) return refuse('Section not found.')
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'member', 'mark a core change seen')
	if (row.ownership !== 'shared' || !row.coreSectionId)
		return refuse('Only a section shared with core has core changes to see.')
	const core = await coreBodyOf(lc, row.coreSectionId)
	if (!core) return refuse('Core’s section cannot be read.')
	const layers = acknowledged(core, parseLayers(row.layersJson), input.blockId)
	await lc.d
		.update(schema.sections)
		.set({ layersJson: hasLayers(layers) ? layers : null })
		.where(eq(schema.sections.id, row.id))
}

/** A drafter ticks a note of the template done, or not (decision 177): the section's
 *  notes change, never its body. A section the pathway holds itself keeps the ticks in its
 *  own notes; a section it shares with core keeps them beside its layers, by note id. */
export async function markNoteDone(
	lc: Lifecycle,
	input: { sectionId: string; noteId: string; done: boolean; userId: string; by: string },
): Promise<SectionNote[]> {
	const row = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.id, input.sectionId))
			.limit(1)
	)[0]
	if (!row) return refuse('Section not found.')
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'member', 'tick a note')
	if (document.kind !== 'pathway') return refuse('A template’s notes are ticked in its pathways.')
	if (row.ownership === 'shared' && row.coreSectionId) {
		const core = await coreNotesOf(lc, row.coreSectionId)
		if (!core.some((n) => n.id === input.noteId)) return refuse('That note is not in this section.')
		const { [input.noteId]: _was, ...others } = parseTicks(row.ticksJson)
		const ticks = input.done
			? { ...others, [input.noteId]: { by: input.by, at: Date.now() } }
			: others
		await lc.d
			.update(schema.sections)
			.set({ ticksJson: Object.keys(ticks).length > 0 ? ticks : null })
			.where(eq(schema.sections.id, row.id))
		return withTicks(core, ticks)
	}
	const notes = parseNotes(row.notesJson)
	if (!notes.some((n) => n.id === input.noteId)) return refuse('That note is not in this section.')
	const next = notes.map((n) => {
		if (n.id !== input.noteId) return n
		const { done: _done, doneBy: _by, doneAt: _at, ...rest } = n
		return input.done ? { ...rest, done: true, doneBy: input.by, doneAt: Date.now() } : rest
	})
	await lc.d.update(schema.sections).set({ notesJson: next }).where(eq(schema.sections.id, row.id))
	return next
}

function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = []
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
	return out
}
