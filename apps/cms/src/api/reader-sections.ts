/** Read the edition that was frozen, including its own version of the
 * template. Never consult a working draft for a reader's instructions. */
import { eq } from 'drizzle-orm'
import {
	citationNumbers,
	citedBody,
	type DerivedView,
	sectionLabels,
	stepNumberOfAddress,
	timeframeRows,
	walkNodes,
} from '#/content/derived.ts'
import { bodyToMarkdown } from '#/content/markdown.ts'
import { parseNotes } from '#/content/notes.ts'
import { indexBoxes, readerBoxes, type TemplateBoxes } from '#/content/reader-boxes.ts'
import { renderBodyHtml } from '#/content/render-html.tsx'
import { linkedBlocks } from '#/content/typed-links.ts'
import { type Db, schema } from '#/db/index.ts'
import { citationView } from '#/server/citation-style.ts'
import { glossaryView } from '#/template/glossary.ts'
import { principleAddresses } from './principle-addresses.ts'
import type { FrozenSection, PublishedVersion } from './published.ts'

/** What rendering a body of a published version needs beyond the body: the document's
 *  citation numbers and its timeframe boxes, as the publisher derived them. */
export const derivedFor = (all: FrozenSection[]): DerivedView => ({
	referenceNumbers: citationNumbers(
		all.map((s) => citedBody(s.titleCitations, s.bodyJson ?? null)),
	),
	timeframes: timeframeRows(
		all.map((s) => ({
			stepNumber: stepNumberOfAddress(s.address),
			address: s.address,
			printedNumber: s.printedNumber,
			title: s.title,
			body: s.bodyJson ?? null,
		})),
	),
	map: null,
	sections: sectionLabels(all),
})

export async function forPathwayReaders(
	d: Db,
	version: Pick<PublishedVersion, 'versionId' | 'subject'>,
	rows: FrozenSection[],
): Promise<FrozenSection[]> {
	const written = new Set<FrozenSection>()
	for (const row of rows) {
		if (!row.bodyJson) continue
		walkNodes(row.bodyJson, (n) => {
			if (n.type === 'box' && n.attrs?.kind === 'developer') written.add(row)
		})
	}
	if (!written.size) return rows
	const [edition] = await d
		.select({ core: schema.versions.coreVersionId, template: schema.versions.templateId })
		.from(schema.versions)
		.where(eq(schema.versions.id, version.versionId))
		.limit(1)
	const boxes: TemplateBoxes = new Map()
	if (edition?.core) {
		const template = await d
			.select({ body: schema.versionSections.bodyJson, notes: schema.versionSections.notesJson })
			.from(schema.versionSections)
			.where(eq(schema.versionSections.versionId, edition.core))
		for (const { body, notes } of template) indexBoxes(boxes, body, parseNotes(notes))
	}
	const sections = rows.map((s) =>
		written.has(s) ? { ...s, bodyJson: readerBoxes(s.bodyJson, version.subject, boxes) } : s,
	)
	// The frozen HTML and Markdown still contain the old pen or lead-in.
	// Regenerate only the affected sections, using the edition's full numbering.
	const derived = derivedFor(sections)
	const glossary = glossaryView(sections.map((s) => ({ key: s.key, body: s.bodyJson })))
	derived.glossary = glossary.glossary
	derived.anchors = [...linkedBlocks(sections.map((s) => s.bodyJson)), ...glossary.anchors]
	derived.principles = await principleAddresses(d)
	Object.assign(
		derived,
		await citationView(d, edition?.template ?? null, Object.keys(derived.referenceNumbers)),
	)
	return sections.map((s, i) =>
		s === rows[i]
			? s
			: {
					...s,
					html: s.bodyJson ? renderBodyHtml(s.bodyJson, derived) : null,
					markdown: s.bodyJson ? bodyToMarkdown(s.bodyJson, derived) : null,
				},
	)
}
