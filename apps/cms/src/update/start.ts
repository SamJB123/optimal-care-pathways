/**
 * "Start an update" (U-6, decision 192): a pathway with no update under way is its printed
 * edition, with no draft. Its lead, or the central team, starts its update when its own
 * process begins: the CMS migrates the edition as last published (its layout reader's model,
 * kept in the files bucket) into the template revision current now (the core document as it
 * stands, published words where it has published), with the central team's migration rules,
 * freezes the opening as the update's baseline and opens the draft from it.
 */

import { and, eq, getTableColumns, isNull } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { normalBody } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { mapLegacy } from '#/legacy/map-legacy.ts'
import { OCP_NAMESPACE } from '#/lib/roles.ts'
import { documentOf, type Lifecycle, record, refuse, roleOn } from '#/server/lifecycle.ts'
import type { ExtractedDocument } from '#/template/extract/model.ts'
import type { SectionRow as CoreSectionRow, SeedResult } from '#/template/rows.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { openingOf } from './opening.ts'
import type { MigrationRule } from './rules.ts'

/** D1 binds at most 100 parameters to a statement: rows go in groups that fit, counted by the
 *  table's columns (an insert binds every one). */
const groupsOf = <T extends Record<string, unknown>>(
	table: SQLiteTable,
	rows: readonly T[],
): T[][] => {
	if (rows.length === 0) return []
	const columns = Math.max(1, Object.keys(getTableColumns(table)).length)
	const size = Math.max(1, Math.floor(99 / columns))
	const out: T[][] = []
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size))
	return out
}

/** Whether the user may start this pathway's update: its lead, or a member of the central
 *  organisation. */
async function mayStart(
	lc: Lifecycle,
	userId: string,
	document: typeof schema.documents.$inferSelect,
) {
	const role = await roleOn(lc, userId, document)
	if (role === 'owner') return true
	const central = await lc.centralOrgId()
	return (
		central !== null &&
		(await lc.auth.getOrgMembershipById(userId, central, OCP_NAMESPACE)) !== null
	)
}

/** The core document of the pathway's template, as a migration reads it. */
async function coreOf(lc: Lifecycle, templateId: string): Promise<SeedResult> {
	const template = (
		await lc.d.select().from(schema.templates).where(eq(schema.templates.id, templateId)).limit(1)
	)[0]
	if (!template) refuse('The pathway’s template is not in the CMS.')
	const core = (
		await lc.d
			.select()
			.from(schema.documents)
			.where(and(eq(schema.documents.kind, 'core'), eq(schema.documents.templateId, templateId)))
			.limit(1)
	)[0]
	if (!core) refuse('The template’s core document is not in the CMS.')
	const rows = await lc.d
		.select()
		.from(schema.sections)
		.where(eq(schema.sections.documentId, core.id))
	// Where core has published, its pathways read its published words (L-3).
	const published = new Map(
		(
			await lc.d
				.select({
					sectionId: schema.publishedSections.sectionId,
					bodyJson: schema.publishedSections.bodyJson,
				})
				.from(schema.publishedSections)
				.where(eq(schema.publishedSections.documentId, core.id))
		).map((r) => [r.sectionId, r.bodyJson]),
	)
	const sections: CoreSectionRow[] = rows.map((r) => ({
		id: r.id,
		documentId: r.documentId,
		parentId: r.parentId,
		address: r.address,
		key: r.key,
		source: r.source,
		canonical: r.canonical,
		printedNumber: r.printedNumber,
		title: r.title,
		headingLevel: r.headingLevel,
		orderIndex: r.orderIndex,
		stepNumber: r.stepNumber,
		ownership: 'owned',
		pathwayOwnership: r.pathwayOwnership ?? 'shared',
		apparatus: r.apparatus,
		instructions: r.instructions,
		bodyJson: normalBody(published.get(r.id) ?? r.bodyJson ?? { type: 'doc', content: [] }),
		notes: r.notesJson ?? [],
		icon: r.icon,
		titleCitations: r.titleCitations ?? [],
		pointOfCare: r.pointOfCare,
	}))
	return {
		template: {
			id: template.id,
			kind: template.kind,
			label: template.label ?? '',
			sourceFile: template.sourceFile ?? '',
			issuedOn: template.issuedOn ?? '',
			pageCount: null,
		},
		document: {
			id: core.id,
			kind: 'core',
			templateId,
			orgId: core.orgId,
			slug: core.slug,
			title: core.title,
			subject: core.subject,
			audience: core.audience,
			accent: core.accent,
		},
		sections,
		references: [],
		stats: {
			checkItems: 0,
			citations: 0,
			footnotes: 0,
			timeframes: 0,
			guidance: 0,
			boxes: 0,
			variants: 0,
			tables: 0,
			figures: 0,
			links: 0,
			placeholders: 0,
			resources: 0,
		},
	} as SeedResult
}

