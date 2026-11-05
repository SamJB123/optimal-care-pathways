/**
 * Stage one for a Word template (decision 159): a .docx → the extracted document model
 * (model.ts), the same model the PDF reader filled, so the mapper is shared (decision 44).
 *
 * A .docx states what the PDF reader had to infer: heading levels are outline levels,
 * tables carry their spans, a run's colour, highlight and shading are its properties,
 * list markers come from the numbering definitions, notes are parts of their own,
 * internal links name bookmarks, and every paragraph carries an id (`w14:paraId`) that is
 * its provenance. There are no pages: `page` and `y` are 0 throughout.
 *
 * What Word does that the reader undoes, each found in the October 2026 templates:
 *   - formatting by inheritance (document defaults → paragraph style chain → character
 *     style chain → direct formatting);
 *   - two kinds of yellow: a highlight and run shading;
 *   - numbering switched off on a listed style (numId 0): such a paragraph shows no
 *     marker, so it is a paragraph, not a list item;
 *   - list glyphs drawn from the Symbol and Wingdings private-use code points;
 *   - headings inside table cells (the developer instructions box; a principle's title
 *     beside its icon): the table is opened up so the heading starts its section, the
 *     icon in its row becomes the section's icon, and the rows after it stay a table;
 *   - a heading paragraph carrying body text after a soft return (3.2.3 Pharmacogenetics);
 *   - empty heading paragraphs, and headings holding only an image;
 *   - floating text boxes, and the AlternateContent fallback that repeats them;
 *   - figures inline with text: each figure becomes a block of its own, before the text.
 * The conventions match the PDF reader's: a paragraph in a shaded cell carries the cell's
 * fill; Word tags a table's first row and first column as header cells where its table
 * look says so; endnotes and footnotes are numbered in the order they are first cited; a
 * soft return is a '\n' in the run, which the mapper makes a hard break.
 */

import {
	attr,
	DocxPackage,
	descendants,
	is,
	kid,
	kids,
	NS,
	type ParaProps,
	paraProps,
	type Relationship,
	type RunProps,
	runProps,
} from './docx-package.ts'
import type {
	Alignment,
	Block,
	Endnote,
	ExtractedDocument,
	Figure,
	Footnote,
	List,
	ListItem,
	ListMarker,
	Paragraph,
	Section,
	Table,
	TableCell,
	TableRow,
	TextRun,
	Warning,
} from './model.ts'
import { plainText } from './model.ts'
import type { DomElement } from './xml-dom.ts'

/** The heading number patterns the PDF reader uses ("3.2.1 Germline…", "Step 4: …"). */
const NUMBERED = /^(\d+(?:\.\d+)*)\s+\S/
const STEP = /^Step\s+(\d+)\s*:/i

const HIGHLIGHT: Record<string, string> = {
	yellow: '#ffff00',
	cyan: '#00ffff',
	green: '#00ff00',
	magenta: '#ff00ff',
	blue: '#0000ff',
	red: '#ff0000',
	darkBlue: '#000080',
	darkCyan: '#008080',
	darkGreen: '#008000',
	darkMagenta: '#800080',
	darkRed: '#800000',
	darkYellow: '#808000',
	darkGray: '#808080',
	lightGray: '#c0c0c0',
	black: '#000000',
	white: '#ffffff',
}

/** What the symbol fonts' code points draw (they reach the file in the U+F0xx block). */
const SYMBOL_GLYPHS = new Map<string, Map<number, string>>([
	[
		'symbol',
		new Map([
			[0xb7, '•'],
			[0x2d, '–'],
			[0xa8, '♦'],
			[0xde, '⇒'],
		]),
	],
	[
		'wingdings',
		new Map([
			[0xfc, '✓'],
			[0xfe, '✓'],
			[0xfb, '✗'],
			[0xfd, '✗'],
			[0xa7, '▪'],
			[0x6c, '●'],
			[0x6e, '■'],
			[0xa8, '◻'],
			[0x71, '❑'],
			[0x76, '❖'],
			[0x77, '⬥'],
			[0xd8, '➢'],
			[0xe0, '→'],
		]),
	],
])

function glyphs(text: string, font: string | null): string {
	const table = font ? SYMBOL_GLYPHS.get(font.toLowerCase()) : undefined
	if (font?.toLowerCase() === 'courier new' && text === 'o') return '◦'
	if (!table) return text
	return Array.from(text)
		.map((ch) => {
			const code = ch.codePointAt(0) ?? 0
			return table.get(code >= 0xf000 ? code - 0xf000 : code) ?? ch
		})
		.join('')
}

function markerOf(label: string, format: string): ListMarker {
	if (format !== 'bullet') return 'number'
	const t = label.trim()
	if (/^[✓✔]$/.test(t)) return 'check'
	if (/^[✗✘]$/.test(t)) return 'cross'
	if (/^[–—-]$/.test(t)) return 'dash'
	if (/^[•▪●■◦◻❑❖⬥]$/.test(t)) return 'bullet'
	return 'other'
}

