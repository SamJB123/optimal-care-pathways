/**
 * Server functions over documents: the first-run bootstrap of the central organisation,
 * the SSR snapshots the live topics take over from, and creating a pathway from the
 * template's core document.
 *
 * Every function runs behind the kit's auth middleware (context.userId is the verified
 * caller) and re-checks the caller's role per call through the auth worker.
 */

import { createServerFn } from '@tanstack/solid-start'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { principleAddresses } from '#/api/principle-addresses.ts'
import { blockTargets, refsIn } from '#/content/block-refs.ts'
import {
	citationNumbers,
	citedBody,
	type DerivedView,
	pathwayMapView,
	sectionLabels,
	timeframeRows,
} from '#/content/derived.ts'
import { layeredBody } from '#/content/layers.ts'
import { parseNotes, type SectionNote } from '#/content/notes.ts'
import { publishableHash } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { inGroups, schema } from '#/db/index.ts'
import { publishDocumentRows } from '#/lib/live-publish.ts'
import {
	type DocumentWireRow,
	documentWireRow,
	type SectionWireRow,
	sectionWireRow,
} from '#/lib/live-topics.ts'
import { outlineOrder } from '#/lib/outline.ts'
import { OCP_NAMESPACE, organisationNameOf, ROLE_LADDER, type Role, roles } from '#/lib/roles.ts'
import type { WordSection } from '#/template/extract/word-source.ts'
import { glossaryView } from '#/template/glossary.ts'
import { guideSources } from '#/template/guide-drawn.ts'
import { TEMPLATES, templateById } from '#/template/templates.ts'
import { openSuggestionsOnCore } from '#/update/change-requests.ts'
import { ownBlocks } from '#/update/review-state.ts'
import * as access from './access.ts'
import { CENTRAL_ORG_NAME, CENTRAL_ORG_SLUG } from './access.ts'
import { partSections, type RestingBody, restingBodiesOf } from './bodies.ts'
import { citationView } from './citation-style.ts'
import { envOf, requireUser } from './env.ts'
import { reindex } from './search-index.ts'
import { claimCentralLead } from './team.ts'
import { teamOfEnv } from './team-env.ts'
import { templateWordSource } from './word-source.ts'

/** The central organisation's id in this request's environment (see access.ts). */
async function centralOrgId(): Promise<string | null> {
	const { env, d } = await envOf()
	return access.centralOrgId(env.AUTH, d)
}

/** The caller's role on a document owned by `orgId`: the one rule, from access.ts. */
async function roleOn(userId: string, orgId: string): Promise<Role | null> {
	const { env, d } = await envOf()
	return access.documentRoleOf(env.AUTH, d, userId, orgId)
}

async function requireCentralMember(userId: string): Promise<string> {
	const central = await centralOrgId()
	if (!central) throw new Error('The central organisation has not been set up yet.')
	const { env } = await envOf()
	if (!(await roles.roleOf(env.AUTH, userId, central)))
		throw new Error('Only members of the central organisation may do that.')
	return central
}

/**
 * First run: the caller's email is listed in ADMIN_EMAILS, so they create the central
 * organisation, the core documents become its own, and the caller becomes its lead while
 * it has none. Idempotent: later admins listed in the var are added as members.
 */
export const bootstrapCentral = createServerFn({ method: 'POST' }).handler(async ({ context }) => {
	const userId = requireUser(context.userId)
	const { env, d } = await envOf()
	const user = await env.AUTH.getUserById(userId)
	const admins = (env.ADMIN_EMAILS ?? '')
		.split(',')
		.map((email) => email.trim().toLowerCase())
		.filter(Boolean)
	if (!user?.email || !admins.includes(user.email.toLowerCase())) {
		throw new Error('Your email is not listed as an administrator of this deployment.')
	}
	const org = await env.AUTH.ensureOrganization({
		slug: CENTRAL_ORG_SLUG,
		name: CENTRAL_ORG_NAME,
		namespace: OCP_NAMESPACE,
	})
	const adopted = await d
		.update(schema.documents)
		.set({ orgId: org.id })
		.where(eq(schema.documents.kind, 'core'))
		.returning()
	void publishDocumentRows(adopted)
	// Membership of the central organisation is what makes a publisher (decision 11), and
	// on the core documents the role inside it is the role: the first administrator
	// becomes its lead, so core content has someone who may review it and manage its
	// team. Later administrators join as members; the lead appoints roles from there.
	const lead = await claimCentralLead(await teamOfEnv(), userId, org.id)
	if (!lead && !(await env.AUTH.getOrgMembershipById(userId, org.id, OCP_NAMESPACE)))
		await env.AUTH.addOrgMember(userId, CENTRAL_ORG_SLUG, OCP_NAMESPACE)
	return { organizationId: org.id, adoptedCoreDocuments: adopted.length, lead }
})

