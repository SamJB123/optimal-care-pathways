/**
 * The draft as a Word file (the workspace's "Download as Word"), written onto Cancer
 * Australia's own template (decision 173): what would publish if the draft were published
 * now — each live section's publishable body in outline order, headed by its printed
 * number and title — in a package that carries the template's own style sheet, numbering,
 * theme, settings and fonts, every page headed as a draft. A core document exports as its
 * template: read back by the Word reader, it is the model the template was read into (the
 * round trip of decision 159, export/round-trip.node.test.ts).
 *
 * Pure: the route (routes/d.$documentId.draft[.]docx.ts) reads the draft, its references,
 * its images and its template's Word file; this module only writes the file.
 *
 * Where a block was read from Word (its `source`, decision 175), what it is written with
 * is read back from the metadata of the paragraph or row it came from (template-base.ts):
 *   - a paragraph keeps its paragraph's properties: style, numbering, spacing, alignment
 *     (an alignment the CMS states wins where it differs; a list item whose kind the CMS
 *     changed takes the template's numbering for that kind);
 *   - a box, a timeframe, a table, a row of tiles is written as the rows its source names:
 *     each row and cell with its own properties, each of the CMS's blocks in the cell its
 *     paragraph sat in, consecutive rows of one Word table in one table, as Word had them;
 *     a row named but holding none of the CMS's blocks is written as the template has it:
 *     an "Or" between alternatives (Cancer Australia's notation for `variants`), an icon's
 *     cell, an empty cell;
 *   - an icon is drawn where the row drew it, as the template draws it (the box's icon by
 *     its Office name, a list item's or a section's by its file);
 *   - a figure the template embeds is drawn as the template draws it.
 * Nothing else is taken from the template: the words, the marks, the slots, which block
 * is where and in what order, and the Word ids of the paragraphs and rows the CMS keeps
 * (`source`), are the CMS's. A block the CMS made itself takes Cancer Australia's style
 * for its role: Body or Table text for a paragraph, heading n for a heading, White bold
 * header for a band, the instruction style for guidance, Body for a care point, Table col
 * head for a header cell, the template's own numbering for a list (a cross added to it
 * where it numbers ticks only); a box it made is drawn as the template draws one, a
 * callout or a shaded cell in its colour family's paint (`OWN_PAINT`), the template having
 * no style for a family.
 *
 * Marks are run properties stated against the paragraph's style (only where the style
 * says otherwise): bold, italic, underline, strike, superscript, subscript; a slot is
 * Word's yellow highlight (the template's legend); a link a hyperlink in the template's
 * Hyperlink style; a cross-reference a link to its section's heading, reading as the
 * section stands. Citations are Word endnotes in the template's endnote styles, numbered
 * as the page numbers them, the references their text; footnotes are Word footnotes.
 */

import {
	authorDateOf,
	type DerivedView,
	sectionRefAttrs,
	sectionRefText,
	walkNodes,
} from '#/content/derived.ts'
import { hrefOf, type ListedReference, printedAddress } from '#/content/reference-text.ts'
import {
	boxAttrsOf,
	boxFamily,
	type ColorFamily,
	citationAsSet,
	isColorFamily,
	type JsonMark,
	type JsonNode,
} from '#/content/schema.ts'
import { linkHref, resourceHref, sectionLinkTarget } from '#/content/typed-links.ts'
import { imprintDate, numberLabel } from '#/lib/labels.ts'
import { holdsReferences } from '#/template/references-part.ts'
import { metafileOf } from '#/template/templates.ts'
import { align } from './align.ts'
import {
	listKey,
	type MarkerKind,
	type TemplateBase,
	type TemplateCell,
	type TemplateDrawing,
	type TemplateParagraph,
	type TemplateRow,
	type TemplateTable,
	type Toggles,
} from './template-base.ts'
import { childOf, childrenOf, escapeAttr, escapeText, parseXml, sliceOf, tag } from './xml.ts'
import { zip } from './zip.ts'

/** A live section of the draft, in outline order. */
export interface DocxSection {
	/** Depth in the outline: 0 for a top-level part. */
	depth: number
	/** The heading's level as Word gives it (1 for Heading 1); depth + 1 when unset. */
	level?: number | null
	printedNumber: string | null
	title: string
	/** The heading's own citation markers, printed after it as the page prints them. */
	titleCitations: readonly string[]
	/** The body as it would publish. */
	body: JsonNode | null
	/** Where the section's cross-references land (its address). */
	address?: string
	/** The section's stable key: the template's References part's is where an author–date
	 *  list prints. */
	key?: string | null
	/** The heading's Word paragraph id (`sections.source`), when it was read from Word. */
	source?: string | null
	/** The section's icon (a principle's), as an image `src`. */
	icon?: string | null
	/** In a pathway's draft, the blocks the pathway wrote (its own copies and fills of core's
	 *  blocks, its inserts, by block id; 'all' for a section it owns). Each takes the
	 *  template's styles only, never its source paragraph's direct formatting (decision 181):
	 *  those words are not the template's. Its heading carries its source heading's
	 *  formatting only where its words are that heading's. Absent for a template. */
	written?: 'all' | ReadonlySet<string>
}

export interface DraftDocxInput {
	title: string
	/** The draft's version number: the edition it becomes when published. */
	editionNo: number
	exportedAt: number
	exportedBy: string
	/** Where the site lives, so a link written as a path ("/p/…") works from Word. */
	origin: string
	sections: DocxSection[]
	derived: DerivedView
	/** Every cited reference, numbered as the bodies cite them. */
	references: ListedReference[]
	/** An image's bytes by its `src`, or null when they cannot be read. */
	loadImage(src: string): Promise<Uint8Array | null>
	/** The template the document is written onto (template-base.ts `openTemplate`): for a
	 *  pathway drafted in Word, its own Word file with the template behind it (`withFallback`);
	 *  for its quick reference guide, the guide's own Word file (Q-1). */
	template: TemplateBase
	/** Where the template's own figures are served from ("/template-figures/<key>/"): an
	 *  image there is the template's, drawn as the template draws it. */
	templateFigures: string
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

interface Picture {
	type: 'png' | 'jpg' | 'gif' | 'bmp'
	data: Uint8Array
	width: number
	height: number
}

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0)
const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8)
const u32be = (b: Uint8Array, i: number) => u16be(b, i) * 65536 + u16be(b, i + 2)
const u32le = (b: Uint8Array, i: number) => u16le(b, i) + u16le(b, i + 2) * 65536

/** JPEG's start-of-frame markers, which carry the image's size. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

/** An image Word can embed, read off its bytes (never its name or declared type); null
 *  for anything else. */
export function pictureOf(data: Uint8Array): Picture | null {
	if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47)
		return { type: 'png', data, width: u32be(data, 16), height: u32be(data, 20) }
	if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46)
		return { type: 'gif', data, width: u16le(data, 6), height: u16le(data, 8) }
	if (data[0] === 0x42 && data[1] === 0x4d)
		return { type: 'bmp', data, width: u32le(data, 18), height: Math.abs(u32le(data, 22) | 0) }
	if (data[0] === 0xff && data[1] === 0xd8) {
		let i = 2
		while (i + 9 < data.length) {
			if (data[i] !== 0xff) return null
			const marker = data[i + 1] ?? 0
			if (marker === 0xff) {
				i++
				continue
			}
			if (SOF.has(marker))
				return { type: 'jpg', data, width: u16be(data, i + 7), height: u16be(data, i + 5) }
			i += 2 + u16be(data, i + 2)
		}
	}
	return null
}

/** Pixels at 96 dpi, as English Metric Units. */
const EMU_PER_PX = 9525
/** The widest a figure the CMS sizes itself may be: A4 less 2 cm margins, in pixels. */
const MAX_IMAGE_WIDTH_PX = 643
const MAX_IMAGE_HEIGHT_PX = 860
const ICON_PX = 28

/** The box icons the mapper reads by their Office names (map-to-content.ts `ICONS`), by
 *  the name the CMS gives them: what a box of that icon draws. */
const ICON_NAMES: Record<string, string> = {
	pen: 'Calligraphy Pen with solid fill',
	info: 'Information with solid fill',
	hand: 'Right pointing backhand index with solid fill',
	stopwatch: 'Stopwatch with solid fill',
	clipboard: 'Clipboard Checked with solid fill',
	speech: 'Chat with solid fill',
	care: 'Open hand with solid fill',
}

const CONTENT_TYPES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
	emf: 'image/x-emf',
	wmf: 'image/x-wmf',
	tif: 'image/tiff',
	tiff: 'image/tiff',
	odttf: 'application/vnd.openxmlformats-officedocument.obfuscatedFont',
}

/**
 * The paint of a box or a cell the CMS made in a colour family (a callout, a shaded cell)
 * and the template has no style for: the theme's own ink and soft tint for that family
 * (theme.css, light scheme), as the CMS's page paints it. A block read from Word keeps the
 * fill its cell has in the template instead.
 */
const OWN_PAINT: Record<ColorFamily, { ink: string; soft: string }> = {
	primary: { ink: '244A8F', soft: 'E3E9F3' },
	secondary: { ink: '1D2B57', soft: 'E1E4EC' },
	accent: { ink: '6A4C9C', soft: 'EDE8F4' },
	neutral: { ink: '5B6170', soft: 'EEEFF1' },
	info: { ink: '3A6FB0', soft: 'E5EDF6' },
	success: { ink: '0D7A3A', soft: 'E0F0E6' },
	warning: { ink: 'A87800', soft: 'FFF3CC' },
	error: { ink: 'B8323C', soft: 'F7E3E4' },
}

const shd = (fill: string) => tag('w:shd', { 'w:val': 'clear', 'w:color': 'auto', 'w:fill': fill })

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | null =>
	typeof value === 'number' && value > 0 ? value : null
const extensionOf = (path: string) => path.split('.').pop()?.toLowerCase() ?? ''
const fileName = (path: string) => path.split('/').pop() ?? path

// ---------------------------------------------------------------------------
// WordprocessingML pieces
// ---------------------------------------------------------------------------

/** The order Word requires of a paragraph's properties (CT_PPr). */
const PPR_ORDER = [
	'w:pStyle',
	'w:keepNext',
	'w:keepLines',
	'w:pageBreakBefore',
	'w:framePr',
	'w:widowControl',
	'w:numPr',
	'w:suppressLineNumbers',
	'w:pBdr',
	'w:shd',
	'w:tabs',
	'w:suppressAutoHyphens',
	'w:kinsoku',
	'w:wordWrap',
	'w:overflowPunct',
	'w:topLinePunct',
	'w:autoSpaceDE',
	'w:autoSpaceDN',
	'w:bidi',
	'w:adjustRightInd',
	'w:snapToGrid',
	'w:spacing',
	'w:ind',
	'w:contextualSpacing',
	'w:mirrorIndents',
	'w:suppressOverlap',
	'w:jc',
	'w:textDirection',
	'w:textAlignment',
	'w:textboxTightWrap',
	'w:outlineLvl',
	'w:divId',
	'w:cnfStyle',
	'w:rPr',
]

type Align = 'left' | 'center' | 'right'

/** How the reader reads an alignment: centred, right, or left (justified included). */
const readAlign = (jc: string | null): Align =>
	jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : 'left'

const alignOf = (value: unknown): Align | null =>
	value === 'center' || value === 'right' ? value : value === 'left' ? 'left' : null

/** A paragraph's properties: the ones given, with its style, numbering or alignment
 *  replaced where asked, in the order Word requires. A section break and a tracked change
 *  are never carried (the export is one section, and holds no revisions). */
function pPrOf(
	source: string,
	changes: { style?: string | null; numPr?: string | null; jc?: Align | null } = {},
): string {
	const parts = new Map<string, string>()
	if (source) {
		const el = parseXml(source)
		for (const c of childrenOf(el)) parts.set(c.name, sliceOf(source, c))
	}
	if (changes.style !== undefined) {
		if (changes.style) parts.set('w:pStyle', tag('w:pStyle', { 'w:val': changes.style }))
		else parts.delete('w:pStyle')
	}
	if (changes.numPr !== undefined) {
		if (changes.numPr) parts.set('w:numPr', changes.numPr)
		else parts.delete('w:numPr')
	}
	if (changes.jc !== undefined && changes.jc !== null)
		parts.set('w:jc', tag('w:jc', { 'w:val': changes.jc }))
	const body = PPR_ORDER.map((name) => parts.get(name) ?? '').join('')
	return body ? `<w:pPr>${body}</w:pPr>` : ''
}