export async function startUpdate(
	lc: Lifecycle,
	files: Pick<R2Bucket, 'get'>,
	input: { documentId: string; userId: string },
): Promise<{ sections: number; passages: Record<string, number> }> {
	const document = await documentOf(lc, input.documentId)
	if (document.kind !== 'pathway') refuse('Only a pathway has an update to start.')
	if (!(await mayStart(lc, input.userId, document)))
		refuse('Only the pathway’s lead or the central team may start its update.')
	const started = await lc.d
		.select({ id: schema.sections.id })
		.from(schema.sections)
		.where(eq(schema.sections.documentId, document.id))
		.limit(1)
	if (started.length > 0) refuse('This pathway’s update is already under way.')
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === document.slug)
	if (!pathway) refuse('This pathway has no printed edition to start from.')
	const legacy = (
		await lc.d
			.select()
			.from(schema.legacyDocuments)
			.where(eq(schema.legacyDocuments.slug, pathway.slug))
			.limit(1)
	)[0]
	if (!legacy?.modelKey) refuse('The printed edition’s reading is not in the store.')
	const object = await files.get(legacy.modelKey)
	if (!object) refuse('The printed edition’s reading is not in the store.')
	const model = (await object.json()) as ExtractedDocument
	if (!document.templateId) refuse('The pathway follows no template.')
	const core = await coreOf(lc, document.templateId)
	const rules: MigrationRule[] = (
		await lc.d.select().from(schema.migrationRules).where(isNull(schema.migrationRules.retiredAt))
	).map((r) => ({
		id: r.id,
		heading: r.heading,
		opens: r.opens,
		sentences: r.sentences,
		why: r.why,
		decidedBy: r.decidedBy,
		decidedOn: r.decidedOn,
		recordedIn: r.recordedIn,
	}))
	const result = mapLegacy({
		model,
		pathway,
		core,
		id: deterministicId,
		orgId: document.orgId,
		actorId: input.userId,
		...(legacy.pdfKey ? { pdfKey: legacy.pdfKey } : {}),
		rules,
	})
	if (result.document.id !== document.id)
		refuse('The printed edition is not this pathway’s: its migration names another document.')
	const opening = await openingOf({
		result,
		coreBodies: new Map(core.sections.map((s) => [s.id, s.bodyJson])),
		actorId: input.userId,
		at: new Date(),
		id: deterministicId,
	})
	// One batch: the draft, its baseline, its references, origins and passages. An empty draft
	// version opening the workspace made before the update started (ensureDraft) gives way.
	const d = lc.d
	const statements = [
		d
			.delete(schema.versions)
			.where(and(eq(schema.versions.documentId, document.id), eq(schema.versions.status, 'draft'))),
		...groupsOf(schema.references, opening.references).map((g) =>
			d.insert(schema.references).values(g).onConflictDoNothing(),
		),
		...groupsOf(schema.sections, opening.sections).map((g) => d.insert(schema.sections).values(g)),
		...groupsOf(schema.versions, opening.versions).map((g) => d.insert(schema.versions).values(g)),
		...groupsOf(schema.versionSections, opening.baseline).map((g) =>
			d.insert(schema.versionSections).values(g),
		),
		...groupsOf(schema.sectionOrigins, opening.origins).map((g) =>
			d.insert(schema.sectionOrigins).values(g).onConflictDoNothing(),
		),
		...groupsOf(schema.migrationPassages, opening.passages).map((g) =>
			d.insert(schema.migrationPassages).values(g),
		),
	]
	const [first, ...rest] = statements
	if (first) await d.batch([first, ...rest])
	const passages: Record<string, number> = {}
	for (const p of opening.passages) passages[p.state] = (passages[p.state] ?? 0) + 1
	await record(lc, document.id, 'update.started', input.userId, {
		sections: opening.sections.length,
		passages,
	})
	return { sections: opening.sections.length, passages }
}

/** Whether a pathway's update is under way: it has a draft to work on. */
export async function updateStarted(lc: Lifecycle, documentId: string): Promise<boolean> {
	const rows = await lc.d
		.select({ id: schema.sections.id })
		.from(schema.sections)
		.where(eq(schema.sections.documentId, documentId))
		.limit(1)
	return rows.length > 0
}