/** Where a document stands, for a list: its published version and whether a review is open. */
export type DocumentListState = { publishedVersionNo: number | null; reviewOpen: boolean }

/** The caller's documents for first paint; the live documents topic takes over. */
export const documentsSnapshot = createServerFn({ method: 'GET' }).handler(
	async ({
		context,
	}): Promise<{
		documents: DocumentWireRow[]
		central: boolean
		/** The core documents wait for the central organisation (a fresh deployment, or a
		 *  re-seed): the first-run door is to be offered. */
		setUp: boolean
		roles: Record<string, Role>
		states: Record<string, DocumentListState>
	}> => {
		const userId = requireUser(context.userId)
		const { env, d } = await envOf()
		const memberships = await env.AUTH.listUserOrgs(userId, OCP_NAMESPACE)
		const orgIds = memberships.map((m) => m.organizationId)
		const central = await centralOrgId()
		const isCentral = central !== null && orgIds.includes(central)
		const rows = isCentral
			? await d.select().from(schema.documents)
			: orgIds.length === 0
				? []
				: await d.select().from(schema.documents).where(inArray(schema.documents.orgId, orgIds))
		const roleByOrg = new Map(
			memberships.map((m) => [m.organizationId, ROLE_LADDER.find((r) => r === m.role) ?? null]),
		)
		const roleEntries: [string, Role][] = []
		for (const row of rows) {
			const role = roleByOrg.get(row.orgId) ?? (isCentral ? 'admin' : null)
			if (role) roleEntries.push([row.id, role])
		}
		const published = await d
			.select({
				documentId: schema.publishedVersions.documentId,
				versionNo: schema.publishedVersions.versionNo,
			})
			.from(schema.publishedVersions)
		const openReviews = await d
			.select({ documentId: schema.reviewState.documentId })
			.from(schema.reviewState)
			.innerJoin(schema.versions, eq(schema.versions.id, schema.reviewState.versionId))
			.where(
				and(
					eq(schema.versions.status, 'draft'),
					isNull(schema.reviewState.decision),
					eq(schema.reviewState.superseded, 0),
				),
			)
		const open = new Set(openReviews.map((r) => r.documentId))
		const publishedNo = new Map(published.map((p) => [p.documentId, p.versionNo]))
		return {
			documents: rows.map(documentWireRow),
			central: isCentral,
			setUp: central === null,
			roles: Object.fromEntries(roleEntries),
			states: Object.fromEntries(
				rows.map((row) => [
					row.id,
					{ publishedVersionNo: publishedNo.get(row.id) ?? null, reviewOpen: open.has(row.id) },
				]),
			),
		}
	},
)

type SectionRow = typeof schema.sections.$inferSelect

/** The Principles core document's principle sections (the ones with an icon), for the
 *  map's footer cards (decision 73); null before the Principles document exists. */
async function principlesCards(): Promise<{
	documentId: string
	sections: { address: string; title: string | null; icon: string | null }[]
} | null> {
	const { d } = await envOf()
	const template = TEMPLATES.find((t) => t.kind === 'principles')
	if (!template) return null
	const doc = (
		await d
			.select({ id: schema.documents.id })
			.from(schema.documents)
			.where(
				and(
					eq(schema.documents.kind, 'core'),
					eq(schema.documents.templateId, template.templateId),
				),
			)
			.limit(1)
	)[0]
	if (!doc) return null
	const rows = await d
		.select({
			address: schema.sections.address,
			title: schema.sections.title,
			icon: schema.sections.icon,
			orderIndex: schema.sections.orderIndex,
			parentId: schema.sections.parentId,
		})
		.from(schema.sections)
		.where(eq(schema.sections.documentId, doc.id))
	return {
		documentId: doc.id,
		sections: rows
			.filter((r) => r.parentId === null && r.icon !== null)
			.sort((a, b) => a.orderIndex - b.orderIndex)
			.map((r) => ({ address: r.address, title: r.title, icon: r.icon })),
	}
}

