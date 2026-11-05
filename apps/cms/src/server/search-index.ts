/**
 * The full-text index the jump searches (`section_search`, an FTS5 table — see the
 * section_search migration): one row per section that holds a body of its own, its title
 * and its body's words. Every writer of a body keeps it current through here — the room's
 * fold, the structure doors, the seeds (which write the same rows as SQL). A shared
 * section's core words are found through its core section: its row holds only the words
 * the pathway wrote into it (its layers, decision 161), and it has none without them.
 *
 * The table is not in the drizzle schema (drizzle models no virtual tables), so these few
 * statements are written as SQL, once, here.
 */

import { sql } from 'drizzle-orm'
import { noteParagraphs, type SectionNote } from '#/content/notes.ts'
import type { JsonNode } from '#/content/schema.ts'
import type { Db } from '#/db/index.ts'

/** A body's words, blocks separated, marks and attributes dropped. */
export function searchText(body: JsonNode | null | undefined): string {
	if (!body) return ''
	const out: string[] = []
	const walk = (node: JsonNode) => {
		if (node.type === 'text') {
			out.push(node.text ?? '')
			return
		}
		for (const child of node.content ?? []) walk(child)
		if (node.content) out.push('\n')
	}
	walk(body)
	return out
		.join('')
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n')
		.trim()
}

export interface IndexedSection {
	id: string
	documentId: string
	title: string | null
	printedNumber: string | null
	/** The words the section holds itself: an owned section's body; for a shared section,
	 *  only what the pathway wrote into it (`ownWords`), null when nothing. */
	body: JsonNode | null
	/** Its notes (decision 177): drafters search the template's instructions too. */
	notes?: readonly SectionNote[] | null
	ownership: 'shared' | 'owned'
}

/** What drafting search holds for a section: its words, then its notes' words. */
export const draftingText = (
	body: JsonNode | null | undefined,
	notes: readonly SectionNote[] | null | undefined,
): string =>
	[searchText(body), ...(notes ?? []).map((n) => noteParagraphs(n).join('\n'))]
		.filter((t) => t.length > 0)
		.join('\n')

/** The statements that make the index hold `section` as it now stands. */
export function indexStatements(d: Db, section: IndexedSection) {
	const drop = d.run(sql`DELETE FROM section_search WHERE section_id = ${section.id}`)
	if (section.ownership === 'shared' && !section.body) return [drop]
	const title = [section.printedNumber, section.title].filter(Boolean).join(' ')
	return [
		drop,
		d.run(
			sql`INSERT INTO section_search (section_id, document_id, title, body) VALUES (${section.id}, ${section.documentId}, ${title}, ${draftingText(section.body, section.notes)})`,
		),
	]
}

/** Bring the index up to date for these sections, in one batch. */
export async function reindex(d: Db, sections: readonly IndexedSection[]): Promise<void> {
	const statements = sections.flatMap((s) => indexStatements(d, s))
	for (let i = 0; i < statements.length; i += 50) {
		const [first, ...rest] = statements.slice(i, i + 50)
		if (first) await d.batch([first, ...rest])
	}
}

/** Take sections out of the index (a deleted subsection). */
export async function unindex(d: Db, sectionIds: readonly string[]): Promise<void> {
	for (const id of sectionIds) await d.run(sql`DELETE FROM section_search WHERE section_id = ${id}`)
}

// ---------------------------------------------------------------------------
// The published index (`published_search`, see its migration): what the public API's
// search ranks. One row per section of a published version with a body of its own;
// a shared section's words are found through the core section that holds them.
// ---------------------------------------------------------------------------

export interface PublishedIndexedSection {
	sectionId: string
	title: string | null
	printedNumber: string | null
	bodyJson: JsonNode | null | undefined
	hidden: boolean
}

/** Make the published index hold exactly this version of the document: the document's
 *  rows from any earlier version go, the version's visible sections with bodies come in. */
export async function indexPublishedVersion(
	d: Db,
	documentId: string,
	versionId: string,
	sections: readonly PublishedIndexedSection[],
): Promise<void> {
	const statements = [
		d.run(sql`DELETE FROM published_search WHERE document_id = ${documentId}`),
		...sections
			.filter((s) => !s.hidden && s.bodyJson)
			.map((s) =>
				d.run(
					sql`INSERT INTO published_search (version_id, section_id, document_id, title, body) VALUES (${versionId}, ${s.sectionId}, ${documentId}, ${[s.printedNumber, s.title].filter(Boolean).join(' ')}, ${searchText(s.bodyJson)})`,
				),
			),
	]
	for (let i = 0; i < statements.length; i += 50) {
		const [first, ...rest] = statements.slice(i, i + 50)
		if (first) await d.batch([first, ...rest])
	}
}

/** The versions the published index holds rows for. */
export async function indexedPublishedVersions(d: Db): Promise<Set<string>> {
	const rows = await d.all<{ version_id: string }>(
		sql`SELECT DISTINCT version_id FROM published_search`,
	)
	return new Set(rows.map((r) => r.version_id))
}
