/**
 * How a document prints its citations (V-8, decision 185): its template revision's setting,
 * numbered endnotes or author–date, and for author–date each cited reference's label. Read
 * wherever a derived view is built — the workspace, publish, the draft's export, the
 * published reader — so every rendering of one document prints one style.
 */

import { eq, inArray } from 'drizzle-orm'
import { authorDateLabel } from '#/content/author-year.ts'
import type { DerivedView } from '#/content/derived.ts'
import { type Db, inGroups, schema } from '#/db/index.ts'
import type { CitationStyle } from '#/db/schema.ts'

/** A template revision's citation style; numbered for one the database does not know. */
export async function citationStyleOf(d: Db, templateId: string | null): Promise<CitationStyle> {
	if (!templateId) return 'numbered'
	const row = (
		await d
			.select({ citationStyle: schema.templates.citationStyle })
			.from(schema.templates)
			.where(eq(schema.templates.id, templateId))
			.limit(1)
	)[0]
	return row?.citationStyle ?? 'numbered'
}

/** The style, and for author–date the labels of the references cited (by id). */
export async function citationView(
	d: Db,
	templateId: string | null,
	cited: readonly string[],
): Promise<Pick<DerivedView, 'citationStyle' | 'referenceLabels'>> {
	const citationStyle = await citationStyleOf(d, templateId)
	if (citationStyle !== 'author-date' || cited.length === 0) return { citationStyle }
	const rows = await inGroups([...cited], (group) =>
		d
			.select({
				id: schema.references.id,
				author: schema.references.author,
				year: schema.references.year,
				suffix: schema.references.suffix,
			})
			.from(schema.references)
			.where(inArray(schema.references.id, group)),
	)
	return {
		citationStyle,
		referenceLabels: Object.fromEntries(
			rows.flatMap((r) => {
				const label = authorDateLabel(r)
				return label ? [[r.id, label] as const] : []
			}),
		),
	}
}