/** The views a page derives from a document's bodies (decisions 15, 50, 72), computed
 *  over the RESOLVED bodies — a shared section counts its core section's citations and
 *  timeframes — in outline order. */
async function derivedFor(
	document: { id: string; templateId: string; kind: 'core' | 'pathway'; audience: string },
	rows: SectionRow[],
): Promise<DerivedView> {
	const { d } = await envOf()
	const coreIds = rows.flatMap((r) =>
		r.ownership === 'shared' && r.coreSectionId ? [r.coreSectionId] : [],
	)
	const coreBodies = new Map<string, JsonNode | null>()
	if (coreIds.length > 0) {
		const cores = await inGroups(coreIds, (group) =>
			d
				.select({ id: schema.sections.id, bodyJson: schema.sections.bodyJson })
				.from(schema.sections)
				.where(inArray(schema.sections.id, group)),
		)
		for (const c of cores) coreBodies.set(c.id, c.bodyJson ?? null)
	}
	// A shared section reads as core's body with the pathway's layers over it (161): its own
	// citations, fills and timeframes count, as the page shows them.
	const resolvedBody = (r: SectionRow) =>
		r.ownership === 'shared' && r.coreSectionId
			? layeredBody(coreBodies.get(r.coreSectionId) ?? null, r.layersJson)
			: (r.bodyJson ?? null)
	const ordered = outlineOrder(rows)
		.filter((r) => !r.hidden && !r.apparatus)
		.map((r) => ({
			stepNumber: r.stepNumber,
			address: r.address,
			printedNumber: r.printedNumber,
			title: r.title,
			titleCitations: r.titleCitations ?? [],
			body: resolvedBody(r),
		}))
	const cited = ordered.map((s) => citedBody(s.titleCitations, s.body))
	const topology = TEMPLATES.find((t) => t.templateId === document.templateId)?.map ?? null
	const map = topology
		? pathwayMapView({
				documentId: document.id,
				topology,
				sections: rows
					.filter((r) => !r.hidden && !r.apparatus)
					.map((r) => ({
						id: r.id,
						parentId: r.parentId,
						address: r.address,
						title: r.title,
						printedNumber: r.printedNumber,
						stepNumber: r.stepNumber,
						updatedAt: r.updatedAt?.getTime() ?? null,
						body: resolvedBody(r),
					})),
				principles: await principlesCards(),
			})
		: null
	const referenceNumbers = citationNumbers(cited)
	// The blocks this document's references show (L-8), for the workspace to draw them.
	const blocks = blockTargets(
		rows.map((r) => ({ address: r.address, title: r.title, own: ownBlocks(r, resolvedBody(r)) })),
		new Set(rows.flatMap((r) => refsIn(resolvedBody(r)))),
	)
	return {
		referenceNumbers,
		timeframes: timeframeRows(ordered),
		map,
		sections: sectionLabels(rows),
		...(Object.keys(blocks).length > 0 ? { blocks } : {}),
		documentId: document.id,
		// A link to a Principle goes where the Principles have it now (P-5).
		principles: await principleAddresses(d),
		// Where a pathway's guide timeframe boxes draw their words from (Q-2).
		...(document.kind === 'pathway' ? { drawnFrom: guideSources(document.audience, ordered) } : {}),
		// A term links to its glossary entry (V-5).
		glossary: glossaryView(
			rows
				.filter((r) => !r.hidden && !r.apparatus)
				.map((r) => ({ key: r.key, body: resolvedBody(r) })),
		).glossary,
		// One style for the whole document, its template revision's (V-8).
		...(await citationView(d, document.templateId, Object.keys(referenceNumbers))),
	}
}

/** One document's outline for first paint; the live sections topic takes over. */
export const sectionsSnapshot = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: z.string().min(1).max(64) }))
	.handler(
		async ({
			data,
			context,
		}): Promise<{
			document: DocumentWireRow
			sections: SectionWireRow[]
			role: Role
			derived: DerivedView
		}> => {
			const userId = requireUser(context.userId)
			const { d } = await envOf()
			const document = (
				await d
					.select()
					.from(schema.documents)
					.where(eq(schema.documents.id, data.documentId))
					.limit(1)
			)[0]
			if (!document) throw new Error('Document not found.')
			const role = await roleOn(userId, document.orgId)
			if (!role) throw new Error('You are not a member of this document.')
			const sections = await d
				.select()
				.from(schema.sections)
				.where(eq(schema.sections.documentId, data.documentId))
			return {
				document: documentWireRow(document),
				sections: sections.map(sectionWireRow),
				role,
				derived: await derivedFor(document, sections),
			}
		},
	)