/** The order Word requires of a run's properties (CT_RPr). */
const RPR_ORDER = [
	'w:rStyle',
	'w:rFonts',
	'w:b',
	'w:bCs',
	'w:i',
	'w:iCs',
	'w:caps',
	'w:smallCaps',
	'w:strike',
	'w:dstrike',
	'w:outline',
	'w:shadow',
	'w:emboss',
	'w:imprint',
	'w:noProof',
	'w:snapToGrid',
	'w:vanish',
	'w:webHidden',
	'w:color',
	'w:spacing',
	'w:w',
	'w:kern',
	'w:position',
	'w:sz',
	'w:szCs',
	'w:highlight',
	'w:u',
	'w:effect',
	'w:bdr',
	'w:shd',
	'w:fitText',
	'w:vertAlign',
	'w:rtl',
	'w:cs',
	'w:em',
	'w:lang',
	'w:eastAsianLayout',
	'w:specVanish',
	'w:oMath',
]

/** A source run's direct formatting carried onto the CMS's words (decision 181): the
 *  run's `<w:rPr>`, and whether the words are the source's own (paired) or new. */
interface Carried {
	rPr: string
	aligned: boolean
}

/** A `<w:rPr>`'s properties by name (a tracked change is never carried). */
function ownParts(rPr: string): Map<string, string> {
	const parts = new Map<string, string>()
	if (!rPr) return parts
	for (const c of childrenOf(parseXml(rPr))) parts.set(c.name, sliceOf(rPr, c))
	parts.delete('w:rPrChange')
	return parts
}

const ownCharacterStyle = (rPr: string): string | null =>
	rPr ? (childOf(parseXml(rPr), 'w:rStyle')?.attrs['w:val'] ?? null) : null

/** Run properties in the order Word requires. */
const ordered = (parts: Map<string, string>): string =>
	RPR_ORDER.map((name) => parts.get(name) ?? '').join('')

const numPrXml = (numId: string, ilvl: number) =>
	`<w:numPr>${tag('w:ilvl', { 'w:val': ilvl })}${tag('w:numId', { 'w:val': numId })}</w:numPr>`

const textRun = (text: string, rPr = '') =>
	`<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeText(text)}</w:t></w:r>`

const EMPTY_PARAGRAPH = '<w:p/>'

// ---------------------------------------------------------------------------
// The flow: what the walk writes, before tables are assembled
// ---------------------------------------------------------------------------

/** Where in the template a unit goes: a cell of one of its rows. */
interface Place {
	row: TemplateRow
	cell: number
}

/** The alternative of a `variants` a unit belongs to. */
interface Alternative {
	group: number
	index: number
}

interface ParaUnit {
	kind: 'p'
	/** The Word id it keeps (its `source`), when it has one. */
	id: string | null
	pPr: string
	body: string
	at: Place | null
	alt?: Alternative
}

interface TableUnit {
	kind: 'tbl'
	xml: string
	at: Place | null
	alt?: Alternative
}

/** A row the CMS names but holds nothing in: written as the template has it. */
interface RowUnit {
	kind: 'row'
	row: TemplateRow
	/** An "Or" between two alternatives. */
	or: boolean
	alt?: Alternative
}

type Unit = ParaUnit | TableUnit | RowUnit

const rowOf = (u: Unit): TemplateRow | null => (u.kind === 'row' ? u.row : (u.at?.row ?? null))

/** The rows a container's source names, and where its blocks are going. */
interface Frame {
	rows: TemplateRow[]
	cursor: Place | null
	/** Only blocks read from these rows go into them (a section heading's row). */
	strict: boolean
}

/** Where a block sits. */
interface Ctx {
	frame: Frame | null
	/** In a table cell: a paragraph the CMS made is Table text there, Body outside. */
	inCell: boolean
	/** In a header cell: a paragraph the CMS made is Table col head. */
	header?: boolean
	/** The Word heading level of the section the body belongs to. */
	level: number
	listLevel: number
	/** Guidance: a paragraph the CMS made takes the instruction style. */
	instruction: boolean
	alt?: Alternative
}

/** A row's cell of words: where a block with no cell of its own goes. The first that
 *  holds words in the template, else the first that is not an icon's or a merge's. */
const contentCell = (row: TemplateRow): number => {
	const worded = row.cells.findIndex((c) => c.paragraphs.some((p) => p.worded))
	if (worded >= 0) return worded
	const open = row.cells.findIndex((c) => !c.iconOnly && !c.continues)
	return open < 0 ? 0 : open
}

const firstId = (source: unknown): string | null => str(source).split(' ')[0] || null

// ---------------------------------------------------------------------------
// The writer
// ---------------------------------------------------------------------------

/** The style names the CMS's own blocks take, by role (Cancer Australia's styles). */
const ROLE = {
	body: 'Body',
	cell: 'Table text',
	band: 'White bold header',
	instruction: 'OCP - instruction for writer',
	carePoint: 'Body',
	header: 'Table col head',
	endnote: 'endnote text',
	footnote: 'footnote text',
	hyperlink: 'Hyperlink',
	endnoteReference: 'endnote reference',
	footnoteReference: 'footnote reference',
	tableGrid: 'Table Grid',
	pageHeader: 'header',
} as const

interface Rel {
	id: string
	type: string
	target: string
	external: boolean
}

class Relationships {
	private readonly byKey = new Map<string, Rel>()
	constructor(private readonly prefix: string) {}
	add(type: string, target: string, external = false): string {
		const key = `${type}|${target}|${external}`
		const found = this.byKey.get(key)
		if (found) return found.id
		const id = `${this.prefix}${this.byKey.size + 1}`
		this.byKey.set(key, { id, type, target, external })
		return id
	}
	xml(): string {
		const rels = [...this.byKey.values()]
			.map((r) =>
				tag('Relationship', {
					Id: r.id,
					Type: `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}`,
					Target: r.target,
					TargetMode: r.external ? 'External' : undefined,
				}),
			)
			.join('')
		return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
	}
}

const HYPERLINK = 'hyperlink'
const IMAGE = 'image'

class Writer {
	readonly docRels = new Relationships('rId')
	readonly footnoteRels = new Relationships('rId')
	readonly endnoteRels = new Relationships('rId')
	/** Package parts the file carries beyond its own XML, by path. */
	readonly media = new Map<string, Uint8Array>()
	readonly footnotes: string[] = []
	readonly endnotes: string[] = []
	private readonly endnoteOf = new Map<string, number>()
	/** The icon each template row draws, as the block that names it says. */
	private readonly rowIcon = new Map<TemplateRow, { name?: string; src?: string }>()
	/** Template rows written without their id: the CMS does not keep it (an icon list's). */
	private readonly anonymous = new Set<TemplateRow>()
	/** The Word ids of the "Or"s the CMS's alternatives name (their `source`). */
	private readonly separators = new Set<string>()
	/** Whether the paragraph being written was read from Word (see `rPr`). */
	private sourced = false
	/** The section's blocks the pathway wrote, and whether one is being written. */
	private written: 'all' | ReadonlySet<string> | null = null
	private inWritten = false
	/** The Word paragraph it was read from, whose direct formatting it carries (181). */
	private source: TemplateParagraph | null = null
	private readonly bookmarks = new Map<string, string>()
	private readonly writtenIds = new Set<string>()
	private nextBookmark = 1
	private nextDrawing = 1
	private nextGroup = 1
	/** The notes part being written into: links there belong to its relationships. */
	private rels: Relationships = this.docRels

	constructor(
		private readonly input: DraftDocxInput,
		private readonly pictures: Map<string, Picture>,
	) {
		input.sections.forEach((s, i) => {
			if (s.address) this.bookmarks.set(s.address, `_ocp_${i + 1}`)
		})
	}

	private get t(): TemplateBase {
		return this.input.template
	}

	private styleId(name: string, type: 'paragraph' | 'character' | 'table' = 'paragraph') {
		return this.t.styles.id(type, name)
	}

	// -- runs ----------------------------------------------------------------

	/**
	 * Run properties stating the marks against the paragraph's style: only what differs from
	 * what the style gives. In a paragraph read from Word a mark's absence is the source's
	 * own (its run was not bold where its style is), so it is stated; in one the CMS made,
	 * its style's look is its role's (a band is bold), and only the marks are added.
	 */
	private rPr(
		marks: readonly JsonMark[] | null,
		paragraphStyle: string | null,
		characterStyle: string | null,
		linked: boolean,
		own?: Carried,
	): string {
		// The source run's own properties (decision 181), less what the CMS holds: its marks
		// (bold, italic, underline, strike, raised or lowered) and its links; a slot is the
		// source's highlight where the words are the source's, the CMS's where they are new.
		// In a pathway's draft, yellow is the slot (the template's legend), so it is carried only
		// onto words the CMS still holds as a slot: a slot the pathway filled (the subject, written
		// in its place, and the spaces Word highlighted beside it) is a slot no more. Any other
		// highlight is the source's direct formatting, and a template's are carried as Word has
		// them. Words the CMS holds no marks for (`marks` null) keep the source's toggles too.
		const parts = ownParts(own?.rPr ?? '')
		const style = characterStyle ?? ownCharacterStyle(own?.rPr ?? '')
		const aligned = own?.aligned ? parts.get('w:highlight') : undefined
		// (`aligned` is the highlight element itself: parseXml returns its root.)
		const filledSlot =
			this.written !== null &&
			aligned !== undefined &&
			parseXml(aligned).attrs['w:val'] === 'yellow' &&
			marks !== null &&
			!marks.some((m) => m.type === 'placeholder')
		const sourceHighlight = filledSlot ? undefined : aligned
		parts.delete('w:rStyle')
		parts.delete('w:highlight')
		if (marks === null) {
			if (style) parts.set('w:rStyle', tag('w:rStyle', { 'w:val': style }))
			if (sourceHighlight) parts.set('w:highlight', sourceHighlight)
			return ordered(parts)
		}
		for (const name of ['w:b', 'w:i', 'w:strike', 'w:u', 'w:vertAlign']) parts.delete(name)
		const has = (type: string) => marks.some((m) => m.type === type)
		const base = this.t.styles.toggles(paragraphStyle, style)
		const want: Toggles = {
			bold: has('bold'),
			italic: has('italic'),
			// A link's underline is its style's; the CMS holds none of its own.
			underline: linked ? base.underline : has('underline') || has('insertion'),
			strike: has('strike') || has('deletion'),
			vertAlign: has('superscript') ? 'superscript' : has('subscript') ? 'subscript' : 'baseline',
			highlight: has('placeholder') ? 'yellow' : base.highlight,
		}
		const off = this.sourced
		const onOff = (name: string, on: boolean, was: boolean) => {
			if (on !== was && (on || off)) parts.set(name, on ? `<${name}/>` : `<${name} w:val="0"/>`)
		}
		const changed = <T>(now: T, was: T, unset: T) => now !== was && (off || now !== unset)
		if (style) parts.set('w:rStyle', tag('w:rStyle', { 'w:val': style }))
		onOff('w:b', want.bold, base.bold)
		onOff('w:i', want.italic, base.italic)
		onOff('w:strike', want.strike, base.strike)
		if (own?.aligned) {
			if (sourceHighlight) parts.set('w:highlight', sourceHighlight)
		} else if (changed(want.highlight, base.highlight, null))
			parts.set('w:highlight', tag('w:highlight', { 'w:val': want.highlight ?? 'none' }))
		if (changed(want.underline, base.underline, false))
			parts.set('w:u', tag('w:u', { 'w:val': want.underline ? 'single' : 'none' }))
		if (changed(want.vertAlign, base.vertAlign, 'baseline'))
			parts.set('w:vertAlign', tag('w:vertAlign', { 'w:val': want.vertAlign }))
		return ordered(parts)
	}

	/** A note marker's run properties: the source marker's own (decision 181) in the note
	 *  reference style. */
	private noteRPr(own: string, style: string | null, raised = false): string {
		const parts = ownParts(own)
		parts.delete('w:rStyle')
		if (style) parts.set('w:rStyle', tag('w:rStyle', { 'w:val': style }))
		if (raised) parts.set('w:vertAlign', tag('w:vertAlign', { 'w:val': 'superscript' }))
		return ordered(parts)
	}