function counterText(n: number, format: string): string {
	// Word's letters (ECMA-376 lowerLetter): a…z, then the letter twice (aa, bb … zz), then
	// three times — not a spreadsheet's columns (ab, ac): older people's Appendix F prints
	// its 28th reference "bb".
	const letters = (k: number) =>
		String.fromCharCode(97 + ((k - 1) % 26)).repeat(Math.floor((k - 1) / 26) + 1)
	const roman = (k: number) => {
		const table: [number, string][] = [
			[1000, 'm'],
			[900, 'cm'],
			[500, 'd'],
			[400, 'cd'],
			[100, 'c'],
			[90, 'xc'],
			[50, 'l'],
			[40, 'xl'],
			[10, 'x'],
			[9, 'ix'],
			[5, 'v'],
			[4, 'iv'],
			[1, 'i'],
		]
		let s = ''
		let v = k
		for (const [value, numeral] of table)
			while (v >= value) {
				s += numeral
				v -= value
			}
		return s
	}
	switch (format) {
		case 'lowerLetter':
			return letters(n)
		case 'upperLetter':
			return letters(n).toUpperCase()
		case 'lowerRoman':
			return roman(n)
		case 'upperRoman':
			return roman(n).toUpperCase()
		default:
			return String(n)
	}
}

const EMU_PER_POINT = 12700

// ---------------------------------------------------------------------------
// Intermediate items
// ---------------------------------------------------------------------------

/** A heading met in a container; the assembly turns it into a section. */
interface HeadingMark {
	kind: 'heading'
	level: number
	runs: TextRun[]
	paraId?: string
	anchors: string[]
}

/** A paragraph that is a list item, before consecutive ones are grouped into a list. */
interface ListPara {
	kind: 'listpara'
	ilvl: number
	label: string
	marker: ListMarker
	/** Figures drawn in the item's paragraph, ahead of its text. */
	figures: Figure[]
	paragraph: Paragraph | null
}

interface RawCell {
	header: boolean
	rowSpan: number
	colSpan: number
	background: string | null
	items: Item[]
	width?: number
	direction?: 'up' | 'down'
}

interface RawRow {
	cells: RawCell[]
	paraId?: string
}

/** A table whose cells may still hold headings. */
interface RawTable {
	kind: 'rawtable'
	rows: RawRow[]
	border: string | null
}

type Item = Block | HeadingMark | RawTable

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type Link = TextRun['link']

interface Field {
	instruction: string
	result: boolean
	link: Link
}

class Reader {
	readonly warnings: Warning[] = []
	readonly footnotes: Footnote[] = []
	readonly endnotes: Endnote[] = []
	readonly media = new Map<string, Uint8Array>()
	private readonly footnoteIndex = new Map<string, number>()
	private readonly endnoteNumber = new Map<string, number>()
	private readonly footnoteEls = new Map<string, DomElement>()
	private readonly endnoteEls = new Map<string, DomElement>()
	private readonly counters = new Map<string, number[]>()
	private readonly footnoteFormat: string
	private paragraphSeq = 0
	/** The part being read, for its relationships. */
	private rels: Map<string, Relationship>
	private readonly relsByPart = new Map<string, Map<string, Relationship>>()
	/** The fill of the cell being read: its paragraphs sit on it. */
	private cellBackground: string | null = null
	private fields: Field[] = []

	constructor(
		readonly pkg: DocxPackage,
		body: DomElement,
		/** Heading paragraphs, by id, whose text after a line break is body text. */
		private readonly headingTails: ReadonlySet<string> = new Set(),
	) {
		this.rels = this.relsOf('word/document.xml')
		for (const [part, tag, into] of [
			['word/footnotes.xml', 'footnote', this.footnoteEls],
			['word/endnotes.xml', 'endnote', this.endnoteEls],
		] as const) {
			const doc = pkg.xml(part)
			if (!doc) continue
			for (const n of kids(doc.documentElement, tag)) {
				const type = attr(n, 'type')
				if (type && type !== 'normal') continue
				const id = attr(n, 'id')
				if (id !== null) into.set(id, n)
			}
		}
		const footnotePr = descendants(body, 'footnotePr')[0]
		this.footnoteFormat = attr(kid(footnotePr, 'numFmt'), 'val') ?? 'decimal'
	}

	private relsOf(part: string): Map<string, Relationship> {
		let rels = this.relsByPart.get(part)
		if (!rels) {
			rels = this.pkg.relationships(part)
			this.relsByPart.set(part, rels)
		}
		return rels
	}

	// -- containers ----------------------------------------------------------