/** The resting body of a section the caller may read (server/bodies.ts): its own, or,
 *  for a shared section, the core section's body as PUBLISHED (its draft while the core
 *  has never published — decision 98). */
export const sectionBody = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ sectionId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }): Promise<RestingBody> => {
		const userId = requireUser(context.userId)
		const { d } = await envOf()
		const section = (
			await d.select().from(schema.sections).where(eq(schema.sections.id, data.sectionId)).limit(1)
		)[0]
		if (!section) throw new Error('Section not found.')
		const document = (
			await d
				.select({ orgId: schema.documents.orgId })
				.from(schema.documents)
				.where(eq(schema.documents.id, section.documentId))
				.limit(1)
		)[0]
		if (!document || !(await roleOn(userId, document.orgId)))
			throw new Error('You are not a member of this document.')
		const found = (await restingBodiesOf(d, [section]))[section.id]
		return found ?? { body: null, notes: [], coreSource: null, core: null, drift: [] }
	})

/** The resting bodies of every section in one part of a document, by section id — the
 *  part page's loader, so the page is laid out whole at first paint and a link into a
 *  section lands where the section is. Empty for a part the document does not have. */
export const partBodies = createServerFn({ method: 'GET' })
	.inputValidator(
		z.object({ documentId: z.string().min(1).max(64), part: z.string().min(1).max(64) }),
	)
	.handler(async ({ data, context }): Promise<Record<string, RestingBody>> => {
		const userId = requireUser(context.userId)
		const { d } = await envOf()
		const document = (
			await d
				.select({ orgId: schema.documents.orgId })
				.from(schema.documents)
				.where(eq(schema.documents.id, data.documentId))
				.limit(1)
		)[0]
		if (!document || !(await roleOn(userId, document.orgId)))
			throw new Error('You are not a member of this document.')
		const rows = await d
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.documentId, data.documentId))
		return restingBodiesOf(d, partSections(rows, data.part))
	})

/** A section as the review page shows it: the outline row with its resting body, and the
 *  Word paragraph its heading was read from (T-10). */
export type ReviewSectionRow = SectionWireRow & {
	body: JsonNode | null
	notes: SectionNote[]
	source: string | null
}

/**
 * Everything the review page needs in one call: a core document's sections with their
 * bodies, in outline order, and the template's Word file they were read from. Central
 * members only — the page compares core content with Cancer Australia's own templates.
 */
export const reviewSnapshot = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: z.string().min(1).max(64) }))
	.handler(
		async ({
			data,
			context,
		}): Promise<{
			document: DocumentWireRow
			sourceFile: string
			sections: ReviewSectionRow[]
			derived: DerivedView
		}> => {
			const userId = requireUser(context.userId)
			await requireCentralMember(userId)
			const { d } = await envOf()
			const document = (
				await d
					.select()
					.from(schema.documents)
					.where(eq(schema.documents.id, data.documentId))
					.limit(1)
			)[0]
			if (!document) throw new Error('Document not found.')
			if (document.kind !== 'core')
				throw new Error(
					'The review page compares core documents with the templates they came from.',
				)
			const template = (
				await d
					.select()
					.from(schema.templates)
					.where(eq(schema.templates.id, document.templateId))
					.limit(1)
			)[0]
			if (!template) throw new Error('The document names a template that does not exist.')
			const rows = await d
				.select()
				.from(schema.sections)
				.where(eq(schema.sections.documentId, data.documentId))
			return {
				document: documentWireRow(document),
				sourceFile: template.sourceFile,
				sections: outlineOrder(rows).map((row) => ({
					...sectionWireRow(row),
					body: row.bodyJson ?? null,
					// The template as Word prints it: its notes where they stood (decision 177).
					notes: parseNotes(row.notesJson),
					source: row.source,
				})),
				derived: await derivedFor(document, rows),
			}
		},
	)