	/** A note marker's run properties: a marker read from Word keeps its own whole, its
	 *  character style (or none, where Word raised it directly) included (decision 181); one
	 *  the CMS placed takes the note reference style, raised where the template has none. */
	private markerRPr(own: string | undefined, style: string | null): string {
		return own !== undefined ? ordered(ownParts(own)) : this.noteRPr('', style, style === null)
	}

	/**
	 * The direct formatting each of a paragraph's words carries from the Word paragraph it
	 * was read from (decision 181), matched by paragraph id: the CMS's words paired with the
	 * source's character by character; a word the CMS wrote (no pair) takes the formatting
	 * of the words before it, as typing in Word does (after it, at the start). By inline
	 * node: its words in pieces of one formatting.
	 */
	private carried(nodes: readonly JsonNode[], source: TemplateParagraph) {
		const words = nodes.map((n, i) =>
			n.type === 'text'
				? (n.text ?? '')
				: n.type === 'hardBreak'
					? '\n'
					: n.type === 'sectionRef'
						? sectionRefText(this.input.derived.sections, sectionRefAttrs(n)).text
						: n.type === 'mention'
							? str(n.attrs?.value)
							: n.type === 'citation' && citationAsSet(n.attrs)
								? (citationAsSet(n.attrs) ?? '')
								: n.type === 'citation' && nodes[i - 1]?.type === 'citation'
									? ','
									: '',
		)
		const mine = words.join('')
		const theirs = source.runs.map((r) => r.text).join('')
		const runAt: number[] = []
		source.runs.forEach((r, k) => {
			for (let c = 0; c < r.text.length; c++) runAt.push(k)
		})
		const pairedWith = new Int32Array(mine.length).fill(-1)
		for (const [a, b] of align(mine, theirs)) pairedWith[a] = b
		const own: Carried[] = []
		let last: string | null = null
		for (let c = 0; c < mine.length; c++) {
			const b = pairedWith[c] ?? -1
			if (b >= 0) {
				last = source.runs[runAt[b] ?? 0]?.rPr ?? ''
				own.push({ rPr: last, aligned: true })
			} else own.push({ rPr: last ?? '', aligned: false })
		}
		const first = own.find((o) => o.aligned)?.rPr ?? source.runs[0]?.rPr ?? ''
		for (const o of own) {
			if (o.aligned || o.rPr) break
			o.rPr = first
		}
		const pieces = new Map<number, { text: string; own: Carried }[]>()
		let at = 0
		words.forEach((text, i) => {
			const list: { text: string; own: Carried }[] = []
			for (let c = 0; c < text.length; c++) {
				const o = own[at + c] as Carried
				const prev = list.at(-1)
				if (prev && prev.own.rPr === o.rPr && prev.own.aligned === o.aligned) prev.text += text[c]
				else list.push({ text: text[c] as string, own: o })
			}
			pieces.set(i, list)
			at += text.length
		})
		return pieces
	}

	/** Where a link goes from Word: an address as written, a path on this site made whole,
	 *  a section of this document its heading's bookmark. */
	private target(href: string): { url: string } | { anchor: string } | null {
		if (href.startsWith('#')) {
			const anchor = this.bookmarks.get(href.slice(1))
			return anchor ? { anchor } : null
		}
		if (href.startsWith('/')) return { url: `${this.input.origin}${href}` }
		if (href === '') return null
		return { url: href }
	}

	private hyperlink(target: { url: string } | { anchor: string }, runs: string): string {
		if ('anchor' in target)
			return `<w:hyperlink w:anchor="${escapeAttr(target.anchor)}" w:history="1">${runs}</w:hyperlink>`
		const id = this.rels.add(HYPERLINK, target.url, true)
		return `<w:hyperlink r:id="${id}" w:history="1">${runs}</w:hyperlink>`
	}

	/** Inline content as runs, in a paragraph of the given style. `unmarked` names the nodes
	 *  whose words the CMS holds no marks for (a title): they keep their source run's. */
	runs(
		nodes: readonly JsonNode[],
		style: string | null,
		unmarked: ReadonlySet<number> = new Set(),
	): string {
		const out: string[] = []
		const hyperlinkStyle = this.styleId(ROLE.hyperlink, 'character')
		// Consecutive runs to one place are one hyperlink.
		let open: { key: string; target: { url: string } | { anchor: string }; runs: string[] } | null =
			null
		const close = () => {
			if (open) out.push(this.hyperlink(open.target, open.runs.join('')))
			open = null
		}
		const push = (xml: string, link: { url: string } | { anchor: string } | null) => {
			const key = link ? JSON.stringify(link) : ''
			if (!link) {
				close()
				out.push(xml)
				return
			}
			if (open?.key !== key) {
				close()
				open = { key, target: link, runs: [] }
			}
			open.runs.push(xml)
		}
		const source = this.source
		const pieces = source ? this.carried(nodes, source) : null
		/** Words in the pieces of their source formatting (one piece, none, without one). */
		const words = (i: number, text: string) =>
			pieces?.get(i) ?? [{ text, own: undefined as Carried | undefined }]
		// The source paragraph's note markers, in order, for the CMS's.
		let marker = 0
		let lastMarker: string | undefined
		nodes.forEach((node, i) => {
			switch (node.type) {
				case 'text': {
					const marks = node.marks ?? []
					const linkMark = marks.find(
						(m) => m.type === 'link' || m.type === 'pathwayLink' || m.type === 'sectionLink',
					)
					// Typed links (P-5): a section of this document by key, at its heading's
					// bookmark; a Principle's section by key as the Principles stand.
					const href =
						linkMark?.type === 'sectionLink'
							? `#${sectionLinkTarget(linkMark, this.input.derived.sections).address}`
							: linkMark?.type === 'link'
								? linkHref(linkMark, this.input.derived.principles)
								: str(linkMark?.attrs?.href)
					const target = linkMark ? this.target(href) : null
					for (const piece of words(i, node.text ?? ''))
						push(
							textRun(
								piece.text,
								this.rPr(
									unmarked.has(i) ? null : marks,
									style,
									target ? hyperlinkStyle : null,
									target !== null,
									piece.own,
								),
							),
							target,
						)
					break
				}
				case 'hardBreak': {
					// A line break read from Word is set in its run's properties (181); the CMS
					// holds no marks for it unless it was given some.
					const own = words(i, '\n')[0]?.own
					const rPr = own
						? this.rPr(node.marks?.length ? node.marks : null, style, null, false, own)
						: ''
					push(`<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:br/></w:r>`, null)
					break
				}
				case 'citation': {
					// As its drafters typed or lettered it (decision 187): their words or their raised
					// letter, in the formatting Word had them in, their parentheses and commas the
					// text around it; no endnote.
					const asSet = citationAsSet(node.attrs)
					if (asSet) {
						for (const piece of words(i, asSet)) {
							const raised = !!node.attrs?.letter
							const rPr = piece.own
								? this.rPr(null, style, null, false, piece.own)
								: raised
									? this.noteRPr('', null, true)
									: this.rPr(null, style, null, false)
							push(textRun(piece.text, rPr), null)
						}
						break
					}
					// Author–date (V-8): the reference's label in the text, a run of them in one
					// parenthesis; the list after the text holds the references (referenceList).
					const label = authorDateOf(this.input.derived, str(node.attrs?.referenceId))
					if (label) {
						const opens = nodes[i - 1]?.type !== 'citation'
						const closes = nodes[i + 1]?.type !== 'citation'
						push(
							textRun(
								`${opens ? '(' : '; '}${label}${closes ? ')' : ''}`,
								this.rPr(null, style, null, false),
							),
							null,
						)
						break
					}
					// The separator the page draws between two markers of one run ("26,27"): the
					// source's own where it printed one there.
					if (nodes[i - 1]?.type === 'citation') {
						const [piece] = words(i, ',')
						push(
							textRun(
								',',
								piece?.own?.aligned
									? this.rPr(null, style, null, false, piece.own)
									: this.noteRPr(lastMarker ?? '', null, true),
							),
							null,
						)
					}
					lastMarker = source?.notes[marker++]
					push(this.citation(str(node.attrs?.referenceId), lastMarker), null)
					break
				}
				case 'sectionRef': {
					const ref = sectionRefText(this.input.derived.sections, sectionRefAttrs(node))
					const target = this.target(`#${ref.address}`)
					// Its words are the target's; read from Word, they keep the run properties
					// of the words they stand for (181), the CMS holding no marks for them.
					const marks = node.marks?.length ? node.marks : null
					for (const piece of words(i, ref.text))
						push(
							textRun(
								piece.text,
								this.rPr(
									piece.own ? marks : (marks ?? []),
									style,
									target ? hyperlinkStyle : null,
									target !== null,
									piece.own,
								),
							),
							target,
						)
					break
				}
				case 'footnote':
					push(this.footnote(node, source?.notes[marker++]), null)
					break
				case 'mention':
					for (const piece of words(i, str(node.attrs?.value)))
						push(
							textRun(piece.text, this.rPr(node.marks ?? [], style, null, false, piece.own)),
							null,
						)
					break
				case 'image':
					push(this.figure(node), null)
					break
				default:
					close()
					out.push(this.runs(node.content ?? [], style))
			}
		})
		close()
		return out.join('')
	}

	// -- notes ---------------------------------------------------------------

	/** A citation: the reference's endnote at its first citation; after that, its number,
	 *  raised as the endnote's own marker is. */
	private citation(referenceId: string, own: string | undefined): string {
		const markStyle = this.styleId(ROLE.endnoteReference, 'character')
		const n = this.input.derived.referenceNumbers[referenceId]
		const reference = this.input.references.find((r) => r.number === n)
		const seen = this.endnoteOf.get(referenceId)
		if (!reference || seen !== undefined)
			return textRun(String(n ?? '?'), this.markerRPr(own, markStyle))
		const id = this.endnotes.length + 1
		this.endnoteOf.set(referenceId, id)
		const rels = this.rels
		this.rels = this.endnoteRels
		// A reference read from Word: its own endnote paragraph's properties and formatting
		// (181); any other, the template's first endnote's.
		const source = this.referenceSource(reference)
		const note = source ? { pPr: pPrOf(source.pPr), style: source.style } : this.notePPr('endnote')
		// The reference's words are its own endnote's, whoever wrote the block citing it.
		const writing = this.inWritten
		this.inWritten = false
		const runs = this.referenceRuns(reference, note.style)
		this.inWritten = writing
		this.rels = rels
		// A reference read from Word keeps its endnote's Word id, as a paragraph keeps its own:
		// the note is the one it was read from, whatever number it now prints.
		const paraId = reference.source?.split(' ')[0]
		const ids = paraId ? ` w14:paraId="${paraId}" w14:textId="77777777"` : ''
		this.endnotes.push(
			`<w:endnote w:id="${id}"><w:p${ids}>${note.pPr}<w:r>${markStyle ? `<w:rPr>${tag('w:rStyle', { 'w:val': markStyle })}</w:rPr>` : ''}<w:endnoteRef/></w:r>${textRun(' ')}${runs}</w:p></w:endnote>`,
		)
		const rPr = this.markerRPr(own, markStyle)
		return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:endnoteReference w:id="${id}"/></w:r>`
	}

	/** A note's paragraph as the template sets its own first one; Word's style for the
	 *  note where it has none. */
	private notePPr(kind: 'footnote' | 'endnote'): { pPr: string; style: string | null } {
		const own = this.t.notePPr[kind]
		if (own) {
			const style =
				childOf(parseXml(own), 'w:pStyle')?.attrs['w:val'] ?? this.t.styles.defaultParagraph
			return { pPr: pPrOf(own), style }
		}
		const style = this.styleId(kind === 'footnote' ? ROLE.footnote : ROLE.endnote)
		return { pPr: pPrOf('', { style }), style }
	}

	/** The endnote paragraph a reference was read from, when the template has it. */
	private referenceSource(reference: ListedReference): TemplateParagraph | null {
		if (!reference.content?.length) return null
		const first = reference.source?.split(' ')[0]
		return (first && this.t.paragraphs.get(first)) || null
	}

	/** A reference as the published list prints it: as Word sets it, for one read from Word
	 *  (V-8), in its endnote's own formatting (181); else a printed address is its link. */
	private referenceRuns(reference: ListedReference, style: string | null): string {
		if (reference.content?.length) {
			const content = reference.content
			return this.within(this.referenceSource(reference), () => this.runs(content, style))
		}
		const linkStyle = this.styleId(ROLE.hyperlink, 'character')
		const link = (href: string, text: string) =>
			this.hyperlink({ url: href }, textRun(text, this.rPr([], style, linkStyle, true)))
		const split = printedAddress(reference.citation)
		if (split)
			return [
				textRun(`${split.before}<`),
				link(reference.url ?? hrefOf(split.address), split.address),
				textRun(`>${split.after}`),
			].join('')
		return [
			textRun(reference.citation),
			...(reference.url ? [textRun(' '), link(reference.url, reference.url)] : []),
		].join('')
	}

	/** A footnote: as Word sets it, for one read from Word, in its own note's paragraph and
	 *  formatting (181); else its text. */
	private footnote(node: JsonNode, own: string | undefined): string {
		const markStyle = this.styleId(ROLE.footnoteReference, 'character')
		const mark = markStyle ? `<w:rPr>${tag('w:rStyle', { 'w:val': markStyle })}</w:rPr>` : ''
		const id = this.footnotes.length + 1
		const content = Array.isArray(node.attrs?.content)
			? (node.attrs.content as unknown as JsonNode[])
			: null
		const first = str(node.attrs?.source).split(' ')[0]
		const source = content?.length && first ? (this.t.paragraphs.get(first) ?? null) : null
		const note = source ? { pPr: pPrOf(source.pPr), style: source.style } : this.notePPr('footnote')
		const rels = this.rels
		this.rels = this.footnoteRels
		// Word's own words hold the space it typed after the marker; the CMS's text does not.
		const words = content?.length
			? this.within(source, () => this.runs(content, note.style))
			: textRun(` ${str(node.attrs?.text)}`)
		this.rels = rels
		this.footnotes.push(
			`<w:footnote w:id="${id}"><w:p>${note.pPr}<w:r>${mark}<w:footnoteRef/></w:r>${words}</w:p></w:footnote>`,
		)
		const rPr = this.markerRPr(own, markStyle)
		return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:footnoteReference w:id="${id}"/></w:r>`
	}

