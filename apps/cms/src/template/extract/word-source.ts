/**
 * A section's source in its Word file (T-10): what the review page shows beside each section
 * in place of a PDF page. The section is found by its heading's Word paragraph id (its
 * `sections.source`); its source is that heading and the blocks Word sets under it up to the
 * next heading (its subsections are sections of their own), with the endnotes and footnotes
 * cited there, all as the Word reader reads them: words, formatting, lists with their printed
 * markers, tables with their spans and fills, figures by the file they embed. Each paragraph
 * and table row keeps its Word id.
 *
 * Pure: the model in, plain JSON out. Runs where the reader runs (Node, and the Workers
 * runtime since xml-dom.ts).
 */

import type { Block, Endnote, ExtractedDocument, Section, TextRun } from './model.ts'

/** One footnote cited in a section: its index in the document, its printed label. */
export interface CitedFootnote {
	index: number
	label: string
	blocks: Block[]
}

export interface WordSection {
	/** The heading paragraph's Word id. */
	paraId: string
	/** The heading's outline level as Word sets it (1 for Heading 1). */
	level: number
	/** The heading as Word sets it. */
	heading: TextRun[]
	/** The figure set beside the heading (a principle's icon), when there is one. */
	icon: Block | null
	/** The blocks under the heading, up to the next heading. */
	blocks: Block[]
	/** The endnotes cited in the heading or its blocks, in number order. */
	endnotes: Endnote[]
	/** The footnotes cited there, in order. */
	footnotes: CitedFootnote[]
}

/** Every section of the model by its heading's Word id. */
export function sectionsByParaId(model: ExtractedDocument): Map<string, Section> {
	const out = new Map<string, Section>()
	const visit = (sections: Section[]) => {
		for (const s of sections) {
			if (s.paraId) out.set(s.paraId, s)
			visit(s.children)
		}
	}
	visit(model.sections)
	return out
}

/** The runs a section's heading and blocks hold, nested blocks included. */
function runsOf(heading: TextRun[], blocks: Block[]): TextRun[] {
	const out: TextRun[] = [...heading]
	const visit = (list: Block[]) => {
		for (const b of list) {
			if (b.kind === 'paragraph') out.push(...b.runs)
			else if (b.kind === 'list') for (const item of b.items) visit(item.blocks)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) visit(cell.blocks)
		}
	}
	visit(blocks)
	return out
}

/** A section's Word source, by its heading's Word id; null when the file has no heading of
 *  that id. `index` is `sectionsByParaId(model)`, built once per model. */
export function wordSourceOf(
	model: ExtractedDocument,
	paraId: string,
	index: ReadonlyMap<string, Section> = sectionsByParaId(model),
): WordSection | null {
	const section = index.get(paraId)
	if (!section) return null
	const runs = runsOf(section.heading, section.blocks)
	const endnoteNumbers = new Set(runs.flatMap((r) => (r.endnote !== null ? [r.endnote] : [])))
	const footnoteIndexes = [
		...new Set(runs.flatMap((r) => (r.footnote !== null ? [r.footnote] : []))),
	]
	return {
		paraId,
		level: section.level,
		heading: section.heading,
		icon: section.icon,
		blocks: section.blocks,
		endnotes: model.endnotes.filter((n) => endnoteNumbers.has(n.number)),
		footnotes: footnoteIndexes.flatMap((index) => {
			const note = model.footnotes[index]
			return note ? [{ index, label: note.label, blocks: note.blocks }] : []
		}),
	}
}
