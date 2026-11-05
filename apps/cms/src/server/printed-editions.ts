/**
 * Each pathway's printed edition: the published record until the pathway publishes an
 * edition in the CMS (decision 166). The CMS holds the edition as the layout reader read
 * it (`legacy_documents`, readable at /legacy/<slug>), paired with its pathway by the
 * catalogue. Where a page asks what a pathway has published, it answers with the CMS's
 * published version when there is one, else with this.
 */

import { type Db, schema } from '#/db/index.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import type { PrintedEdition } from '#/lib/printed-edition.ts'

/** Every pathway's printed edition, by the pathway's slug. */
export async function printedEditions(d: Db): Promise<Map<string, PrintedEdition>> {
	const rows = await d
		.select({
			slug: schema.legacyDocuments.slug,
			title: schema.legacyDocuments.title,
			edition: schema.legacyDocuments.edition,
			publicationDate: schema.legacyDocuments.publicationDate,
			pdfKey: schema.legacyDocuments.pdfKey,
		})
		.from(schema.legacyDocuments)
	const bySlug = new Map(rows.map((r) => [r.slug, r]))
	const out = new Map<string, PrintedEdition>()
	for (const pathway of LEGACY_PATHWAYS) {
		const row = bySlug.get(pathway.slug)
		if (row)
			out.set(pathway.pathwaySlug, {
				legacySlug: row.slug,
				title: row.title,
				edition: row.edition,
				publicationDate: row.publicationDate,
				// Served from the files bucket, as the legacy reader serves it.
				pdfUrl: row.pdfKey ? `/files/${row.pdfKey}` : null,
			})
	}
	return out
}

/** One pathway's printed edition, or null (a core document, a pathway born in the CMS). */
export async function printedEditionOf(d: Db, slug: string): Promise<PrintedEdition | null> {
	if (!LEGACY_PATHWAYS.some((p) => p.pathwaySlug === slug)) return null
	return (await printedEditions(d)).get(slug) ?? null
}