	/** The block-level content of a container (body, cell, text box, note), list
	 *  paragraphs grouped into lists. */
	container(el: DomElement): Item[] {
		const raw: (Item | ListPara)[] = []
		let pendingAnchors: string[] = []
		const visit = (parent: DomElement) => {
			for (const child of kids(parent)) {
				if (is(child, 'p')) {
					const items = this.paragraph(child, pendingAnchors)
					pendingAnchors = []
					raw.push(...items)
				} else if (is(child, 'tbl')) raw.push(this.table(child))
				else if (is(child, 'sdt')) {
					const content = kid(child, 'sdtContent')
					if (content) visit(content)
				} else if (is(child, 'customXml')) visit(child)
				else if (is(child, 'bookmarkStart')) {
					const name = attr(child, 'name')
					if (name && name !== '_GoBack') pendingAnchors.push(name)
				}
			}
		}
		visit(el)
		return groupLists(raw)
	}

	// -- paragraphs ----------------------------------------------------------

	paragraph(p: DomElement, inheritedAnchors: string[]): (Item | ListPara)[] {
		const line = this.paragraphSeq++
		const direct = paraProps(kid(p, 'pPr'))
		const props: ParaProps = this.pkg.styles.para(direct)
		const styleName = this.pkg.styles.name(props.style) ?? ''
		const state: InlineState = {
			style: props.style,
			link: null,
			runs: [],
			figures: [],
			textBoxes: [],
			anchors: [...inheritedAnchors],
			line,
		}
		this.inline(p, state)
		const paraId = p.getAttributeNS(NS.w14, 'paraId') ?? undefined
		const runs = mergeRuns(state.runs)
		const out: (Item | ListPara)[] = []
		const textBoxItems = state.textBoxes.flatMap((tb) => this.container(tb))

		const outline = props.outline
		const isHeading =
			outline !== undefined && outline >= 0 && outline <= 5 && !/^toc/i.test(styleName)
		const hasText = runs.some(
			(r) => r.text.trim() !== '' || r.footnote !== null || r.endnote !== null,
		)
		// A paragraph that holds only figures is read as them: they carry its id.
		if (!hasText && paraId) for (const f of state.figures) f.paraId = paraId

		if (isHeading && runs.some((r) => r.text.trim() !== '')) {
			// A soft return in a heading breaks the heading's own line (the title's "Optimal
			// Care Pathway / for people with …"), except in a heading decided to end with body
			// text typed after it (3.2.3 Pharmacogenetics; leftovers.ts, decision 176): nothing
			// in Word tells the two apart.
			const breakAt = runs.findIndex((r) => r.text.includes('\n'))
			let headRuns = runs
			let rest: TextRun[] = []
			if (breakAt >= 0) {
				const r = runs[breakAt] as TextRun
				const cut = r.text.indexOf('\n')
				const before = { ...r, text: r.text.slice(0, cut) }
				const after = { ...r, text: r.text.slice(cut + 1) }
				const head = [...runs.slice(0, breakAt), before]
				const tail = [after, ...runs.slice(breakAt + 1)]
				const bodyAfter = paraId !== undefined && this.headingTails.has(paraId)
				if (plainText(tail).trim() !== '' && bodyAfter) {
					headRuns = head.filter((x) => x.text !== '' || x.endnote !== null)
					rest = tail
				} else headRuns = runs.map((x) => ({ ...x, text: x.text.replace(/\s*\n\s*/g, ' ') }))
			}
			out.push({
				kind: 'heading',
				level: outline + 1,
				runs: headRuns,
				paraId,
				anchors: state.anchors,
			})
			out.push(...state.figures)
			if (rest.length > 0) out.push(this.paragraphBlock(trimLeading(rest), props))
			out.push(...textBoxItems)
			return out
		}

		const numId = props.numId
		const level = numId && numId !== '0' ? this.pkg.numbering.level(numId, props.ilvl ?? 0) : null
		if (level && (hasText || state.figures.length > 0)) {
			const ilvl = props.ilvl ?? 0
			const counts = this.counters.get(numId as string) ?? []
			counts[ilvl] = (counts[ilvl] ?? level.start - 1) + 1
			counts.length = ilvl + 1
			this.counters.set(numId as string, counts)
			const label =
				level.format === 'bullet'
					? glyphs(level.text, level.font)
					: level.text.replace(/%(\d)/g, (_, n: string) =>
							counterText(counts[Number(n) - 1] ?? 1, level.format),
						)
			const paragraph = hasText ? this.paragraphBlock(runs, props, paraId, state.anchors) : null
			out.push({
				kind: 'listpara',
				ilvl,
				label,
				marker: markerOf(label, level.format),
				figures: state.figures,
				paragraph,
			})
			out.push(...textBoxItems)
			return out
		}

		out.push(...state.figures)
		if (hasText) out.push(this.paragraphBlock(runs, props, paraId, state.anchors))
		else if (state.anchors.length > 0 && out.length === 0) {
			// A bookmark on an empty paragraph still marks the place an internal link lands.
			out.push({ ...this.paragraphBlock([], props, paraId, state.anchors) })
		}
		out.push(...textBoxItems)
		return out
	}

