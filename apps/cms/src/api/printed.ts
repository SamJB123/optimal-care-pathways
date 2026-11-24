/**
 * A pathway's printed edition as the public API serves it (decision 198). Until a pathway
 * publishes an edition in the template, its printed edition is its published record
 * (decision 166): every door reads it through the same operations, as version 1, its
 * sections as the layout reader read them off the PDF (`legacy_sections`).
 *
 * A printed section is addressed by the print's own key ("step-3/staging"), has no stable
 * template key, and is the pathway's own throughout. The print's "Summary" chapter is its
 * quick reference guide (its pages 7–10), read apart from the document as a template guide is
 * (Q-4). Nothing is stored rendered: a body is rendered when a caller asks for it.
 */

import { eq, inArray } from 'drizzle-orm'
import { citationNumbers, type DerivedView, emptyDerived } from '#/content/derived.ts'
import { bodyToMarkdown } from '#/content/markdown.ts'
import { renderBodyHtml } from '#/content/render-html.tsx'
import { type Db, schema } from '#/db/index.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { outlineOrder } from '#/lib/outline.ts'
import type { FrozenSection, Part } from './published.ts'

/** The printed edition's version number: an update's baseline, the print migrated, is
 *  version 1 and its draft version 2 (decision 192), so the print itself reads as 1. */
export const PRINTED_VERSION_NO = 1

export interface PrintedSource {
	legacyDocumentId: string
	/** As the edition names itself ("Second edition"); null where the print names none. */
	edition: string | null
	publishedAt: Date | null
	/** The PDF as printed, by its key in the files bucket. */
	pdfKey: string | null
}

/** What stands where a version's id stands, for a printed edition (the search index's
 *  rows carry it). */
export const printedVersionId = (source: PrintedSource): string =>
	`printed:${source.legacyDocumentId}`

const sourceOf = (row: typeof schema.legacyDocuments.$inferSelect): PrintedSource => {
	const at = row.publicationDate ? new Date(row.publicationDate) : null
	return {
		legacyDocumentId: row.id,
		edition: row.edition,
		publishedAt: at && !Number.isNaN(at.getTime()) ? at : null,
		pdfKey: row.pdfKey,
	}
}

/** Every pathway's printed edition, by the pathway's own slug. */
export async function printedSources(d: Db): Promise<Map<string, PrintedSource>> {
	const rows = await d.select().from(schema.legacyDocuments)
	const bySlug = new Map(rows.map((r) => [r.slug, r]))
	const out = new Map<string, PrintedSource>()
	for (const pathway of LEGACY_PATHWAYS) {
		const row = bySlug.get(pathway.slug)
		if (row) out.set(pathway.pathwaySlug, sourceOf(row))
	}
	return out
}

/** The printed edition of the pathway whose own slug this is, or null (a core document, a
 *  pathway born in the CMS). */
export async function printedSourceOf(d: Db, slug: string): Promise<PrintedSource | null> {
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === slug)
	if (!pathway) return null
	const row = (
		await d
			.select()
			.from(schema.legacyDocuments)
			.where(eq(schema.legacyDocuments.slug, pathway.slug))
			.limit(1)
	)[0]
	return row ? sourceOf(row) : null
}

/** The pathway documents that have a printed edition, each with it. */
export async function printedDocuments(
	d: Db,
): Promise<{ document: typeof schema.documents.$inferSelect; source: PrintedSource }[]> {
	const sources = await printedSources(d)
	if (sources.size === 0) return []
	const documents = await d
		.select()
		.from(schema.documents)
		.where(inArray(schema.documents.slug, [...sources.keys()]))
	return documents.flatMap((document) => {
		const source = sources.get(document.slug)
		return source && document.kind === 'pathway' ? [{ document, source }] : []
	})
}

const STEP_PARTS = ['1', '2', '3', '4', '5', '6', '7'] as const

/** The part a printed section is read in, by its key and its place: the "Summary" chapter
 *  is the guide; a step's sections are keyed under it ("step-3", "step-3/staging"); what
 *  comes before Step 1 is front matter, what comes after Step 7 back matter. */
function printedParts(keys: readonly string[]): Part[] {
	let seenStep = false
	return keys.map((key): Part => {
		if (key === 'summary' || key.startsWith('summary/')) return 'guide'
		const number = /^step-([1-7])(?:\/|$)/.exec(key)?.[1]
		const step = STEP_PARTS.find((p) => p === number)
		if (step) seenStep = true
		return step ?? (seenStep ? 'back' : 'front')
	})
}

/** A printed edition's sections in reading order, in the shape a published version's
 *  sections have, each with its part and its renderer. */
export async function printedSections(d: Db, source: PrintedSource): Promise<FrozenSection[]> {
	const rows = outlineOrder(
		await d
			.select()
			.from(schema.legacySections)
			.where(eq(schema.legacySections.documentId, source.legacyDocumentId)),
	)
	const keyOf = new Map(rows.map((r) => [r.id, r.key ?? r.id]))
	const parts = printedParts(rows.map((r) => r.key ?? r.id))
	// Citations numbered across the edition in reading order, as its reader numbers them.
	let derived: DerivedView | null = null
	const view = (): DerivedView => {
		derived ??= {
			...emptyDerived(),
			referenceNumbers: citationNumbers(rows.map((r) => r.bodyJson ?? null)),
		}
		return derived
	}
	const versionId = printedVersionId(source)
	return rows.map((row, i): FrozenSection => {
		const body = row.bodyJson ?? null
		const rendered: { html?: string | null; markdown?: string | null } = {}
		return {
			versionId,
			sectionId: row.id,
			parentAddress: row.parentId ? (keyOf.get(row.parentId) ?? null) : null,
			address: row.key ?? row.id,
			key: null,
			// The heading as printed, its number with it.
			title: row.heading,
			titleCitations: [],
			printedNumber: null,
			orderIndex: row.orderIndex,
			ownership: 'owned',
			hidden: false,
			pointOfCare: false,
			bodyJson: body,
			notesJson: null,
			layersJson: null,
			bodyHash: null,
			html: null,
			markdown: null,
			lastChangedVersionNo: PRINTED_VERSION_NO,
			printed: {
				part: parts[i] ?? 'front',
				render: (form) => {
					if (!body) return null
					if (form === 'html') {
						rendered.html ??= renderBodyHtml(body, view())
						return rendered.html
					}
					rendered.markdown ??= bodyToMarkdown(body, view())
					return rendered.markdown
				},
			},
		}
	})
}