	/** Where the document prints author–date (V-8): its references as a list, in the order of
	 *  their words (the author first), each as the published list prints it, under the
	 *  template's own References heading (`underPart`), else after the text under a heading
	 *  of its own. Numbered, none: the endnotes are the list. */
	referenceList(underPart: boolean): string {
		if (this.input.derived.citationStyle !== 'author-date') return ''
		const heading = this.styleId('heading 1')
		const listed = [...this.input.references].sort((a, b) => a.citation.localeCompare(b.citation))
		return [
			...(underPart ? [] : [`<w:p>${pPrOf('', { style: heading })}${textRun('References')}</w:p>`]),
			...listed.map((r) => `<w:p>${pPrOf('', {})}${this.referenceRuns(r, null)}</w:p>`),
		].join('')
	}

	// -- drawings ------------------------------------------------------------

	/** The template's front matter, as the template has it (decision 173): the cover's
	 *  banner the export is written beneath. */
	front(): string {
		return this.t.front
			.map((p) => {
				if (p.drawings.length === 0) return this.paragraphXmlOf(p) ?? ''
				if (p.worded)
					throw new Error(
						`the template's front paragraph ${p.id} holds words and a drawing: write it as the template has it`,
					)
				return `<w:p>${pPrOf(p.pPr)}${p.drawings.map((d) => this.copied(d)).join('')}</w:p>`
			})
			.join('')
	}

	/** A drawing the template embeds, copied into this file with the parts it shows. */
	private copied(drawing: TemplateDrawing): string {
		let xml = drawing.xml
		for (const [rid, part] of drawing.embeds) {
			const bytes = this.t.files.get(part)
			if (!bytes) continue
			const path = `media/${fileName(part)}`
			this.media.set(`word/${path}`, bytes)
			const id = this.docRels.add(IMAGE, path)
			xml = xml
				.replaceAll(`r:embed="${rid}"`, `r:embed="${id}"`)
				.replaceAll(`r:link="${rid}"`, `r:link="${id}"`)
		}
		const docPr = this.nextDrawing++
		return `<w:r>${xml
			.replace(/(<wp:docPr\b[^>]*?\bid=")\d+"/, `$1${docPr}"`)
			.replace(/\s+wp14:(anchorId|editId)="[^"]*"/g, '')}</w:r>`
	}