	private paragraphBlock(
		runs: TextRun[],
		props: ParaProps,
		paraId?: string,
		anchors?: string[],
	): Paragraph {
		const shading = props.shading && props.shading !== 'auto' ? props.shading : null
		const align: Alignment =
			props.jc === 'center'
				? 'center'
				: props.jc === 'right' || props.jc === 'end'
					? 'right'
					: 'left'
		const block: Paragraph = {
			kind: 'paragraph',
			runs,
			page: 0,
			background: shading ?? this.cellBackground,
			align,
		}
		if (paraId) block.paraId = paraId
		if (anchors && anchors.length > 0) block.anchors = anchors
		const style = this.pkg.styles.name(props.style)
		if (style) block.style = style
		return block
	}

	// -- inline content --------------------------------------------------------

	private inline(parent: DomElement, st: InlineState) {
		for (const el of kids(parent, undefined)) {
			if (is(el, 'r')) this.run(el, st)
			else if (is(el, 'hyperlink')) {
				const id = el.getAttributeNS(NS.r, 'id')
				const anchor = attr(el, 'anchor')
				const rel = id ? this.rels.get(id) : undefined
				const link: Link = rel ? { url: rel.target } : anchor ? { anchor } : st.link
				this.inline(el, { ...st, link })
			} else if (is(el, 'fldSimple')) {
				const link = hyperlinkField(attr(el, 'instr') ?? '') ?? st.link
				this.inline(el, { ...st, link })
			} else if (
				is(el, 'ins') ||
				is(el, 'smartTag') ||
				is(el, 'customXml') ||
				is(el, 'dir') ||
				is(el, 'bdo')
			)
				this.inline(el, st)
			else if (is(el, 'sdt')) {
				const content = kid(el, 'sdtContent')
				if (content) this.inline(content, st)
			} else if (is(el, 'bookmarkStart')) {
				const name = attr(el, 'name')
				if (name && name !== '_GoBack') st.anchors.push(name)
			} else if (is(el, 'AlternateContent', NS.mc)) {
				const choice = kid(el, 'Choice', NS.mc)
				if (choice) this.inline(choice, st)
			}
		}
	}

	private run(r: DomElement, st: InlineState) {
		const props = this.pkg.styles.run(st.style, runProps(kid(r, 'rPr')))
		const charStyle = this.pkg.styles.name(props.charStyle)
		const makeRun = (text: string, p: RunProps, link: Link, notes: Notes = {}) =>
			runOf(text, p, link, { ...notes, ...(charStyle ? { charStyle } : {}) })
		for (const el of kids(r, undefined)) {
			if (is(el, 'fldChar')) {
				const type = attr(el, 'fldCharType')
				if (type === 'begin') this.fields.push({ instruction: '', result: false, link: null })
				else if (type === 'separate') {
					const f = this.fields.at(-1)
					if (f) {
						f.result = true
						f.link = hyperlinkField(f.instruction)
					}
				} else if (type === 'end') this.fields.pop()
				continue
			}
			if (is(el, 'instrText')) {
				const f = this.fields.at(-1)
				if (f) f.instruction += el.textContent ?? ''
				continue
			}
			if (this.fields.some((f) => !f.result)) continue
			if (props.hidden) continue
			const link = st.link ?? [...this.fields].reverse().find((f) => f.link)?.link ?? null
			let text: string | null = null
			if (is(el, 't')) text = el.textContent ?? ''
			else if (is(el, 'tab') || is(el, 'ptab')) text = ' '
			else if (is(el, 'br')) {
				const type = attr(el, 'type')
				if (type === 'page' || type === 'column') continue
				text = '\n'
			} else if (is(el, 'cr')) text = '\n'
			else if (is(el, 'noBreakHyphen')) text = '-'
			else if (is(el, 'sym')) {
				const code = Number.parseInt(attr(el, 'char') ?? '', 16)
				text = Number.isNaN(code) ? '' : glyphs(String.fromCodePoint(code), attr(el, 'font'))
			} else if (is(el, 'footnoteReference')) {
				const index = this.footnoteRef(attr(el, 'id') ?? '')
				if (index !== null)
					st.runs.push(
						makeRun(
							this.footnotes[index]?.label ?? '',
							{ ...props, vertAlign: 'superscript' },
							link,
							{ footnote: index },
						),
					)
				continue
			} else if (is(el, 'endnoteReference')) {
				const number = this.endnoteRef(attr(el, 'id') ?? '')
				if (number !== null)
					st.runs.push(
						makeRun(String(number), { ...props, vertAlign: 'superscript' }, link, {
							endnote: number,
						}),
					)
				continue
			} else if (is(el, 'drawing')) {
				this.drawing(el, st)
				continue
			} else if (is(el, 'pict')) {
				for (const tb of descendants(el, 'txbxContent')) st.textBoxes.push(tb)
				continue
			} else if (is(el, 'AlternateContent', NS.mc)) {
				const choice = kid(el, 'Choice', NS.mc)
				if (choice) for (const d of descendants(choice, 'drawing')) this.drawing(d, st)
				continue
			}
			if (text === null || text === '') continue
			st.runs.push(makeRun(text, props, link))
		}
	}

