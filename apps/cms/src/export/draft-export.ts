/**
 * What a draft exports to Word (decision 173): its live sections in outline order, each its
 * publishable body (a template's with its notes back where they stood, decision 177; a
 * pathway's draft carries none), headed by its number and title, and the derived views
 * numbered and snapshotted over those sections alone. Shared by the draft route
 * (routes/d.$documentId.draft[.]docx.ts) and the round trip (round-trip.ts, T-6), so the
 * round trip exports what the route exports. Pure.
 */

import {
	citationNumbers,
	citedBody,
	type DerivedView,
	sectionLabels,
	timeframeRows,
} from '#/content/derived.ts'
import type { Layers } from '#/content/layers.ts'
import { type SectionNote, withNotes } from '#/content/notes.ts'
import type { JsonNode } from '#/content/schema.ts'
import type { DocxSection } from './docx.ts'

/** A section as the export reads it: its row, its body as it would publish, its notes. */
export interface ExportableSection {
	row: {
		id: string
		parentId: string | null
		/** The section's canonical key, which a cross-reference names it by. */
		key?: string | null
		address: string
		title: string | null
		printedNumber: string | null
		headingLevel: number | null
		stepNumber: number | null
		titleCitations: readonly string[] | null
		source: string | null
		icon: string | null
		hidden?: boolean | null
		apparatus?: boolean | null
		/** A pathway's: whether its section is core's with its layers over it, or its own. */
		ownership?: string | null
		coreSectionId?: string | null
		layersJson?: Layers | null
	}
	publishable: JsonNode | null
	notes: readonly SectionNote[]
}

/**
 * The blocks of a pathway's section the pathway wrote (decision 181): every block of a section
 * it owns; in a section that is core's with its layers over it, its own copies and fills of
 * core's blocks (each keeps core's id) and its inserts. Everything else is core's.
 */
export function writtenBlocks(row: ExportableSection['row']): 'all' | ReadonlySet<string> {
	if (row.ownership !== 'shared' || !row.coreSectionId) return 'all'
	const layers = row.layersJson
	const ids = new Set<string>()
	for (const c of layers?.copies ?? []) ids.add(c.of)
	for (const i of layers?.inserts ?? [])
		for (const n of i.nodes) if (typeof n.attrs?.blockId === 'string') ids.add(n.attrs.blockId)
	return ids
}

/** A section the export writes: not hidden, and not apparatus (a contents page is a view of
 *  the outline). */
export const exportsSection = (s: ExportableSection): boolean => !s.row.hidden && !s.row.apparatus

/**
 * The export of `sections` (every section of the document, in outline order): the live ones,
 * each at its depth in the whole outline, and the derived views over them. The style of
 * citation is the caller's to add (server/citation-style.ts).
 */
export function draftExport(
	sections: readonly ExportableSection[],
	kind: 'core' | 'pathway',
): {
	sections: DocxSection[]
	derived: DerivedView
	/** What the live sections cite, as `referencesFor` numbers them. */
	cited: { titleCitations: string[]; bodyJson: JsonNode | null }[]
} {
	const parentOf = new Map(sections.map((s) => [s.row.id, s.row.parentId]))
	const depthOf = (id: string): number => {
		let depth = 0
		for (let p = parentOf.get(id); p; p = parentOf.get(p)) depth++
		return depth
	}
	const live = sections.filter(exportsSection)
	const cited = live.map((s) => ({
		titleCitations: [...(s.row.titleCitations ?? [])],
		bodyJson: s.publishable,
	}))
	const derived: DerivedView = {
		referenceNumbers: citationNumbers(cited.map((s) => citedBody(s.titleCitations, s.bodyJson))),
		timeframes: timeframeRows(
			live.map((s) => ({
				stepNumber: s.row.stepNumber,
				address: s.row.address,
				printedNumber: s.row.printedNumber,
				title: s.row.title,
				body: s.publishable,
			})),
		),
		map: null,
		sections: sectionLabels(live.map((s) => s.row)),
	}
	return {
		sections: live.map((s) => ({
			depth: depthOf(s.row.id),
			level: s.row.headingLevel,
			printedNumber: s.row.printedNumber,
			title: s.row.title ?? s.row.address,
			titleCitations: s.row.titleCitations ?? [],
			body:
				kind === 'core' && s.publishable && s.notes.length > 0
					? withNotes(s.publishable, s.notes)
					: s.publishable,
			address: s.row.address,
			source: s.row.source,
			icon: s.row.icon,
			...(kind === 'pathway' ? { written: writtenBlocks(s.row) } : {}),
		})),
		derived,
		cited,
	}
}
