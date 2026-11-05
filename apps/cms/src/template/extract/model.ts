/**
 * The extracted document model — stage one's output (decision 44). A faithful record of
 * what a PDF SAYS and how it LOOKS, with no ProseMirror in it and no template grammar
 * applied: sections (from the heading structure), each holding typed blocks — paragraphs,
 * lists, tables, figures — whose text is runs carrying the marks the drawing gave them
 * (bold, italic, underline, superscript, colour, background highlight, link, footnote and
 * endnote references). Footnotes and endnotes are separate collections referenced from
 * the runs; artifacts (running headers, footers, page numbers) are excluded by the
 * structure tree.
 *
 * Stage two (the mapper) reads the template's grammar off this model — a green italic
 * run is developer guidance, a navy band is a title band, a yellow background is a
 * placeholder, a stopwatch figure opens a timeframe box — and emits the content schema.
 * The legacy (untagged) extractor targets THIS model too, so the mapper is shared.
 *
 * A Word source (read-docx.ts, decision 159) fills the same model. It has no pages: every
 * `page` and `y` is 0, internal links name a bookmark (`anchor`), figures name the file
 * they embed (`media`), and paragraphs and headings carry Word's paragraph id (`paraId`),
 * which is their provenance.
 */

export interface TextRun {
	text: string
	bold: boolean
	italic: boolean
	underline: boolean
	/** Raised small text: an endnote marker, a footnote letter, an ordinal. */
	superscript: boolean
	subscript: boolean
	/** Font size in points. */
	size: number
	/** Text colour `#rrggbb`. */
	colour: string
	/** The fill drawn immediately behind this run (a highlight), when there is one. */
	background: string | null
	/** A hyperlink: an external URL; an internal target page with the y (PDF space,
	 *  bottom-left origin) the destination points at when it gives one; or, from a Word
	 *  source, the bookmark it points at. */
	link: { url: string } | { page: number; y: number | null } | { anchor: string } | null
	/** Index into the document's footnotes (the run is the marker). */
	footnote: number | null
	/** Index into the document's endnotes (the run is the marker). */
	endnote: number | null
	/** From a Word source: the character style the run is set in, by the name the template
	 *  gives it ("OCP Instruction prompts Char", "Hyperlink"). */
	charStyle?: string
	/** From a Word source: the run's highlight by Word's own name for it ("yellow",
	 *  "cyan"). `background` holds run shading too; this is the highlight alone. */
	highlight?: string
}

export type Alignment = 'left' | 'center' | 'right'

export interface Paragraph {
	kind: 'paragraph'
	runs: TextRun[]
	page: number
	/** The fill behind the whole paragraph's box, when it sits on shading. */
	background: string | null
	/** How the lines sit in their element: centred tiles and captions keep it. */
	align: Alignment
	/** Word's paragraph id (`w14:paraId`), from a Word source. */
	paraId?: string
	/** Bookmarks set in this paragraph, from a Word source (where internal links land). */
	anchors?: string[]
	/** From a Word source: the paragraph style, by the name the template gives it ("OCP -
	 *  instruction for writer", "Checklist", "Table col head"). */
	style?: string
}

export type ListMarker = 'bullet' | 'dash' | 'check' | 'cross' | 'number' | 'other'

export interface ListItem {
	/** The printed marker, verbatim ("•", "–", "✓", "1."). */
	label: string
	marker: ListMarker
	blocks: Block[]
}

export interface List {
	kind: 'list'
	items: ListItem[]
	page: number
}

export interface TableCell {
	header: boolean
	rowSpan: number
	colSpan: number
	/** The dominant fill behind the cell's text, when shaded. */
	background: string | null
	blocks: Block[]
	/** From a Word source: the cell's width as Word sets it (its `w:tcW`, in twentieths of a
	 *  point), when Word states one. */
	width?: number
	/** From a Word source: text Word turns on its side in the cell (`w:textDirection`):
	 *  reading upwards (btLr) or downwards (tbRl). */
	direction?: 'up' | 'down'
}

export interface TableRow {
	cells: TableCell[]
	/** Word's id for the row (`w14:paraId`), from a Word source. */
	paraId?: string
}

export interface Table {
	kind: 'table'
	rows: TableRow[]
	page: number
	/** The colour of the table's own border lines, when it has any. */
	border: string | null
}

export interface Figure {
	kind: 'figure'
	alt: string
	page: number
	/** Page-space box `[x0, y0, x1, y1]`. From a Word source, `[0, 0, width, height]` in
	 *  points. */
	bbox: [number, number, number, number] | null
	/** From a Word source: the package part the figure embeds ("word/media/image30.png";
	 *  the SVG when the drawing carries one). */
	media?: string
	/** From a Word source: the paragraph the figure sits in, by order; figures sharing it
	 *  are drawn on one line. */
	line?: number
	/** From a Word source: that paragraph's id, when the figures are all it holds (the
	 *  paragraph has no other reading, so the figures are its provenance, decision 175). */
	paraId?: string
}

export type Block = Paragraph | List | Table | Figure

export interface Section {
	/** Stable within a run of the extractor: `s` + sequence. */
	id: string
	/** Heading level from the structure tree (1–6). */
	level: number
	heading: TextRun[]
	headingText: string
	/** The printed number when the heading carries one ("1.1.2", "Step 3"). */
	number: string | null
	page: number
	/** The heading's baseline on its page (PDF space), for resolving internal links. */
	y: number
	/** The glyph printed beside the heading (a principle's icon), when there is one. */
	icon: Figure | null
	blocks: Block[]
	children: Section[]
	/** From a Word source: the heading paragraph's id, and every bookmark set in the
	 *  section's own blocks (internal links resolve to the section holding their bookmark). */
	paraId?: string
	anchors?: string[]
}

export interface Footnote {
	/** The marker as printed ("b", "1"). */
	label: string
	page: number
	blocks: Block[]
}

export interface Endnote {
	number: number
	page: number
	runs: TextRun[]
	/** Its paragraphs' Word ids, in order (a Word source; none from a PDF). */
	paraIds?: string[]
}

export interface Warning {
	page: number
	message: string
}

export interface ExtractedDocument {
	source: string
	pages: number
	title: string
	/** The PDF's own creation date (its document information), ISO date; the last word on
	 *  a publication date when the print names none. */
	createdAt?: string
	/** Blocks before the first heading (a cover). */
	front: Block[]
	sections: Section[]
	footnotes: Footnote[]
	endnotes: Endnote[]
	warnings: Warning[]
}

export const plainText = (runs: TextRun[]): string => runs.map((r) => r.text).join('')