	private drawing(d: DomElement, st: InlineState) {
		const holder = kid(d, 'inline', NS.wp) ?? kid(d, 'anchor', NS.wp)
		if (!holder) return
		const docPr = kid(holder, 'docPr', NS.wp)
		const extent = kid(holder, 'extent', NS.wp)
		const width = Number(extent?.getAttribute('cx') ?? 0) / EMU_PER_POINT
		const height = Number(extent?.getAttribute('cy') ?? 0) / EMU_PER_POINT
		const blip = descendants(holder, 'blip', NS.a)[0]
		if (blip) {
			const svgId = descendants(blip, 'svgBlip', NS.asvg)[0]?.getAttributeNS(NS.r, 'embed')
			const pngId = blip.getAttributeNS(NS.r, 'embed')
			const rel = (svgId && this.rels.get(svgId)) || (pngId && this.rels.get(pngId)) || null
			const figure: Figure = {
				kind: 'figure',
				alt: (docPr?.getAttribute('descr') || docPr?.getAttribute('title') || '').trim(),
				page: 0,
				bbox: [0, 0, round(width), round(height)],
				line: st.line,
			}
			if (rel && !rel.external) {
				figure.media = rel.target
				const bytes = this.pkg.files.get(rel.target)
				if (bytes) this.media.set(rel.target, bytes)
				else this.warnings.push({ page: 0, message: `figure media missing: ${rel.target}` })
				if (/\.(emf|wmf)$/i.test(rel.target))
					this.warnings.push({
						page: 0,
						message: `figure in a format browsers cannot show: ${rel.target} ("${figure.alt}")`,
					})
			}
			st.figures.push(figure)
		}
		for (const tb of descendants(holder, 'txbxContent')) st.textBoxes.push(tb)
	}

	// -- notes ---------------------------------------------------------------

	private footnoteRef(id: string): number | null {
		const seen = this.footnoteIndex.get(id)
		if (seen !== undefined) return seen
		const el = this.footnoteEls.get(id)
		if (!el) {
			this.warnings.push({ page: 0, message: `footnote ${id} cited but not found` })
			return null
		}
		const index = this.footnotes.length
		this.footnoteIndex.set(id, index)
		const label = counterText(index + 1, this.footnoteFormat)
		this.footnotes.push({ label, page: 0, blocks: [] })
		const blocks = this.inPart('word/footnotes.xml', () => this.container(el))
		const footnote = this.footnotes[index] as Footnote
		footnote.blocks = blocks.filter(isBlock)
		return index
	}

	private endnoteRef(id: string): number | null {
		const seen = this.endnoteNumber.get(id)
		if (seen !== undefined) return seen
		const el = this.endnoteEls.get(id)
		if (!el) {
			this.warnings.push({ page: 0, message: `endnote ${id} cited but not found` })
			return null
		}
		const number = this.endnoteNumber.size + 1
		this.endnoteNumber.set(id, number)
		const paraIds: string[] = []
		const runs = this.inPart('word/endnotes.xml', () => {
			const out: TextRun[] = []
			for (const p of descendants(el, 'p')) {
				const paraId = attr(p, 'paraId', NS.w14)
				const st: InlineState = {
					style: this.pkg.styles.para(paraProps(kid(p, 'pPr'))).style,
					link: null,
					runs: [],
					figures: [],
					textBoxes: [],
					anchors: [],
					line: -1,
				}
				this.inline(p, st)
				const merged = mergeRuns(st.runs)
				if (merged.length === 0) continue
				if (paraId) paraIds.push(paraId)
				if (out.length > 0) out.push({ ...(merged[0] as TextRun), text: ' ', link: null })
				out.push(...merged)
			}
			return trimLeading(out)
		})
		this.endnotes.push({ number, page: 0, runs, ...(paraIds.length > 0 ? { paraIds } : {}) })
		return number
	}

	private inPart<T>(part: string, read: () => T): T {
		const rels = this.rels
		const cell = this.cellBackground
		const fields = this.fields
		this.rels = this.relsOf(part)
		this.cellBackground = null
		this.fields = []
		try {
			return read()
		} finally {
			this.rels = rels
			this.cellBackground = cell
			this.fields = fields
		}
	}

	// -- tables --------------------------------------------------------------