/** A core section's source in its template's Word file, as the review page shows it beside
 *  the section (T-10): null when the section names no Word heading, or the file has none of
 *  that id. */
export type SectionWordSource = {
	/** The template it was read from, by key (its figures are served under it). */
	templateKey: string
	sourceFile: string
	section: WordSection | null
}

/** One core section's Word source, read from the template's Word file in the worker.
 *  Central members only, as the review page is. */
export const sectionWordSource = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ sectionId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }): Promise<SectionWordSource> => {
		const userId = requireUser(context.userId)
		await requireCentralMember(userId)
		const { d } = await envOf()
		const row = (
			await d
				.select({
					source: schema.sections.source,
					kind: schema.documents.kind,
					templateId: schema.documents.templateId,
				})
				.from(schema.sections)
				.innerJoin(schema.documents, eq(schema.documents.id, schema.sections.documentId))
				.where(eq(schema.sections.id, data.sectionId))
				.limit(1)
		)[0]
		if (!row) throw new Error('Section not found.')
		if (row.kind !== 'core')
			throw new Error('Only a core section is read from a template’s Word file.')
		const template = templateById(row.templateId)
		return {
			templateKey: template.key,
			sourceFile: template.sourceFile,
			section: row.source ? templateWordSource(template, row.source) : null,
		}
	})

/** What an event records beside its kind: plain JSON values. */
export type EventDetail = Record<string, string | number | boolean | null>

/** An activity line, as the hub's feed shows it. */
export type ActivityRow = {
	id: string
	kind: string
	actorName: string
	at: number
	detail: EventDetail | null
}

const eventDetail = (value: unknown): EventDetail | null => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
	const out: EventDetail = {}
	for (const [key, v] of Object.entries(value))
		if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
			out[key] = v
	return out
}

/**
 * The hub's activity beside the map (decision 78), and on a core document the pathways'
 * open suggestions on its sections (the map's steps count them); the document's versions
 * and review come from `documentState` (lifecycle-fns.ts). Members of the document only.
 */
export const hubSnapshot = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: z.string().min(1).max(64) }))
	.handler(
		async ({
			data,
			context,
		}): Promise<{
			activity: ActivityRow[]
			legacy: { slug: string; title: string; edition: string | null } | null
			pathwaySuggestions: Record<string, number>
		}> => {
			const userId = requireUser(context.userId)
			const { d } = await envOf()
			const document = (
				await d
					.select({ orgId: schema.documents.orgId, kind: schema.documents.kind })
					.from(schema.documents)
					.where(eq(schema.documents.id, data.documentId))
					.limit(1)
			)[0]
			if (!document) throw new Error('Document not found.')
			if (!(await roleOn(userId, document.orgId)))
				throw new Error('You are not a member of this document.')
			const [activity, legacy, pathwaySuggestions] = await Promise.all([
				d
					.select()
					.from(schema.events)
					.where(eq(schema.events.documentId, data.documentId))
					.orderBy(desc(schema.events.at))
					.limit(30),
				// The previous edition this document was drafted from, as its PDF printed it.
				d
					.select({
						slug: schema.legacyDocuments.slug,
						title: schema.legacyDocuments.title,
						edition: schema.legacyDocuments.edition,
					})
					.from(schema.sections)
					.innerJoin(schema.sectionOrigins, eq(schema.sectionOrigins.sectionId, schema.sections.id))
					.innerJoin(
						schema.legacySections,
						eq(schema.legacySections.id, schema.sectionOrigins.legacySectionId),
					)
					.innerJoin(
						schema.legacyDocuments,
						eq(schema.legacyDocuments.id, schema.legacySections.documentId),
					)
					.where(eq(schema.sections.documentId, data.documentId))
					.limit(1),
				document.kind === 'core' ? openSuggestionsOnCore(d, data.documentId) : Promise.resolve({}),
			])
			return {
				pathwaySuggestions,
				legacy: legacy[0] ?? null,
				activity: activity.map((e) => ({
					id: e.id,
					kind: e.kind,
					actorName: e.actorName,
					at: e.at.getTime(),
					detail: eventDetail(e.detail),
				})),
			}
		},
	)

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * A new pathway from the template kind's core document: its own organisation (the
 * caller becomes its lead) and the core spine section for section, every section held
 * block by block over core's (decisions 161, 186), carrying the template's rule for it:
 * shared core content, or the pathway's to write. Nothing of core is copied.
 */