	/** An image the CMS sized or placed itself: inline, its own size or the column's. */
	private picture(
		picture: Picture,
		src: string,
		alt: string,
		width?: number | null,
		height?: number | null,
	): string {
		const w = width ?? picture.width
		const h = width && height ? height : (picture.height * w) / Math.max(1, picture.width)
		const scale = Math.min(
			1,
			MAX_IMAGE_WIDTH_PX / Math.max(1, w),
			MAX_IMAGE_HEIGHT_PX / Math.max(1, h),
		)
		const cx = Math.max(1, Math.round(w * scale)) * EMU_PER_PX
		const cy = Math.max(1, Math.round(h * scale)) * EMU_PER_PX
		const path = `media/cms-${this.media.size + 1}.${picture.type}`
		this.media.set(`word/${path}`, picture.data)
		const id = this.docRels.add(IMAGE, path)
		const n = this.nextDrawing++
		const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
		const pic = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
		return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${n}" name="${escapeAttr(fileName(src))}" descr="${escapeAttr(alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${a}" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="${a}"><a:graphicData uri="${pic}"><pic:pic xmlns:pic="${pic}"><pic:nvPicPr><pic:cNvPr id="${n}" name="${escapeAttr(fileName(src))}" descr="${escapeAttr(alt)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
	}

	/** The template's own drawing of a file it embeds, when `src` is one of its figures. */
	private templateDrawing(src: string): TemplateDrawing | null {
		if (!src.startsWith(this.input.templateFigures)) return null
		// A metafile is served as the SVG drawn from it: the template draws the metafile.
		const name = fileName(src)
		return this.t.drawingsByMedia.get(metafileOf(name) ?? name) ?? null
	}

	/** A figure: the template's as the template draws it; any other as the CMS sizes it;
	 *  one Word cannot take here (SVG, WebP) its alt text in brackets. */
	private figure(node: JsonNode): string {
		const src = str(node.attrs?.src)
		const alt = str(node.attrs?.alt)
		const width = num(node.attrs?.width)
		const own = width === null ? this.templateDrawing(src) : null
		if (own) return this.copied(own)
		const picture = this.pictures.get(src)
		if (!picture || picture.width === 0 || picture.height === 0)
			return textRun(`[${alt || 'Image'}]`)
		return this.picture(picture, src, alt, width, num(node.attrs?.height))
	}

	/** An icon by its Office name (a box's) or its file (a list item's, a section's). */
	private icon(icon: { name?: string; src?: string }, inCell: TemplateCell | null): string {
		const drawn = inCell?.paragraphs.flatMap((p) => p.drawings) ?? []
		if (icon.name) {
			const own = drawn.find((d) => d.name === icon.name) ?? this.t.drawingsByName.get(icon.name)
			return own ? this.copied(own) : ''
		}
		if (icon.src) {
			const own =
				drawn.find((d) => d.media.some((m) => fileName(m) === fileName(icon.src ?? ''))) ??
				this.templateDrawing(icon.src)
			if (own) return this.copied(own)
			const picture = this.pictures.get(icon.src)
			if (!picture) return ''
			const scale = ICON_PX / Math.max(picture.width, picture.height, 1)
			return this.picture(picture, icon.src, '', picture.width * scale, picture.height * scale)
		}
		return ''
	}

	// -- paragraphs ------------------------------------------------------------

	private templateParagraph(source: unknown): TemplateParagraph | null {
		const id = firstId(source)
		return id ? (this.t.paragraphs.get(id) ?? null) : null
	}

	/** The id a paragraph keeps: its source's first, once in the file. */
	private keepId(source: unknown): string | null {
		const id = firstId(source)
		if (!id || this.writtenIds.has(id)) return null
		this.writtenIds.add(id)
		return id
	}

	/** Where a block goes in the container it sits in: the cell of the row its paragraph
	 *  sat in, when the container names that row; else where the container's last block
	 *  went (its first row's cell of words, to begin with). */
	private place(ctx: Ctx, source: unknown): Place | null {
		const frame = ctx.frame
		if (!frame) return null
		const cell = this.templateParagraph(source)?.cell
		if (cell && frame.rows.includes(cell.row)) {
			frame.cursor = { row: cell.row, cell: cell.index }
			return frame.cursor
		}
		if (frame.strict) return null
		if (!frame.cursor) {
			const row = frame.rows[0] as TemplateRow
			frame.cursor = { row, cell: contentCell(row) }
		}
		return frame.cursor
	}

	/** Writes a paragraph's words as read from its Word paragraph (or as the CMS's own: in a
	 *  block the pathway wrote, unless the paragraph is its own Word file's, the one its words
	 *  were read from). */
	private within<T>(source: TemplateParagraph | null, write: () => T): T {
		const was = { sourced: this.sourced, source: this.source }
		const own = this.inWritten && !(source && this.t.own?.has(source.id)) ? null : source
		this.sourced = own !== null
		this.source = own
		try {
			return write()
		} finally {
			this.sourced = was.sourced
			this.source = was.source
		}
	}

	private roleStyle(ctx: Ctx): string | null {
		return this.styleId(
			ctx.instruction
				? ROLE.instruction
				: ctx.header
					? ROLE.header
					: ctx.inCell
						? ROLE.cell
						: ROLE.body,
		)
	}

	/**
	 * A paragraph: its source paragraph's properties, else its role's style. The CMS's
	 * alignment where it states one that differs; a list item's numbering where the CMS's
	 * kind of item is not the one its paragraph was numbered as (`numbering`: the style
	 * and numbering to take instead).
	 */
	private para(
		node: JsonNode,
		ctx: Ctx,
		roleStyle: string | null,
		content: string | ((style: string | null) => string),
		numbering: { style: string | null; numPr: string | null } | null = null,
	): ParaUnit {
		const source = node.attrs?.source
		const tp = this.templateParagraph(source)
		let style = tp ? tp.style : roleStyle
		const changes: Parameters<typeof pPrOf>[1] = {}
		if (numbering) {
			style = numbering.style
			changes.style = numbering.style
			changes.numPr = numbering.numPr
		} else if (!tp) changes.style = roleStyle
		const stated = alignOf(node.attrs?.textAlign)
		if (stated) {
			const own = tp?.pPr ? childOf(parseXml(tp.pPr), 'w:jc')?.attrs['w:val'] : undefined
			if (readAlign(own ?? this.t.styles.jc(style)) !== stated) changes.jc = stated
		}
		const pPr = pPrOf(tp?.pPr ?? '', changes)
		let body = this.writing([node], () =>
			this.within(tp, () => (typeof content === 'string' ? content : content(style))),
		)
		// An empty paragraph read from Word was kept for the bookmark it holds (a place a link
		// lands): it holds one here too.
		if (body === '' && tp) {
			const n = this.nextBookmark++
			body = `<w:bookmarkStart w:id="${n}" w:name="_ocp_p_${tp.id}"/><w:bookmarkEnd w:id="${n}"/>`
		}
		return {
			kind: 'p',
			id: this.keepId(source),
			pPr,
			body,
			at: this.place(ctx, source),
			...(ctx.alt ? { alt: ctx.alt } : {}),
		}
	}

	// -- blocks ------------------------------------------------------------------

	blocks(nodes: readonly JsonNode[], ctx: Ctx): Unit[] {
		const out: Unit[] = []
		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i] as JsonNode
			// Rows of [icon | text] (decision 59) are a table where Cancer Australia draws them.
			if (node.type === 'list' && str(node.attrs?.icon) && !this.inFrame(node, ctx)) {
				const run: JsonNode[] = [node]
				while (nodes[i + 1]?.type === 'list' && str(nodes[i + 1]?.attrs?.icon))
					run.push(nodes[++i] as JsonNode)
				out.push(...this.writing(run, () => this.iconList(run, ctx)))
				continue
			}
			out.push(...this.block(node, ctx))
		}
		return out
	}

	/** Whether an icon row's paragraph sat in a row its container names. */
	private inFrame(node: JsonNode, ctx: Ctx): boolean {
		if (!ctx.frame) return false
		const frame = ctx.frame
		if (this.rowsOf(node.attrs?.source).some((row) => frame.rows.includes(row))) return true
		let source: unknown = null
		walkNodes(node, (n) => {
			if (source === null && n.attrs?.source) source = n.attrs.source
		})
		const cell = this.templateParagraph(source)?.cell
		return cell !== undefined && cell !== null && ctx.frame.rows.includes(cell.row)
	}

	/** Whether a block is one the pathway wrote (`DocxSection.written`). */
	private writtenBlock(node: JsonNode): boolean {
		const written = this.written
		if (!written) return false
		const id = str(node.attrs?.blockId)
		return written === 'all' || (id !== '' && written.has(id))
	}

	/** Writes a block, and everything in it, as the pathway's where the pathway wrote it. */
	private writing<T>(nodes: readonly JsonNode[], write: () => T): T {
		if (this.inWritten || !nodes.every((n) => this.writtenBlock(n))) return write()
		this.inWritten = true
		try {
			return write()
		} finally {
			this.inWritten = false
		}
	}

	private block(node: JsonNode, ctx: Ctx): Unit[] {
		return this.writing([node], () => this.blockOf(node, ctx))
	}

	private blockOf(node: JsonNode, ctx: Ctx): Unit[] {
		const children = node.content ?? []
		switch (node.type) {
			case 'paragraph':
				return [this.para(node, ctx, this.roleStyle(ctx), (style) => this.runs(children, style))]
			case 'heading': {
				const level = Math.min(9, Math.max(ctx.level + 1, num(node.attrs?.level) ?? 1))
				return [
					this.para(node, ctx, this.styleId(`heading ${level}`), (style) =>
						this.runs(children, style),
					),
				]
			}
			case 'banner': {
				const role = node.attrs?.tone === 'sub' ? this.styleId(ROLE.cell) : this.styleId(ROLE.band)
				return [this.para(node, ctx, role, (style) => this.runs(children, style))]
			}
			case 'carePoint':
				return [
					this.para(node, ctx, this.styleId(ROLE.carePoint), (style) => this.runs(children, style)),
				]
			case 'guidance':
				return this.blocks(children, { ...ctx, instruction: true })
			case 'list':
				return this.listItem(node, ctx)
			case 'image':
				return [this.para(node, ctx, this.roleStyle(ctx), this.figure(node))]
			case 'figureRow':
				return [
					this.para(
						node,
						ctx,
						this.roleStyle(ctx),
						children
							.map((image, i) => `${i > 0 ? textRun('  ') : ''}${this.figure(image)}`)
							.join(''),
					),
				]
			case 'horizontalRule':
				return [
					{
						kind: 'p',
						id: this.keepId(node.attrs?.source),
						pPr: `<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr>`,
						body: '',
						at: this.place(ctx, node.attrs?.source),
					},
				]
			case 'pageBreak':
				return [
					{
						kind: 'p',
						id: null,
						pPr: '',
						body: '<w:r><w:br w:type="page"/></w:r>',
						at: this.place(ctx, null),
					},
				]
			case 'box':
				return this.box(node, ctx)
			case 'timeframe':
				return this.timeframe(node, ctx)
			case 'table':
				return this.table(node, ctx)
			case 'columns':
				return this.columns(node, ctx)
			case 'variants':
				return this.variants(node, ctx)
			case 'resourceList':
				return children.flatMap((resource) => this.resource(resource, ctx))
			case 'resource':
				return this.resource(node, ctx)
			case 'timeframeSnapshot':
				return this.snapshot(ctx)
			case 'pathwayMap':
				return this.pathwayMap(ctx)
			// A block shown by reference is written as its block (L-8); the draft's bodies are
			// resolved before they reach the file, so one still standing is a reference whose
			// block is gone (the publish gate lists it), and writes nothing.
			case 'blockRef': {
				const ref = str(node.attrs?.ref)
				const target = ref ? this.input.derived.blocks?.[ref] : undefined
				return target ? this.block(target.node, ctx) : []
			}
			// blockquote, variant, column, doc: their content in place.
			default:
				return this.blocks(children, ctx)
		}
	}

	/** One list item (a flat list node): its first paragraph numbered as the template numbers
	 *  that kind, the rest of its content under it, a nested list a level down. */
	private listItem(node: JsonNode, ctx: Ctx): Unit[] {
		const [first, ...rest] = node.content ?? []
		const lead = first && (first.type === 'paragraph' || first.type === 'heading') ? first : null
		const kind: MarkerKind =
			str(node.attrs?.kind) === 'ordered'
				? 'number'
				: str(node.attrs?.kind) === 'check' || str(node.attrs?.kind) === 'task'
					? node.attrs?.negated === true
						? 'cross'
						: 'check'
					: 'bullet'
		const inner: Ctx = { ...ctx, listLevel: ctx.listLevel + 1 }
		const own = (lead ?? node).attrs?.source
		// An icon row (decision 59) is not numbered: its icon is its marker, drawn in the
		// icon's cell of the row it was read from.
		const icon = str(node.attrs?.icon)
		// An item Word numbered as a picture: the mapper opens it with an empty paragraph of no
		// Word paragraph of its own (the schema's item opens with one), and the picture is the
		// numbered paragraph, as Word had it.
		const [next] = rest
		if (
			lead &&
			!lead.attrs?.source &&
			(lead.content ?? []).length === 0 &&
			next?.type === 'image' &&
			!icon
		)
			return [
				this.para(
					next,
					ctx,
					this.roleStyle(ctx),
					this.figure(next),
					this.listNumbering(next.attrs?.source, kind, ctx),
				),
				...this.blocks(rest.slice(1), inner),
			]
		const head = this.para(
			lead ?? { type: 'paragraph' },
			ctx,
			this.roleStyle(ctx),
			(style) => this.runs(lead?.content ?? [], style),
			icon ? null : this.listNumbering(own, kind, ctx),
		)
		if (icon && head.at) this.rowIcon.set(head.at.row, { src: icon })
		return [head, ...this.blocks(lead ? rest : (node.content ?? []), inner)]
	}

	/** The numbering a list item takes: null to keep its paragraph's own, when that numbers
	 *  the CMS's kind of item; else the style and numbering of the template's first
	 *  paragraph numbered that kind at that level (in a cell or not, as the item is). */
	private listNumbering(
		source: unknown,
		kind: MarkerKind,
		ctx: Ctx,
	): { style: string | null; numPr: string | null } | null {
		const fits = (k: MarkerKind | null) =>
			k !== null &&
			(kind === 'bullet' ? k === 'bullet' || k === 'dash' || k === 'other' : k === kind)
		const tp = this.templateParagraph(source)
		if (tp) {
			const n = tp.numPr ?? this.t.styles.numbering(tp.style)
			if (n && fits(this.t.numbering.kind(n.numId, n.ilvl))) return null
		}
		const level = Math.min(8, ctx.listLevel)
		const kinds: MarkerKind[] = kind === 'bullet' ? ['bullet', 'dash'] : [kind]
		for (const k of kinds)
			for (const inCell of [ctx.inCell, !ctx.inCell])
				for (const l of [level, 0]) {
					const proto = this.t.firstListed.get(listKey(inCell, k, l))
					const n = proto ? (proto.numPr ?? this.t.styles.numbering(proto.style)) : null
					if (!proto || !n) continue
					// Its style numbers it, unless the template numbered it directly or the item
					// sits at another level than the one the style gives.
					return {
						style: proto.style,
						numPr: proto.numPr || n.ilvl !== level ? numPrXml(n.numId, level) : null,
					}
				}
		// No paragraph of the template is numbered so: its numbering of that kind, if any; a
		// "Do not" row where the template has ticks only, its ticks' numbering with a cross.
		const numId = this.t.numbering.find(kind, level)
		if (numId) return { style: this.roleStyle(ctx), numPr: numPrXml(numId, level) }
		const cross = kind === 'cross' ? this.crossNumbering(ctx) : null
		if (cross) return { style: cross.style, numPr: numPrXml(cross.numId, 0) }
		throw new Error(`the template numbers no ${kind} list item, and the CMS has one`)
	}

	/** Numbering added to the template's own: what it has no numbering for. */
	readonly addedNumbering: { abstract: string; num: string }[] = []
	private cross: { numId: string; style: string | null } | null | undefined

	/** The template's tick rows' numbering, its tick (Wingdings' U+F0FC) made Wingdings'
	 *  cross (U+F0FB), for a "Do not" row (a negated check item) in a template that draws
	 *  none: the template's own indents and font, the CMS's marker. */
	private crossNumbering(ctx: Ctx): { numId: string; style: string | null } | null {
		if (this.cross !== undefined) return this.cross
		const proto =
			this.t.firstListed.get(listKey(ctx.inCell, 'check', 0)) ??
			this.t.firstListed.get(listKey(!ctx.inCell, 'check', 0))
		const n = proto ? (proto.numPr ?? this.t.styles.numbering(proto.style)) : null
		const abstractId = n ? this.t.numbering.abstractOf(n.numId) : null
		const xml = abstractId ? this.t.numbering.abstractXml.get(abstractId) : undefined
		if (!proto || !xml) {
			this.cross = null
			return null
		}
		const abstract = String(this.t.numbering.last.abstractId + this.addedNumbering.length + 1)
		const numId = String(this.t.numbering.last.numId + this.addedNumbering.length + 1)
		this.addedNumbering.push({
			abstract: xml
				.replace(/w:abstractNumId="\d+"/, `w:abstractNumId="${abstract}"`)
				// Its own: no other numbering's id, no style linked to it.
				.replace(/<w:nsid\b[^>]*\/>/, '')
				.replace(/<w:pStyle\b[^>]*\/>/g, '')
				.replace(/(<w:lvl w:ilvl="0"(?:(?!<\/w:lvl>).)*?<w:lvlText w:val=")[^"]*(")/, '$1$2'),
			num: `<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstract}"/></w:num>`,
		})
		this.cross = { numId, style: proto.style }
		return this.cross
	}

	// -- containers ------------------------------------------------------------

	/** The template rows a block's source names, in order. */
	private rowsOf(source: unknown): TemplateRow[] {
		return str(source)
			.split(' ')
			.map((id) => this.t.rows.get(id))
			.filter((r): r is TemplateRow => r !== undefined)
	}

	/** Units in a container's rows, with a row unit for each row it names that none of them
	 *  went into: an "Or" between two alternatives, else the row as the template has it. */
	private framed(frame: Frame, units: Unit[]): Unit[] {
		const used = new Set(units.map(rowOf).filter((r): r is TemplateRow => r !== null))
		const pending = frame.rows.filter((r) => !used.has(r))
		const index = (row: TemplateRow | null) => (row ? frame.rows.indexOf(row) : -1)
		const out: Unit[] = []
		for (const u of units) {
			const at = index(rowOf(u))
			while (at >= 0 && pending.length > 0 && index(pending[0] ?? null) < at) {
				const row = pending.shift() as TemplateRow
				const before = [...out].reverse().find((x) => x.alt)?.alt
				const or =
					before !== undefined &&
					u.alt !== undefined &&
					before.group === u.alt.group &&
					before.index !== u.alt.index
				out.push({ kind: 'row', row, or, ...(u.alt ? { alt: u.alt } : {}) })
			}
			out.push(u)
		}
		for (const row of pending) out.push({ kind: 'row', row, or: false })
		return out
	}

	/** Whether a template drawing is an icon of the kind a row draws: a box icon, by its
	 *  Office name; a list item's or a section's, by its file. */
	private isIcon(drawing: TemplateDrawing, icon: { name?: string; src?: string }): boolean {
		if (icon.name) return Object.values(ICON_NAMES).includes(drawing.name)
		return drawing.media.some((m) => fileName(m) === fileName(icon.src ?? ''))
	}

	/** The box icon a template row draws, by its Office name, if it draws one. */
	private iconIn(row: TemplateRow): string | null {
		const known = new Set(Object.values(ICON_NAMES))
		for (const cell of row.cells)
			for (const p of cell.paragraphs)
				for (const d of p.drawings) if (known.has(d.name)) return d.name
		return null
	}

	/**
	 * The icon each row of a box draws where the template drew one: the box's own icon (the
	 * CMS's, whatever the row drew), or the pen where the row drew the pen, for the pen marks
	 * the instructions the box keeps as its notes (decision 177). A row the template drew no
	 * icon in draws none. Set once: an inner block (a timeframe) claims its rows first.
	 */
	private iconRows(rows: readonly TemplateRow[], own: string | undefined, claim = false) {
		for (const row of rows) {
			const drawn = this.iconIn(row)
			if (!drawn || (!claim && this.rowIcon.has(row))) continue
			const name = drawn === own || drawn === ICON_NAMES.pen ? drawn : own
			if (name) this.rowIcon.set(row, { name })
		}
	}

	private box(node: JsonNode, ctx: Ctx): Unit[] {
		const rows = this.rowsOf(node.attrs?.source)
		const children = node.content ?? []
		const attrs = boxAttrsOf(node.attrs ?? {})
		if (rows.length > 0) {
			this.iconRows(rows, ICON_NAMES[attrs.icon])
			const frame: Frame = { rows, cursor: null, strict: false }
			const units = this.blocks(children, {
				...ctx,
				frame,
				inCell: true,
				listLevel: 0,
				instruction: false,
			})
			return this.framed(frame, units)
		}
		// A box made from one cell (a tile, a diagram's shaded cell) is that cell's content.
		if (ctx.frame && !ctx.frame.strict) return this.blocks(children, ctx)
		return [{ kind: 'tbl', xml: this.ownBox(node, ctx), at: this.place(ctx, null) }]
	}

	private timeframe(node: JsonNode, ctx: Ctx): Unit[] {
		const rows = this.rowsOf(node.attrs?.source)
		const [carePoint, ...rest] = node.content ?? []
		if (rows.length === 0) {
			if (ctx.frame && !ctx.frame.strict) return this.blocks(node.content ?? [], ctx)
			return [{ kind: 'tbl', xml: this.ownBox(node, ctx), at: this.place(ctx, null) }]
		}
		this.iconRows(rows, ICON_NAMES.stopwatch, true)
		const first = rows[0] as TemplateRow
		// The care point is its first row's first paragraph (decision 176: set in Body).
		const frame: Frame = { rows, cursor: { row: first, cell: contentCell(first) }, strict: false }
		const inner: Ctx = { ...ctx, frame, inCell: true, listLevel: 0, instruction: false }
		const units = [...(carePoint ? this.block(carePoint, inner) : []), ...this.blocks(rest, inner)]
		return this.framed(frame, units)
	}

	private variants(node: JsonNode, ctx: Ctx): Unit[] {
		const group = this.nextGroup++
		for (const variant of node.content ?? [])
			for (const id of str(variant.attrs?.source).split(' ')) if (id) this.separators.add(id)
		const out: Unit[] = []
		;(node.content ?? []).forEach((variant, index) => {
			// Outside the rows of a box, the CMS's own alternatives are set apart by "Or".
			if (index > 0 && !ctx.frame)
				out.push({
					kind: 'p',
					id: null,
					pPr: pPrOf('', { style: this.roleStyle(ctx) }),
					body: textRun('Or', '<w:b/>'),
					at: null,
				})
			out.push(...this.blocks(variant.content ?? [], { ...ctx, alt: { group, index } }))
		})
		return out
	}

	private table(node: JsonNode, ctx: Ctx): Unit[] {
		const rows = this.rowsOf(node.attrs?.source)
		if (rows.length === 0)
			return [{ kind: 'tbl', xml: this.ownTable(node, ctx), at: this.place(ctx, null) }]
		const frame: Frame = { rows, cursor: null, strict: false }
		const units: Unit[] = []
		;(node.content ?? []).forEach((row, r) => {
			const cells = row.content ?? []
			// The row the CMS's row was read from: the one it names (its `source`), else the
			// one its paragraphs sat in, else the next the table names.
			const readFrom =
				this.t.rows.get(firstId(row.attrs?.source) ?? '') ??
				this.templateParagraph(this.firstSource(row))?.cell?.row
			const templateRow =
				readFrom && rows.includes(readFrom)
					? readFrom
					: (rows[Math.min(r, rows.length - 1)] as TemplateRow)
			// Each of the CMS's cells in the cell its paragraphs sat in; the others, in order, in
			// the cells left (an icon's cell only for a cell that holds a picture: a box's rows
			// leave their icons' cells out, a real table keeps them).
			const taken = new Set<number>()
			const own = cells.map((cell) => {
				const at = this.templateParagraph(this.firstSource(cell))?.cell
				if (!at || at.row !== templateRow || taken.has(at.index)) return -1
				taken.add(at.index)
				return at.index
			})
			const before = units.length
			cells.forEach((cell, k) => {
				let index = own[k] ?? -1
				if (index < 0) {
					const pictured = (cell.content ?? []).some(
						(n) => n.type === 'image' || n.type === 'figureRow',
					)
					index = templateRow.cells.findIndex(
						(c, i) => !taken.has(i) && !c.continues && (pictured || !c.iconOnly),
					)
					if (index < 0) index = templateRow.cells.length - 1
					taken.add(index)
				}
				frame.cursor = { row: templateRow, cell: index }
				units.push(
					...this.blocks(cell.content ?? [], {
						...ctx,
						frame: { rows: [templateRow], cursor: frame.cursor, strict: false },
						inCell: true,
						header: cell.type === 'tableHeaderCell',
						listLevel: 0,
						instruction: false,
					}),
				)
			})
			if (units.length === before) units.push({ kind: 'row', row: templateRow, or: false })
		})
		return this.framed(frame, units)
	}

	private firstSource(node: JsonNode): string | null {
		let found: string | null = null
		walkNodes(node, (n) => {
			if (found === null && n !== node && typeof n.attrs?.source === 'string')
				found = firstId(n.attrs.source)
		})
		return found
	}

	private columns(node: JsonNode, ctx: Ctx): Unit[] {
		const rows = this.rowsOf(node.attrs?.source)
		const row = rows[0]
		if (!row) return [{ kind: 'tbl', xml: this.ownColumns(node, ctx), at: this.place(ctx, null) }]
		const units: Unit[] = []
		;(node.content ?? []).forEach((column, i) => {
			const index = Math.min(i, row.cells.length - 1)
			const frame: Frame = { rows: [row], cursor: { row, cell: index }, strict: false }
			units.push(
				...this.blocks(column.content ?? [], { ...ctx, frame, inCell: true, listLevel: 0 }),
			)
		})
		return this.framed({ rows: [row], cursor: null, strict: false }, units)
	}

	/** A Find out more / See also entry. Its first description paragraph, when it has no
	 *  source of its own, was read from the title's own paragraph (the words after the
	 *  title) and is written back into it. */
	private resource(node: JsonNode, ctx: Ctx): Unit[] {
		const title = str(node.attrs?.title)
		// A typed entry (P-5) goes to its section by key as it stands: in Word, a section of
		// this document at its heading's bookmark (Word marks no block).
		const ownKey = str(node.attrs?.url).startsWith('#') ? str(node.attrs?.key) : ''
		const url =
			node.attrs?.urlSlot === true
				? ''
				: ownKey
					? `#${this.input.derived.sections.byKey[ownKey] ?? str(node.attrs?.url).slice(1)}`
					: resourceHref(node.attrs, this.input.derived)
		// What Word set after the title, as written (decision 187); an entry read before it was
		// kept, a space before its words.
		const [first, ...rest] = node.content ?? []
		const joined = first?.type === 'paragraph' && !first.attrs?.source ? first : null
		const after =
			typeof node.attrs?.afterTitle === 'string' && node.attrs.afterTitle !== ''
				? node.attrs.afterTitle
				: joined
					? ' '
					: ''
		const lead = this.para(
			{ type: 'paragraph', attrs: { source: firstId(node.attrs?.source) } },
			ctx,
			this.roleStyle(ctx),
			// The title holds no marks of its own: its weight is its source run's (decision 181).
			(style) =>
				this.runs(
					[
						url
							? { type: 'text', text: title, marks: [{ type: 'link', attrs: { href: url } }] }
							: { type: 'text', text: title },
						...(after ? [{ type: 'text', text: after } as JsonNode] : []),
						...(joined ? (joined.content ?? []) : []),
					],
					style,
					// Nor do the words Word set after the title.
					new Set([0, 1]),
				),
		)
		return [lead, ...this.blocks(joined ? rest : (node.content ?? []), ctx)]
	}

	// -- what the CMS draws itself ---------------------------------------------

	private tableHead(widths: number[], borders: boolean): string {
		const grid = this.styleId(ROLE.tableGrid, 'table')
		const tblPr = [
			grid ? tag('w:tblStyle', { 'w:val': grid }) : '',
			tag('w:tblW', { 'w:w': 5000, 'w:type': 'pct' }),
			borders
				? ''
				: '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>',
			tag('w:tblLook', {
				'w:val': '0000',
				'w:firstRow': 0,
				'w:lastRow': 0,
				'w:firstColumn': 0,
				'w:lastColumn': 0,
				'w:noHBand': 1,
				'w:noVBand': 1,
			}),
		].join('')
		return `<w:tblPr>${tblPr}</w:tblPr><w:tblGrid>${widths.map((w) => tag('w:gridCol', { 'w:w': w })).join('')}</w:tblGrid>`
	}

	/** Units written as a cell's content, a paragraph last as Word requires. */
	private cellContent(units: Unit[]): string {
		const xml = this.serialize(units)
		return xml.endsWith('</w:p>') || xml.endsWith('<w:p/>') ? xml : `${xml}${EMPTY_PARAGRAPH}`
	}

	private cell(content: string, width: number, extra = ''): string {
		return `<w:tc><w:tcPr>${tag('w:tcW', { 'w:w': width, 'w:type': 'dxa' })}${extra}</w:tcPr>${content}</w:tc>`
	}

	/** A box the CMS made: one cell, in the template's grid style, its icon heading it. */
	/** A box the CMS made, as the template draws one: rows of one cell in its grid style, a
	 *  band its own row filled as the template fills its first band's cell, its icon
	 *  heading it; a callout in its family's paint (`OWN_PAINT`). */
	private ownBox(node: JsonNode, ctx: Ctx): string {
		const width = 9638
		const attrs = boxAttrsOf(node.attrs ?? {})
		const solid = node.type === 'box' && attrs.kind === 'callout' && attrs.variant === 'solid'
		const inner: Ctx = { ...ctx, frame: null, inCell: true, listLevel: 0, instruction: false }
		const bandStyle = this.styleId(ROLE.band)
		const bandCell = bandStyle ? this.t.firstCellInStyle.get(bandStyle) : undefined
		const bandShading = bandCell?.tcPr
			? sliceOf(bandCell.tcPr, childOf(parseXml(bandCell.tcPr), 'w:shd'))
			: ''
		const paint =
			node.type === 'box' && attrs.kind === 'callout' ? OWN_PAINT[boxFamily(attrs)] : undefined
		const shading = paint ? shd(solid ? paint.ink : paint.soft) : ''
		const rows: { units: Unit[]; band: boolean }[] = []
		for (const child of node.content ?? []) {
			const units = this.blocks([child], inner)
			const band = child.type === 'banner' && child.attrs?.tone !== 'sub'
			const last = rows.at(-1)
			if (band || !last || last.band) rows.push({ units, band })
			else last.units.push(...units)
		}
		const name = node.type === 'timeframe' ? ICON_NAMES.stopwatch : ICON_NAMES[attrs.icon]
		const first = rows[0]?.units.find((u): u is ParaUnit => u.kind === 'p')
		if (name && first) first.body = `${this.icon({ name }, null)}${first.body}`
		const body = rows
			.map(
				(row) =>
					`<w:tr>${this.cell(this.cellContent(row.units), width, row.band ? bandShading : shading)}</w:tr>`,
			)
			.join('')
		return `<w:tbl>${this.tableHead([width], true)}${body}</w:tbl>`
	}

	/** A table the CMS made: header cells in Table col head, set as the template sets its
	 *  first such cell; a shaded cell in its family's paint (`OWN_PAINT`). */
	private ownTable(node: JsonNode, ctx: Ctx): string {
		const rows = node.content ?? []
		const columns = Math.max(
			1,
			...rows.map((row) =>
				(row.content ?? []).reduce((n, cell) => n + (num(cell.attrs?.colspan) ?? 1), 0),
			),
		)
		const each = Math.floor(9638 / columns)
		const headerStyle = this.styleId(ROLE.header)
		const headerCell = headerStyle ? this.t.firstCellInStyle.get(headerStyle) : undefined
		const headerShading = headerCell?.tcPr
			? sliceOf(headerCell.tcPr, childOf(parseXml(headerCell.tcPr), 'w:shd'))
			: ''
		const body = rows
			.map((row) => {
				const cells = (row.content ?? []).map((cell) => {
					const header = cell.type === 'tableHeaderCell'
					const span = num(cell.attrs?.colspan) ?? 1
					const units = this.blocks(cell.content ?? [], {
						...ctx,
						frame: null,
						inCell: true,
						header,
						listLevel: 0,
						instruction: false,
					})
					const family = str(cell.attrs?.background)
					const shading = isColorFamily(family)
						? shd(OWN_PAINT[family].soft)
						: header
							? headerShading
							: ''
					return this.cell(
						this.cellContent(units),
						each * span,
						`${span > 1 ? tag('w:gridSpan', { 'w:val': span }) : ''}${shading}`,
					)
				})
				return `<w:tr>${cells.join('')}</w:tr>`
			})
			.join('')
		return `<w:tbl>${this.tableHead(
			Array.from({ length: columns }, () => each),
			true,
		)}${body}</w:tbl>`
	}

	private ownColumns(node: JsonNode, ctx: Ctx): string {
		const columns = node.content ?? []
		const each = Math.floor(9638 / Math.max(1, columns.length))
		const cells = columns.map((column) =>
			this.cell(
				this.cellContent(
					this.blocks(column.content ?? [], { ...ctx, frame: null, inCell: true, listLevel: 0 }),
				),
				each,
			),
		)
		return `<w:tbl>${this.tableHead(
			columns.map(() => each),
			false,
		)}<w:tr>${cells.join('')}</w:tr></w:tbl>`
	}

	/**
	 * Icon rows (decision 59) as Cancer Australia draws them: rows of [icon | text]. Each of
	 * an item's paragraphs goes in the cell of the row it was read from (an item may run over
	 * rows its icon's cell spans), each row and cell set as the template sets it, the item's
	 * icon drawn where the row drew its own. The rows an item names (its `source`, with the
	 * empty rows after it) keep their ids; rows found only from the paragraphs carry none.
	 * Icon rows the CMS made itself are a table of two columns.
	 */
	private iconList(items: JsonNode[], ctx: Ctx): Unit[] {
		const rowsOf = (item: JsonNode) => {
			const named = this.rowsOf(item.attrs?.source)
			if (named.length > 0) return named
			const rows: TemplateRow[] = []
			walkNodes(item, (n) => {
				const row =
					typeof n.attrs?.source === 'string'
						? this.templateParagraph(n.attrs.source)?.cell?.row
						: null
				if (row && !rows.includes(row)) rows.push(row)
			})
			return rows
		}
		const read = items.map(rowsOf)
		if (read.every((rows) => rows.length === 0)) {
			const body = items
				.map((item) => {
					const units = this.blocks(item.content ?? [], {
						...ctx,
						frame: null,
						inCell: true,
						listLevel: 0,
					})
					const icon = `<w:p>${this.icon({ src: str(item.attrs?.icon) }, null)}</w:p>`
					return `<w:tr>${this.cell(icon, 900)}${this.cell(this.cellContent(units), 8738)}</w:tr>`
				})
				.join('')
			const xml = `<w:tbl>${this.tableHead([900, 8738], false)}${body}</w:tbl>`
			return [{ kind: 'tbl', xml, at: this.place(ctx, null) }]
		}
		const units: Unit[] = []
		items.forEach((item, i) => {
			const rows = read[i] ?? []
			const named = this.rowsOf(item.attrs?.source).length > 0
			for (const row of rows) {
				if (!named) this.anonymous.add(row)
				this.rowIcon.set(row, { src: str(item.attrs?.icon) })
			}
			const first = rows[0]
			const frame: Frame = {
				rows,
				cursor: first ? { row: first, cell: contentCell(first) } : null,
				strict: false,
			}
			units.push(
				...this.framed(
					frame,
					this.blocks(item.content ?? [], {
						...ctx,
						frame: rows.length > 0 ? frame : null,
						inCell: true,
						listLevel: 0,
					}),
				),
			)
		})
		return units
	}

	/** The snapshot of optimal timeframes, off the derived view (as the page draws it). */
	private snapshot(ctx: Ctx): Unit[] {
		const rows = this.input.derived.timeframes
		const style = this.roleStyle(ctx)
		const caption: Unit = {
			kind: 'p',
			id: null,
			pPr: pPrOf('', { style }),
			body: textRun(
				rows.length > 0
					? 'Snapshot of optimal timeframes — generated from the timeframe boxes of this document.'
					: 'Snapshot of optimal timeframes — no timeframe boxes yet.',
				'<w:i/>',
			),
			at: null,
		}
		if (rows.length === 0) return [caption]
		const stepLabel = (row: (typeof rows)[number]) =>
			row.stepNumber !== null ? `Step ${row.stepNumber}` : row.section
		const cellOf = (paragraphs: JsonNode[][], header = false): JsonNode => ({
			type: header ? 'tableHeaderCell' : 'tableCell',
			content: paragraphs.map((content) => ({ type: 'paragraph', content })),
		})
		const words = (text: string): JsonNode[] => (text ? [{ type: 'text', text }] : [])
		const or: JsonNode = {
			type: 'text',
			text: ' or ',
			marks: [{ type: 'bold' }, { type: 'italic' }],
		}
		const table: JsonNode = {
			type: 'table',
			content: [
				{
					type: 'tableRow',
					content: ['Pathway step', 'Care point', 'Timeframe'].map((t) => cellOf([words(t)], true)),
				},
				...rows.map(
					(row, i): JsonNode => ({
						type: 'tableRow',
						content: [
							cellOf([
								words(
									i > 0 && stepLabel(rows[i - 1] ?? row) === stepLabel(row) ? '' : stepLabel(row),
								),
							]),
							cellOf([words(row.carePoint)]),
							cellOf(
								row.statements.map((alternatives) =>
									alternatives.flatMap((alternative, j) => [
										...(j > 0 ? [or] : []),
										...words(alternative),
									]),
								),
							),
						],
					}),
				),
			],
		}
		return [caption, { kind: 'tbl', xml: this.ownTable(table, ctx), at: null }]
	}

	/** The steps map, where the view carries one: its steps as a list. */
	private pathwayMap(ctx: Ctx): Unit[] {
		const steps = this.input.derived.map?.nodes.filter((n) => n.kind === 'step') ?? []
		if (steps.length === 0)
			return [
				{
					kind: 'p',
					id: null,
					pPr: pPrOf('', { style: this.roleStyle(ctx) }),
					body: textRun('The steps map is shown on the online page.', '<w:i/>'),
					at: null,
				},
			]
		return steps.flatMap((step) =>
			this.listItem(
				{
					type: 'list',
					attrs: { kind: 'bullet' },
					content: [
						{
							type: 'paragraph',
							content: [
								{
									type: 'text',
									text: step.badge ? `Step ${step.badge}: ${step.label}` : step.label,
								},
							],
						},
					],
				},
				ctx,
			),
		)
	}

	// -- sections --------------------------------------------------------------

	section(section: DocxSection): Unit[] {
		this.written = section.written ?? null
		const level = Math.min(9, section.level ?? section.depth + 1)
		const tp = this.templateParagraph(section.source)
		// A heading Word set in a table's row (a principle's, beside its icon) is written in
		// that row, its icon drawn in the row's icon cell; what else the row held follows.
		const row = tp?.cell?.row ?? null
		const frame: Frame | null = row ? { rows: [row], cursor: null, strict: true } : null
		if (row && section.icon) this.rowIcon.set(row, { src: section.icon })
		const style = tp ? tp.style : this.styleId(`heading ${level}`)
		const cites = section.titleCitations.map(
			(id) => ({ type: 'citation', attrs: { referenceId: id } }) as JsonNode,
		)
		const bookmark = section.address ? this.bookmarks.get(section.address) : undefined
		const n = this.nextBookmark++
		const number = section.printedNumber ? `${numberLabel(section.printedNumber)} ` : ''
		// A title holds no marks of its own: its formatting is its source run's (decision 181):
		// its heading in the pathway's own Word file, the words it was read from; else, where
		// its words are the template heading's, that heading's. A pathway's own words set in no
		// heading of its own file take the style's.
		const title = `${number}${section.title}`
		const ownTitle =
			section.written !== undefined &&
			tp !== null &&
			!this.t.own?.has(tp.id) &&
			title.trim() !==
				tp.runs
					.map((r) => r.text)
					.join('')
					.trim()
		const words = this.within(ownTitle ? null : tp, () =>
			this.runs([{ type: 'text', text: title }, ...cites], style, new Set([0])),
		)
		const heading: ParaUnit = {
			kind: 'p',
			id: this.keepId(section.source),
			pPr: tp ? pPrOf(tp.pPr) : pPrOf('', { style }),
			body: `${bookmark ? `<w:bookmarkStart w:id="${n}" w:name="${escapeAttr(bookmark)}"/>` : ''}${words}${bookmark ? `<w:bookmarkEnd w:id="${n}"/>` : ''}`,
			at: frame ? { row: row as TemplateRow, cell: tp?.cell?.index ?? 0 } : null,
		}
		const ctx: Ctx = { frame, inCell: false, level, listLevel: 0, instruction: false }
		const body = section.body ? this.blocks(section.body.content ?? [], ctx) : []
		return frame ? this.framed(frame, [heading, ...body]) : [heading, ...body]
	}

	// -- assembly --------------------------------------------------------------

	private paragraphXml(u: ParaUnit): string {
		const id = u.id ? ` w14:paraId="${u.id}" w14:textId="77777777"` : ''
		return u.pPr || u.body || id ? `<w:p${id}>${u.pPr}${u.body}</w:p>` : EMPTY_PARAGRAPH
	}

	/** The units as Word's body: runs of units in one template table's rows as that table,
	 *  each row and cell as the template has them, filled with what the CMS put there. */
	serialize(units: readonly Unit[]): string {
		const out: string[] = []
		let previous: 'p' | TemplateTable | 'tbl' | null = null
		let i = 0
		while (i < units.length) {
			const u = units[i] as Unit
			const table = rowOf(u)?.table ?? null
			if (!table) {
				if (u.kind === 'tbl') {
					// Two tables side by side are one to Word: the CMS's are kept apart.
					if (previous !== null && previous !== 'p') out.push(EMPTY_PARAGRAPH)
					out.push(u.xml)
					previous = 'tbl'
				} else if (u.kind === 'p') {
					out.push(this.paragraphXml(u))
					previous = 'p'
				}
				i++
				continue
			}
			let j = i
			while (j < units.length && rowOf(units[j] as Unit)?.table === table) j++
			if (previous === 'tbl') out.push(EMPTY_PARAGRAPH)
			out.push(this.templateTable(table, units.slice(i, j)))
			previous = table
			i = j
		}
		return out.join('')
	}

	private templateTable(table: TemplateTable, units: readonly Unit[]): string {
		const rows: { row: TemplateRow; cells: Unit[][]; or: boolean }[] = []
		for (const u of units) {
			const row = rowOf(u) as TemplateRow
			let last = rows.at(-1)
			if (!last || last.row !== row) {
				last = { row, cells: row.cells.map(() => []), or: false }
				rows.push(last)
			}
			if (u.kind === 'row') last.or = last.or || u.or
			else (last.cells[u.at?.cell ?? 0] ?? last.cells[0])?.push({ ...u, at: null })
		}
		return `<w:tbl>${table.head}${rows
			.map(({ row, cells, or }) => {
				// A row keeps its Word id once in the file, and only where the CMS keeps it (the
				// rows of an icon list are not kept).
				const id =
					row.id && !this.anonymous.has(row) && !this.writtenIds.has(`row:${row.id}`)
						? row.id
						: null
				if (id) this.writtenIds.add(`row:${id}`)
				const icon = this.rowIcon.get(row)
				const tcs = row.cells.map((cell, c) => {
					const mine = cells[c] ?? []
					if (mine.length === 0 && or && c === contentCell(row))
						return `<w:tc>${cell.tcPr}${this.orParagraph(cell)}</w:tc>`
					return this.templateCell(cell, mine, icon)
				})
				return `<w:tr${id ? ` w14:paraId="${id}" w14:textId="77777777"` : ''}>${row.head}${tcs.join('')}</w:tr>`
			})
			.join('')}</w:tbl>`
	}

	/** A template cell with the CMS's units in it, and the row's icon drawn where the cell
	 *  drew one: inside the words it led, or in a paragraph of its own before or after them. */
	private templateCell(
		cell: TemplateCell,
		units: Unit[],
		icon: { name?: string; src?: string } | undefined,
	): string {
		const content = [...units]
		const drawnIn = icon
			? cell.paragraphs.find((p) => p.drawings.some((d) => this.isIcon(d, icon)))
			: undefined
		const first = content.find((x): x is ParaUnit => x.kind === 'p')
		if (icon && drawnIn) {
			const drawing = this.icon(icon, cell)
			if (drawnIn.worded && first) first.body = `${drawing}${first.body}`
			else {
				const own: ParaUnit = {
					kind: 'p',
					id: null,
					pPr: pPrOf(drawnIn.pPr),
					body: drawing,
					at: null,
				}
				const firstWorded = cell.paragraphs.findIndex((p) => p.worded)
				const before = firstWorded < 0 || cell.paragraphs.indexOf(drawnIn) <= firstWorded
				if (before || content.length === 0) content.unshift(own)
				else content.push(own)
			}
		}
		if (content.length === 0)
			return `<w:tc>${cell.tcPr}<w:p>${pPrOf(cell.paragraphs[0]?.pPr ?? '')}</w:p></w:tc>`
		return `<w:tc>${cell.tcPr}${this.cellContent(content)}</w:tc>`
	}

	/** The "Or" between two alternatives, as the template writes it in that row; the CMS's
	 *  own "Or" in the cell's style where the row held other words. */
	private orParagraph(cell: TemplateCell): string {
		const own = cell.paragraphs.find((p) => p.worded)
		if (own && this.templateText(own) === 'or') {
			// The CMS keeps the "Or"'s Word id where the alternative after it names it.
			if (this.separators.has(own.id) && this.keepId(own.id))
				return own.xml.replace(/<w:bookmark(Start|End)\b[^>]*\/>/g, '')
			const xml = this.paragraphXmlOf(own)
			if (xml) return xml
		}
		return `<w:p>${pPrOf(own?.pPr ?? '')}${textRun('Or', '<w:b/>')}</w:p>`
	}

	private templateText(p: TemplateParagraph): string {
		return p.xml
			.replace(/<w:instrText\b[^>]*>[^<]*<\/w:instrText>/g, '')
			.replace(/<[^>]+>/g, '')
			.trim()
			.toLowerCase()
	}

	/** A template paragraph as Word wrote it, without its id (the CMS does not keep it) or
	 *  its bookmarks (which would collide with the file's own). */
	private paragraphXmlOf(p: TemplateParagraph): string | null {
		if (!p.xml) return null
		return p.xml
			.replace(/\s+w14:(paraId|textId)="[^"]*"/, '')
			.replace(/<w:bookmark(Start|End)\b[^>]*\/>/g, '')
	}
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/** Every image a body shows that the template does not draw itself. */
function imageSources(sections: DocxSection[], templateFigures: string): Set<string> {
	const sources = new Set<string>()
	const add = (src: string) => {
		if (src && !src.startsWith(templateFigures)) sources.add(src)
	}
	for (const section of sections) {
		if (section.icon) add(section.icon)
		if (!section.body) continue
		walkNodes(section.body, (n) => {
			if (n.type === 'image') add(str(n.attrs?.src))
			if (n.type === 'list') add(str(n.attrs?.icon))
		})
	}
	return sources
}

const NOTE_PARTS = {
	footnotes: { part: 'word/footnotes.xml', root: 'w:footnotes', note: 'w:footnote' },
	endnotes: { part: 'word/endnotes.xml', root: 'w:endnotes', note: 'w:endnote' },
} as const

/** The draft as a .docx file's bytes. */
export async function draftDocx(input: DraftDocxInput): Promise<Uint8Array<ArrayBuffer>> {
	const t = input.template
	const loaded = await Promise.all(
		[...imageSources(input.sections, input.templateFigures)].map(
			async (src): Promise<[string, Picture | null]> => {
				const bytes = await input.loadImage(src).catch(() => null)
				return [src, bytes ? pictureOf(bytes) : null]
			},
		),
	)
	const pictures = new Map<string, Picture>()
	for (const [src, picture] of loaded) if (picture) pictures.set(src, picture)

	const writer = new Writer(input, pictures)
	// An author–date list prints under the template's References part, where it has one.
	const part = input.sections.findIndex((s) => s.depth === 0 && holdsReferences(s.key))
	const upTo = part === -1 ? input.sections.length : part + 1
	const front = writer.front()
	const before = writer.serialize(input.sections.slice(0, upTo).flatMap((s) => writer.section(s)))
	const list = writer.referenceList(part !== -1)
	const after = writer.serialize(input.sections.slice(upTo).flatMap((s) => writer.section(s)))
	const body = front + before + list + after
	const date = imprintDate(input.exportedAt)
	const encoder = new TextEncoder()
	const decoder = new TextDecoder()
	const parts: [string, Uint8Array][] = []
	const xmlPart = (path: string, xml: string) => parts.push([path, encoder.encode(xml)])
	const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

	// The template's own parts, as they are (and anything they refer to).
	const OWN = [
		'word/styles.xml',
		'word/numbering.xml',
		'word/settings.xml',
		'word/webSettings.xml',
		'word/fontTable.xml',
		'word/theme/theme1.xml',
	]
	const own = OWN.filter((path) => t.files.has(path))
	for (const path of own) {
		if (path === 'word/numbering.xml' && writer.addedNumbering.length > 0) {
			// The numbering the export added, in its places: abstract numberings before the
			// instances, instances last.
			const xml = decoder.decode(t.files.get(path))
			const firstNum = xml.indexOf('<w:num ')
			const at = firstNum >= 0 ? firstNum : xml.lastIndexOf('</w:numbering>')
			const end = xml.lastIndexOf('</w:numbering>')
			xmlPart(
				path,
				`${xml.slice(0, at)}${writer.addedNumbering.map((n) => n.abstract).join('')}${xml.slice(at, end)}${writer.addedNumbering.map((n) => n.num).join('')}${xml.slice(end)}`,
			)
		} else parts.push([path, t.files.get(path) as Uint8Array])
		const slash = path.lastIndexOf('/')
		const rels = `${path.slice(0, slash)}/_rels/${path.slice(slash + 1)}.rels`
		const relsBytes = t.files.get(rels)
		if (!relsBytes) continue
		parts.push([rels, relsBytes])
		for (const m of decoder
			.decode(relsBytes)
			.matchAll(/Target="([^"]+)"(?![^>]*TargetMode="External")/g)) {
			const target = `${path.slice(0, slash)}/${m[1]}`.replace(/[^/]+\/\.\.\//g, '')
			const bytes = t.files.get(target)
			if (bytes && !parts.some(([p]) => p === target)) parts.push([target, bytes])
		}
	}

	// The notes: the template's separators, then the draft's own.
	const rootOf = (xml: string | null, fallback: string) => {
		if (!xml) return fallback
		const start = xml.indexOf('<w:', xml.indexOf('?>') + 2)
		return xml.slice(start, xml.indexOf('>', start) + 1)
	}
	for (const [key, notes] of [
		['footnotes', writer.footnotes],
		['endnotes', writer.endnotes],
	] as const) {
		const { part, root, note } = NOTE_PARTS[key]
		const templateXml = t.files.get(part) ? decoder.decode(t.files.get(part)) : null
		const separators = templateXml
			? childrenOf(parseXml(templateXml), note)
					.filter((n) => n.attrs['w:type'] && n.attrs['w:type'] !== 'normal')
					.map((n) => sliceOf(templateXml, n))
					.join('')
			: ''
		xmlPart(
			part,
			`${declaration}${rootOf(templateXml, `<${root} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">`)}${separators}${notes.join('')}</${root}>`,
		)
	}
	xmlPart('word/_rels/footnotes.xml.rels', writer.footnoteRels.xml())
	xmlPart('word/_rels/endnotes.xml.rels', writer.endnoteRels.xml())

	// Every page headed as a draft.
	const headerStyle = t.styles.id('paragraph', ROLE.pageHeader)
	xmlPart(
		'word/header1.xml',
		`${declaration}<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p>${pPrOf('', { style: headerStyle, jc: 'right' })}${textRun(`DRAFT — edition ${input.editionNo}, not published · exported ${date} by ${input.exportedBy}`, '<w:b/><w:color w:val="B8323C"/>')}</w:p></w:hdr>`,
	)

	const rels = writer.docRels
	for (const [path, type] of [
		['styles.xml', 'styles'],
		['numbering.xml', 'numbering'],
		['settings.xml', 'settings'],
		['webSettings.xml', 'webSettings'],
		['fontTable.xml', 'fontTable'],
		['theme/theme1.xml', 'theme'],
	] as const)
		if (own.includes(`word/${path}`)) rels.add(type, path)
	rels.add('footnotes', 'footnotes.xml')
	rels.add('endnotes', 'endnotes.xml')
	const headerId = rels.add('header', 'header1.xml')

	// The template's page and its notes' numbering; the draft's header in place of its own.
	const sectPr = (t.sectPr || '<w:sectPr></w:sectPr>')
		.replace(/^<w:sectPr\b([^>]*?)\/>$/, '<w:sectPr$1></w:sectPr>')
		.replace(/<w:(headerReference|footerReference|printerSettings)\b[^>]*\/>/g, '')
		.replace(/<w:(footnotePr|endnotePr)\b[^>]*(?:\/>|>.*?<\/w:\1>)/g, '')
		.replace(/<w:titlePg(?:\s[^>]*)?\/>/g, '')
		.replace(
			/^<w:sectPr\b[^>]*>/,
			(open) => `${open}<w:headerReference w:type="default" r:id="${headerId}"/>${t.notesPr}`,
		)
	xmlPart(
		'word/document.xml',
		`${declaration}${t.rootTag}<w:body>${body}${sectPr}</w:body></w:document>`,
	)
	for (const [path, bytes] of writer.media) parts.push([path, bytes])
	xmlPart('word/_rels/document.xml.rels', rels.xml())

	const now = new Date(input.exportedAt).toISOString().replace(/\.\d+Z$/, 'Z')
	xmlPart(
		'docProps/core.xml',
		`${declaration}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeText(input.title)}</dc:title><dc:creator>${escapeText(input.exportedBy)}</dc:creator><dc:description>${escapeText(`Draft edition ${input.editionNo}, not published. Exported ${date}.`)}</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
	)
	xmlPart(
		'docProps/app.xml',
		`${declaration}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Optimal Care Pathways CMS</Application></Properties>`,
	)
	xmlPart(
		'_rels/.rels',
		`${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
	)

	const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
	const OVERRIDES: Record<string, string> = {
		'word/document.xml': `${WML}.document.main+xml`,
		'word/styles.xml': `${WML}.styles+xml`,
		'word/numbering.xml': `${WML}.numbering+xml`,
		'word/settings.xml': `${WML}.settings+xml`,
		'word/webSettings.xml': `${WML}.webSettings+xml`,
		'word/fontTable.xml': `${WML}.fontTable+xml`,
		'word/footnotes.xml': `${WML}.footnotes+xml`,
		'word/endnotes.xml': `${WML}.endnotes+xml`,
		'word/header1.xml': `${WML}.header+xml`,
		'word/theme/theme1.xml': 'application/vnd.openxmlformats-officedocument.theme+xml',
		'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml',
		'docProps/app.xml': 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
	}
	const extensions = new Set(parts.map(([p]) => extensionOf(p)).filter((e) => e in CONTENT_TYPES))
	const types = [
		tag('Default', {
			Extension: 'rels',
			ContentType: 'application/vnd.openxmlformats-package.relationships+xml',
		}),
		tag('Default', { Extension: 'xml', ContentType: 'application/xml' }),
		...[...extensions].map((e) => tag('Default', { Extension: e, ContentType: CONTENT_TYPES[e] })),
		...parts
			.map(([p]) => p)
			.filter((p) => p in OVERRIDES)
			.map((p) => tag('Override', { PartName: `/${p}`, ContentType: OVERRIDES[p] })),
	].join('')
	const contentTypes = `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types}</Types>`
	return zip([['[Content_Types].xml', encoder.encode(contentTypes)], ...parts])
}