	table(tbl: DomElement): RawTable {
		const tblPr = kid(tbl, 'tblPr')
		const look = kid(tblPr, 'tblLook')
		const lookBits = Number.parseInt(attr(look, 'val') ?? '0', 16) || 0
		const firstRow =
			attr(look, 'firstRow') !== null ? attr(look, 'firstRow') === '1' : (lookBits & 0x20) !== 0
		const firstColumn =
			attr(look, 'firstColumn') !== null
				? attr(look, 'firstColumn') === '1'
				: (lookBits & 0x80) !== 0
		const top = kid(kid(tblPr, 'tblBorders'), 'top')
		const borderVal = attr(top, 'val')
		const borderColour = attr(top, 'color')
		const border =
			top && borderVal && !['nil', 'none'].includes(borderVal)
				? borderColour && /^[0-9a-f]{6}$/i.test(borderColour)
					? `#${borderColour.toLowerCase()}`
					: '#000000'
				: null

		const rows: RawRow[] = []
		/** A vertically merged cell still open, by its grid column. */
		const open = new Map<number, RawCell>()
		kids(tbl, 'tr').forEach((tr, rowIndex) => {
			const headerRow = kid(kid(tr, 'trPr'), 'tblHeader') !== null
			const cells: RawCell[] = []
			let column = 0
			for (const tc of kids(tr, 'tc')) {
				const tcPr = kid(tc, 'tcPr')
				const span = Number(attr(kid(tcPr, 'gridSpan'), 'val') ?? '1') || 1
				const vMerge = kid(tcPr, 'vMerge')
				const vMergeVal = vMerge ? (attr(vMerge, 'val') ?? 'continue') : null
				const fill = attr(kid(tcPr, 'shd'), 'fill')
				const background = fill && /^[0-9a-f]{6}$/i.test(fill) ? `#${fill.toLowerCase()}` : null
				const before = this.cellBackground
				this.cellBackground = background
				const items = this.container(tc)
				this.cellBackground = before
				if (vMergeVal === 'continue') {
					const merged = open.get(column)
					if (merged) {
						merged.rowSpan++
						merged.items.push(...items)
						column += span
						continue
					}
				}
				// The width Word sets the cell at, in twentieths of a point.
				const tcW = kid(tcPr, 'tcW')
				const width = attr(tcW, 'type') === 'dxa' ? Number(attr(tcW, 'w') ?? 0) : 0
				// Text Word turns on its side: upwards (btLr) or downwards (tbRl).
				const turned = attr(kid(tcPr, 'textDirection'), 'val')
				const direction =
					turned === 'btLr' ? 'up' : turned === 'tbRl' || turned === 'tbRlV' ? 'down' : null
				const cell: RawCell = {
					header: headerRow || (rowIndex === 0 && firstRow) || (column === 0 && firstColumn),
					rowSpan: 1,
					colSpan: span,
					background,
					items,
					...(width > 0 ? { width } : {}),
					...(direction ? { direction } : {}),
				}
				if (vMergeVal === 'restart') open.set(column, cell)
				else open.delete(column)
				cells.push(cell)
				column += span
			}
			// Word stamps a row with an id as it does a paragraph: where it came from.
			const paraId = tr.getAttributeNS(NS.w14, 'paraId')
			rows.push(paraId ? { cells, paraId } : { cells })
		})
		return { kind: 'rawtable', rows, border }
	}
}

interface InlineState {
	style: string | undefined
	link: Link
	runs: TextRun[]
	figures: Figure[]
	textBoxes: DomElement[]
	anchors: string[]
	line: number
}

function hyperlinkField(instruction: string): Link {
	const m = instruction.match(/HYPERLINK\s+(\\l\s+)?"([^"]*)"/)
	if (!m) return null
	return m[1] ? { anchor: m[2] ?? '' } : { url: m[2] ?? '' }
}

const round = (n: number) => Math.round(n * 100) / 100

interface Notes {
	footnote?: number
	endnote?: number
	charStyle?: string
}

function runOf(text: string, props: RunProps, link: Link, notes: Notes = {}): TextRun {
	const named = props.highlight && props.highlight !== 'none' ? props.highlight : null
	const highlight = named ? (HIGHLIGHT[named] ?? null) : null
	const shading =
		props.shading && props.shading !== 'auto' && props.shading !== '#ffffff' ? props.shading : null
	return {
		...(notes.charStyle ? { charStyle: notes.charStyle } : {}),
		...(named ? { highlight: named } : {}),
		text,
		bold: props.bold === true,
		italic: props.italic === true,
		underline: props.underline === true,
		superscript: props.vertAlign === 'superscript',
		subscript: props.vertAlign === 'subscript',
		size: props.size ?? 11,
		colour: props.colour && props.colour !== 'auto' ? props.colour : '#000000',
		background: highlight ?? shading,
		link,
		footnote: notes.footnote ?? null,
		endnote: notes.endnote ?? null,
	}
}

const sameLink = (a: Link, b: Link) => JSON.stringify(a) === JSON.stringify(b)

