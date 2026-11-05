/**
 * The rows a template seed produces — the `templates` row, the CORE-CONTENT document for
 * the template kind, its sections with bodies in the content schema, and its references.
 * Pure data; `scripts/seed-templates.ts` turns them into SQL.
 */

import type { SectionNote } from '#/content/notes.ts'
import type { JsonNode } from '#/content/schema.ts'
import type { Audience, Ownership, TemplateKind } from '#/db/schema.ts'

export interface TemplateRow {
	id: string
	kind: TemplateKind
	label: string
	sourceFile: string
	issuedOn: string
	/** A PDF's page count; null for a Word file, which has no pages. */
	pageCount: number | null
}

export interface DocumentRow {
	id: string
	kind: 'core'
	templateId: string
	orgId: string
	slug: string
	title: string
	subject: string
	audience: Audience
	/** The template's family colour: the colour its headings are printed in. */
	accent: string | null
}

export interface SectionRow {
	id: string
	documentId: string
	parentId: string | null
	address: string
	/** The section's stable key (`sections.key`): opaque, kept from issue to issue. */
	key: string | null
	/** Where the section came from: its heading's Word paragraph id (`sections.source`). */
	source: string | null
	canonical: boolean
	printedNumber: string | null
	title: string | null
	headingLevel: number | null
	orderIndex: number
	stepNumber: number | null
	ownership: 'owned'
	pathwayOwnership: Ownership
	apparatus: boolean
	/** The template's instructions to authors: printed in the template, never in a pathway. */
	instructions: boolean
	bodyJson: JsonNode
	/** The section's notes (decision 177), anchored to blocks of `bodyJson`. */
	notes: SectionNote[]
	/** The heading's icon as a served URL, or null. */
	icon: string | null
	/** Reference ids cited on the heading itself, in printed order. */
	titleCitations: string[]
	/** In the quick reference guide (decision 152): every section of a guide's part (Q-1). */
	pointOfCare?: boolean
}

export interface ReferenceRow {
	id: string
	documentId: string
	/** Its words as one line: what is searched and matched. */
	citation: string
	url: string | null
	printedNumber: number
	/** Its words as Word sets them (a Word source): links on the words that carry them,
	 *  italics, raised text, spaces as typed. What the list shows and the export writes. */
	citationJson?: JsonNode[] | null
	/** The Word paragraphs of its endnote, by id (decisions 175, 181). */
	source?: string | null
}

export interface SeedResult {
	template: TemplateRow
	document: DocumentRow
	sections: SectionRow[]
	references: ReferenceRow[]
	/** Counts a test or a script can hold against the source. */
	stats: {
		checkItems: number
		citations: number
		footnotes: number
		timeframes: number
		guidance: number
		boxes: number
		variants: number
		tables: number
		figures: number
		links: number
		placeholders: number
		resources: number
	}
}