export const createPathway = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			kind: z.enum(['cancer', 'population']),
			title: z.string().trim().min(1).max(200),
			subject: z.string().trim().min(1).max(120),
			slug: z.string().trim().regex(slugPattern).min(2).max(64),
			accent: z
				.string()
				.regex(/^#[0-9a-fA-F]{6}$/)
				.transform((v) => v.toLowerCase()),
		}),
	)
	.handler(async ({ data, context }) => {
		const userId = requireUser(context.userId)
		await requireCentralMember(userId)
		const { env, d } = await envOf()
		const core = (
			await d
				.select()
				.from(schema.documents)
				.where(and(eq(schema.documents.kind, 'core'), eq(schema.documents.audience, data.kind)))
				.limit(1)
		)[0]
		if (!core) throw new Error(`No core document for ${data.kind} pathways has been seeded.`)
		const created = await env.AUTH.createOrganizationForUser(userId, {
			name: organisationNameOf(data.title),
			slug: data.slug,
			namespace: OCP_NAMESPACE,
		})
		if (!created.ok)
			throw new Error(`Could not create the pathway's organisation: ${created.error}.`)

		const documentId = crypto.randomUUID()

		// Shared content is stored once (decision 118): the pathway copies NO references —
		// its bodies cite the core's rows by id — and no body. What it writes is its layers.
		const coreSections = (
			await d.select().from(schema.sections).where(eq(schema.sections.documentId, core.id))
		).filter((s) => !s.apparatus && !s.instructions)
		const sectionIds = new Map(coreSections.map((s) => [s.id, crypto.randomUUID()]))
		// A shared section renders the core body as published (its draft while the core has
		// never published): its change hash starts from that.
		const corePublished = new Map(
			(
				await d
					.select({
						sectionId: schema.publishedSections.sectionId,
						bodyJson: schema.publishedSections.bodyJson,
					})
					.from(schema.publishedSections)
					.where(eq(schema.publishedSections.documentId, core.id))
			).map((p) => [p.sectionId, p.bodyJson ?? null]),
		)
		const rows = await Promise.all(
			coreSections.map(async (s) => {
				const renders = corePublished.has(s.id)
					? (corePublished.get(s.id) ?? null)
					: (s.bodyJson ?? null)
				return {
					id: sectionIds.get(s.id) ?? s.id,
					documentId,
					parentId: s.parentId ? (sectionIds.get(s.parentId) ?? null) : null,
					address: s.address,
					// The core section's key: a cross-reference in either finds this section.
					key: s.key,
					canonical: s.canonical,
					printedNumber: s.printedNumber,
					title: s.title,
					headingLevel: s.headingLevel,
					orderIndex: s.orderIndex,
					stepNumber: s.stepNumber,
					ownership: 'shared' as const,
					coreSectionId: s.id,
					// The template's rule for it (decision 186): its marks and its editor follow it.
					pathwayOwnership: s.pathwayOwnership,
					pointOfCare: s.pointOfCare,
					bodyJson: null,
					// Core's notes are read where they stand, this pathway's ticks kept beside its
					// layers (decision 177).
					notesJson: null,
					draftHash: await publishableHash(renders, data.subject),
				}
			}),
		)
		// One atomic D1 batch: the document, its first draft version, its sections — all or
		// nothing. D1 binds at most 100 parameters per statement, so rows go in small groups.
		const chunk = <T>(items: T[], size: number): T[][] => {
			const out: T[][] = []
			for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
			return out
		}
		const [document] = await d
			.batch([
				d
					.insert(schema.documents)
					.values({
						id: documentId,
						kind: 'pathway',
						templateId: core.templateId,
						orgId: created.organizationId,
						slug: data.slug,
						title: data.title,
						subject: data.subject,
						audience: data.kind,
						accent: data.accent,
					})
					.returning(),
				d.insert(schema.versions).values({
					id: crypto.randomUUID(),
					documentId,
					status: 'draft',
					versionNo: 1,
					createdBy: userId,
				}),
				...chunk(rows, 6).map((group) => d.insert(schema.sections).values(group)),
			])
			.then(([first]) => first)

		if (document) void publishDocumentRows([document])
		await reindex(
			d,
			rows.map((r) => ({ ...r, body: r.bodyJson })),
		)
		return { documentId, organizationId: created.organizationId }
	})