/** Adjacent runs that look the same become one; note markers stay their own. */
function mergeRuns(runs: TextRun[]): TextRun[] {
	const out: TextRun[] = []
	for (const r of runs) {
		const last = out.at(-1)
		if (
			last &&
			last.footnote === null &&
			last.endnote === null &&
			r.footnote === null &&
			r.endnote === null &&
			last.bold === r.bold &&
			last.italic === r.italic &&
			last.underline === r.underline &&
			last.superscript === r.superscript &&
			last.subscript === r.subscript &&
			last.size === r.size &&
			last.colour === r.colour &&
			last.background === r.background &&
			last.charStyle === r.charStyle &&
			last.highlight === r.highlight &&
			sameLink(last.link, r.link)
		)
			last.text += r.text
		else out.push({ ...r })
	}
	return out
}

function trimLeading(runs: TextRun[]): TextRun[] {
	const out = runs.map((r) => ({ ...r }))
	while (out[0] && out[0].footnote === null && out[0].endnote === null && out[0].text.trim() === '')
		out.shift()
	if (out[0]) out[0].text = out[0].text.replace(/^\s+/, '')
	return out
}

const isBlock = (item: Item): item is Block =>
	item.kind === 'paragraph' ||
	item.kind === 'list' ||
	item.kind === 'table' ||
	item.kind === 'figure'

/** Consecutive list paragraphs become a list; a deeper level nests in the item before. */
function groupLists(items: (Item | ListPara)[]): Item[] {
	const out: Item[] = []
	let stack: { list: List; ilvl: number }[] = []
	for (const it of items) {
		if (it.kind !== 'listpara') {
			stack = []
			out.push(it)
			continue
		}
		const item: ListItem = {
			label: it.label,
			marker: it.marker,
			blocks: [...it.figures, ...(it.paragraph ? [it.paragraph] : [])],
		}
		while (stack.length > 0 && (stack.at(-1)?.ilvl ?? 0) > it.ilvl) stack.pop()
		const top = stack.at(-1)
		if (top && it.ilvl === top.ilvl) {
			top.list.items.push(item)
			continue
		}
		const list: List = { kind: 'list', items: [item], page: 0 }
		const parentItem = top?.list.items.at(-1)
		if (top && parentItem && it.ilvl > top.ilvl) parentItem.blocks.push(list)
		else out.push(list)
		stack.push({ list, ilvl: it.ilvl })
	}
	return out
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

const hasHeading = (items: Item[]): boolean => items.some((i) => i.kind === 'heading')

class Outline {
	readonly front: Block[] = []
	readonly sections: Section[] = []
	private readonly stack: Section[] = []
	private next = 1

	push(block: Block) {
		;(this.stack.at(-1)?.blocks ?? this.front).push(block)
	}

	open(h: HeadingMark): Section {
		const titleRuns = h.runs.filter(
			(r) =>
				r.endnote === null &&
				r.footnote === null &&
				!(r.superscript && /^\d{1,3}$/.test(r.text.trim())),
		)
		const headingText = plainText(titleRuns).replace(/\s+/g, ' ').trim()
		const numbered = headingText.match(NUMBERED)
		const step = headingText.match(STEP)
		const section: Section = {
			id: `s${this.next++}`,
			level: h.level,
			heading: h.runs,
			headingText,
			number: numbered?.[1] ?? (step ? `Step ${step[1]}` : null),
			page: 0,
			y: 0,
			icon: null,
			blocks: [],
			children: [],
		}
		if (h.paraId) section.paraId = h.paraId
		if (h.anchors.length > 0) section.anchors = [...h.anchors]
		while (this.stack.length > 0 && (this.stack.at(-1)?.level ?? 0) >= h.level) this.stack.pop()
		const parent = this.stack.at(-1)
		if (parent) parent.children.push(section)
		else this.sections.push(section)
		this.stack.push(section)
		return section
	}
}

/** A table whose cells hold no headings, as a model table (nested tables likewise; a
 *  heading nested two tables deep is kept as a paragraph). */
function toTable(raw: RawTable): Table {
	const cellBlocks = (items: Item[]): Block[] =>
		items.flatMap((i): Block[] =>
			i.kind === 'rawtable'
				? [toTable(i)]
				: i.kind === 'heading'
					? [{ kind: 'paragraph', runs: i.runs, page: 0, background: null, align: 'left' }]
					: [i],
		)
	const rows: TableRow[] = raw.rows.map((row) => ({
		cells: row.cells.map(
			(c): TableCell => ({
				header: c.header,
				rowSpan: c.rowSpan,
				colSpan: c.colSpan,
				background: c.background,
				blocks: cellBlocks(c.items),
				...(c.width ? { width: c.width } : {}),
				...(c.direction ? { direction: c.direction } : {}),
			}),
		),
		...(row.paraId ? { paraId: row.paraId } : {}),
	}))
	return { kind: 'table', rows, page: 0, border: raw.border }
}

function place(items: Item[], outline: Outline) {
	for (const item of items) {
		if (item.kind === 'heading') outline.open(item)
		else if (item.kind === 'rawtable') {
			if (item.rows.some((row) => row.cells.some((c) => hasHeading(c.items)))) unwrap(item, outline)
			else outline.push(toTable(item))
		} else outline.push(item)
	}
}

/** A table holding headings: rows before the first heading stay a table where they are;
 *  a row with a heading opens the section, its other cells' first figure becoming the
 *  section's icon and their other content its first blocks; the rows after it, up to the
 *  next heading row, stay a table in that section. A row of one cell keeps what it holds
 *  before its first heading in that row, as the rows before a heading stay a table: a box
 *  its drafters wrote text and then subsections into keeps its frame round the text. */
function unwrap(raw: RawTable, outline: Outline) {
	let pending: RawRow[] = []
	const flush = () => {
		if (pending.length > 0) outline.push(toTable({ ...raw, rows: pending }))
		pending = []
	}
	for (const whole of raw.rows) {
		if (!whole.cells.some((c) => hasHeading(c.items))) {
			pending.push(whole)
			continue
		}
		let row = whole
		const [only] = whole.cells
		if (whole.cells.length === 1 && only) {
			const first = only.items.findIndex((i) => i.kind === 'heading')
			if (first > 0) {
				pending.push({ ...whole, cells: [{ ...only, items: only.items.slice(0, first) }] })
				// The rest opens its section, out of the row (a section stands in no table).
				const { paraId: _row, ...rest } = whole
				row = { ...rest, cells: [{ ...only, items: only.items.slice(first) }] }
			}
		}
		flush()
		const icon = row.cells
			.filter((c) => !hasHeading(c.items))
			.flatMap((c) => c.items)
			.find((i): i is Figure => i.kind === 'figure')
		let opened: Section | null = null
		for (const cell of row.cells) {
			for (const item of cell.items) {
				if (item === icon) continue
				if (item.kind === 'heading') {
					opened = outline.open(item)
					if (icon && !opened.icon) opened.icon = icon
				} else if (item.kind === 'rawtable') place([item], outline)
				else outline.push(item)
			}
		}
		if (!opened && icon) outline.push(icon)
	}
	flush()
}

/** Every bookmark set in a section's own blocks, so a link to any of them lands on it. */
function collectAnchors(sections: Section[]) {
	const fromBlocks = (blocks: Block[], into: Set<string>) => {
		for (const b of blocks) {
			if (b.kind === 'paragraph') for (const a of b.anchors ?? []) into.add(a)
			else if (b.kind === 'list') for (const item of b.items) fromBlocks(item.blocks, into)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) fromBlocks(cell.blocks, into)
		}
	}
	for (const s of sections) {
		const set = new Set(s.anchors ?? [])
		fromBlocks(s.blocks, set)
		if (set.size > 0) s.anchors = [...set]
		collectAnchors(s.children)
	}
}

function firstTitle(sections: Section[]): string | null {
	for (const s of sections) if (s.level === 1 && s.headingText) return s.headingText
	for (const s of sections) {
		const inner = firstTitle(s.children)
		if (inner) return inner
	}
	return sections[0]?.headingText ?? null
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

export interface DocxRead {
	model: ExtractedDocument
	/** The figures' embedded files, by package path (`Figure.media`). */
	media: Map<string, Uint8Array>
}

export function readDocx(
	bytes: Uint8Array,
	source: string,
	options: {
		/** Heading paragraphs, by Word id, whose text after a line break is body text typed
		 *  into the heading (leftovers.ts). */
		headingTails?: ReadonlySet<string>
	} = {},
): DocxRead {
	const pkg = new DocxPackage(bytes)
	const doc = pkg.xml('word/document.xml')
	if (!doc) throw new Error(`${source}: no word/document.xml`)
	const body = kid(doc.documentElement, 'body')
	if (!body) throw new Error(`${source}: no document body`)
	const reader = new Reader(pkg, body, options.headingTails)
	const items = reader.container(body)
	const outline = new Outline()
	place(items, outline)
	collectAnchors(outline.sections)

	const core = pkg.xml('docProps/core.xml')
	const created =
		core?.getElementsByTagNameNS(NS.dcterms, 'created')[0]?.textContent ??
		core?.getElementsByTagNameNS(NS.dcterms, 'modified')[0]?.textContent ??
		null

	const model: ExtractedDocument = {
		source,
		pages: 0,
		title: firstTitle(outline.sections) ?? source,
		front: outline.front,
		sections: outline.sections,
		footnotes: reader.footnotes,
		endnotes: [...reader.endnotes].sort((a, b) => a.number - b.number),
		warnings: reader.warnings,
	}
	if (created) model.createdAt = created.slice(0, 10)
	return { model, media: reader.media }
}
