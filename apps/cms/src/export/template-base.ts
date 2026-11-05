/**
 * A template's Word file opened as the base an export is written onto (decision 173): its
 * style sheet, numbering, theme, settings and fonts are the export's own, and what the
 * export writes for a block is read back from the metadata of the Word paragraph or table
 * row the block was read from (its `source`, decision 175).
 *
 * The export never takes content or identity from here, only the way Cancer Australia
 * set what the CMS holds: a paragraph's properties (its style, numbering, alignment,
 * spacing), a table's properties and grid, a row's and a cell's (widths, merges, borders,
 * fills), and the drawing of an icon or a figure the template embeds. What the CMS holds
 * (the words, the marks, which block is where, the slots) comes from the CMS.
 *
 * Worker-safe: the package is opened with export/zip.ts and parsed with export/xml.ts.
 */

import {
	childOf,
	childrenOf,
	descendantsOf,
	parseXml,
	sliceOf,
	textOf,
	type XmlElement,
} from './xml.ts'
import { unzip } from './zip.ts'

/** The namespaces the export writes under, by the prefixes it writes them with. A
 *  template that binds these prefixes otherwise is refused rather than misread. */
export const NAMESPACES = {
	w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
	w14: 'http://schemas.microsoft.com/office/word/2010/wordml',
	r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
	wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
} as const

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** The run properties that are on or off, which a run states against its styles. */
export interface Toggles {
	bold: boolean
	italic: boolean
	underline: boolean
	strike: boolean
	vertAlign: 'superscript' | 'subscript' | 'baseline'
	highlight: string | null
}

const NO_TOGGLES: Toggles = {
	bold: false,
	italic: false,
	underline: false,
	strike: false,
	vertAlign: 'baseline',
	highlight: null,
}

interface StyleDef {
	id: string
	type: string
	name: string
	basedOn: string | null
	/** The style's own numbering, when it numbers its paragraphs. */
	numId: string | null
	ilvl: number | null
	/** The alignment the style sets (`w:jc`), when it sets one. */
	jc: string | null
	/** The outline level the style sets (`w:outlineLvl`), when it sets one. */
	outline: number | null
	toggles: Partial<Toggles>
}

const onOff = (el: XmlElement | null): boolean | undefined => {
	if (!el) return undefined
	const v = el.attrs['w:val']
	return v === undefined ? true : !['0', 'false', 'off', 'none'].includes(v.toLowerCase())
}

function togglesOf(rPr: XmlElement | null): Partial<Toggles> {
	const out: Partial<Toggles> = {}
	if (!rPr) return out
	const set = <K extends keyof Toggles>(key: K, value: Toggles[K] | undefined) => {
		if (value !== undefined) out[key] = value
	}
	set('bold', onOff(childOf(rPr, 'w:b')))
	set('italic', onOff(childOf(rPr, 'w:i')))
	set('strike', onOff(childOf(rPr, 'w:strike')))
	const u = childOf(rPr, 'w:u')
	if (u) out.underline = (u.attrs['w:val'] ?? 'single') !== 'none'
	const va = childOf(rPr, 'w:vertAlign')?.attrs['w:val']
	if (va === 'superscript' || va === 'subscript' || va === 'baseline') out.vertAlign = va
	const hl = childOf(rPr, 'w:highlight')?.attrs['w:val']
	if (hl !== undefined) out.highlight = hl === 'none' ? null : hl
	return out
}

export class StyleSheet {
	private readonly defs = new Map<string, StyleDef>()
	private readonly byName = new Map<string, StyleDef>()
	private readonly defaults: Partial<Toggles>
	readonly defaultParagraph: string | null

	constructor(xml: string) {
		const root = parseXml(xml)
		this.defaults = togglesOf(
			childOf(childOf(childOf(root, 'w:docDefaults'), 'w:rPrDefault'), 'w:rPr'),
		)
		let defaultParagraph: string | null = null
		for (const st of childrenOf(root, 'w:style')) {
			const id = st.attrs['w:styleId']
			if (!id) continue
			const pPr = childOf(st, 'w:pPr')
			const numPr = childOf(pPr, 'w:numPr')
			const ilvl = childOf(numPr, 'w:ilvl')?.attrs['w:val']
			const def: StyleDef = {
				id,
				type: st.attrs['w:type'] ?? 'paragraph',
				name: childOf(st, 'w:name')?.attrs['w:val'] ?? id,
				basedOn: childOf(st, 'w:basedOn')?.attrs['w:val'] ?? null,
				numId: childOf(numPr, 'w:numId')?.attrs['w:val'] ?? null,
				ilvl: ilvl !== undefined ? Number(ilvl) : null,
				jc: childOf(pPr, 'w:jc')?.attrs['w:val'] ?? null,
				outline: outlineOf(pPr),
				toggles: togglesOf(childOf(st, 'w:rPr')),
			}
			this.defs.set(id, def)
			// Word matches style names without regard to case ("heading 1", "Heading 1").
			const key = `${def.type}:${def.name.toLowerCase()}`
			if (!this.byName.has(key)) this.byName.set(key, def)
			if (def.type === 'paragraph' && ['1', 'true', 'on'].includes(st.attrs['w:default'] ?? ''))
				defaultParagraph = id
		}
		this.defaultParagraph = defaultParagraph
	}

	/** A style's id by the name the template gives it, when the template has it. */
	id(type: 'paragraph' | 'character' | 'table', name: string): string | null {
		return this.byName.get(`${type}:${name.toLowerCase()}`)?.id ?? null
	}

	name(id: string | null | undefined): string | null {
		return (id && this.defs.get(id)?.name) || null
	}

	private chain(id: string | null | undefined): StyleDef[] {
		const out: StyleDef[] = []
		const seen = new Set<string>()
		let at = id ?? null
		while (at && !seen.has(at)) {
			seen.add(at)
			const def = this.defs.get(at)
			if (!def) break
			out.unshift(def)
			at = def.basedOn
		}
		return out
	}

	/** The on/off run properties a run in this paragraph style and character style has
	 *  before any of its own: defaults, the paragraph style's chain, the character style's
	 *  (the order Word, and the reader, resolve them in). */
	toggles(paragraphStyle: string | null, characterStyle: string | null = null): Toggles {
		const out: Toggles = { ...NO_TOGGLES, ...this.defaults }
		for (const def of this.chain(paragraphStyle ?? this.defaultParagraph))
			Object.assign(out, def.toggles)
		for (const def of this.chain(characterStyle)) Object.assign(out, def.toggles)
		return out
	}

	/** The numbering a paragraph style gives, down its chain. */
	numbering(paragraphStyle: string | null): { numId: string; ilvl: number } | null {
		let numId: string | null = null
		let ilvl: number | null = null
		for (const def of this.chain(paragraphStyle ?? this.defaultParagraph)) {
			if (def.numId !== null) numId = def.numId
			if (def.ilvl !== null) ilvl = def.ilvl
		}
		return numId === null ? null : { numId, ilvl: ilvl ?? 0 }
	}

	/** The alignment a paragraph style gives (`w:jc`), down its chain. */
	jc(paragraphStyle: string | null): string | null {
		let jc: string | null = null
		for (const def of this.chain(paragraphStyle ?? this.defaultParagraph))
			if (def.jc !== null) jc = def.jc
		return jc
	}

	/** The outline level a paragraph style gives, down its chain (body text has none). */
	outline(paragraphStyle: string | null): number | null {
		let outline: number | null = null
		for (const def of this.chain(paragraphStyle ?? this.defaultParagraph))
			if (def.outline !== null) outline = def.outline
		return outline
	}
}

/** A paragraph properties' outline level: 0–8 a heading's level, 9 body text. */
function outlineOf(pPr: XmlElement | null | undefined): number | null {
	const value = childOf(pPr, 'w:outlineLvl')?.attrs['w:val']
	return value === undefined ? null : Number(value)
}

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

export type MarkerKind = 'bullet' | 'dash' | 'check' | 'cross' | 'number' | 'other'

/** What the symbol fonts' code points draw (they reach the file in the U+F0xx block). */
const SYMBOL_GLYPHS = new Map<string, Map<number, string>>([
	[
		'symbol',
		new Map([
			[0xb7, '•'],
			[0x2d, '–'],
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
		]),
	],
])

/** The kind of marker a numbering level prints: a bullet's glyph read through its symbol
 *  font, as the reader reads it. */
export function markerKind(format: string, text: string, font: string | null): MarkerKind {
	if (format !== 'bullet') return 'number'
	const table = font ? SYMBOL_GLYPHS.get(font.toLowerCase()) : undefined
	const glyph = Array.from(text)
		.map((ch) => {
			const code = ch.codePointAt(0) ?? 0
			return table?.get(code >= 0xf000 ? code - 0xf000 : code) ?? ch
		})
		.join('')
		.trim()
	if (font?.toLowerCase() === 'courier new' && glyph === 'o') return 'bullet'
	if (/^[✓✔]$/.test(glyph)) return 'check'
	if (/^[✗✘]$/.test(glyph)) return 'cross'
	if (/^[–—-]$/.test(glyph)) return 'dash'
	if (/^[•▪●■◦◻❑❖⬥]$/.test(glyph)) return 'bullet'
	return 'other'
}

export class NumberingSheet {
	private readonly abstract = new Map<string, Map<number, MarkerKind>>()
	private readonly nums = new Map<
		string,
		{ abstractId: string; overrides: Map<number, MarkerKind> }
	>()
	/** Each abstract numbering as written, by its id. */
	readonly abstractXml = new Map<string, string>()
	/** The highest abstract numbering id and numbering instance id in use. */
	readonly last = { abstractId: 0, numId: 0 }

	constructor(xml: string | null) {
		if (!xml) return
		const root = parseXml(xml)
		for (const an of childrenOf(root, 'w:abstractNum')) {
			const id = an.attrs['w:abstractNumId'] ?? ''
			this.abstractXml.set(id, sliceOf(xml, an))
			this.last.abstractId = Math.max(this.last.abstractId, Number(id) || 0)
		}
		for (const num of childrenOf(root, 'w:num'))
			this.last.numId = Math.max(this.last.numId, Number(num.attrs['w:numId']) || 0)
		const kindOf = (lvl: XmlElement): MarkerKind => {
			const fonts = childOf(childOf(lvl, 'w:rPr'), 'w:rFonts')
			return markerKind(
				childOf(lvl, 'w:numFmt')?.attrs['w:val'] ?? 'decimal',
				childOf(lvl, 'w:lvlText')?.attrs['w:val'] ?? '',
				fonts?.attrs['w:ascii'] ?? fonts?.attrs['w:hAnsi'] ?? null,
			)
		}
		for (const an of childrenOf(root, 'w:abstractNum')) {
			const levels = new Map<number, MarkerKind>()
			for (const lvl of childrenOf(an, 'w:lvl'))
				levels.set(Number(lvl.attrs['w:ilvl'] ?? 0), kindOf(lvl))
			this.abstract.set(an.attrs['w:abstractNumId'] ?? '', levels)
		}
		for (const num of childrenOf(root, 'w:num')) {
			const overrides = new Map<number, MarkerKind>()
			for (const o of childrenOf(num, 'w:lvlOverride')) {
				const lvl = childOf(o, 'w:lvl')
				if (lvl) overrides.set(Number(o.attrs['w:ilvl'] ?? 0), kindOf(lvl))
			}
			this.nums.set(num.attrs['w:numId'] ?? '', {
				abstractId: childOf(num, 'w:abstractNumId')?.attrs['w:val'] ?? '',
				overrides,
			})
		}
	}

	/** The marker a numbering instance prints at a level; null when it prints none. */
	kind(numId: string, ilvl: number): MarkerKind | null {
		const num = this.nums.get(numId)
		if (!num || numId === '0') return null
		return num.overrides.get(ilvl) ?? this.abstract.get(num.abstractId)?.get(ilvl) ?? null
	}

	/** The first numbering instance that prints a marker of this kind at this level. */
	find(kind: MarkerKind, ilvl: number): string | null {
		for (const id of this.nums.keys()) if (this.kind(id, ilvl) === kind) return id
		return null
	}

	/** The abstract numbering a numbering instance uses. */
	abstractOf(numId: string): string | null {
		return this.nums.get(numId)?.abstractId ?? null
	}
}

// ---------------------------------------------------------------------------
// The body, indexed by Word's ids
// ---------------------------------------------------------------------------

/** A drawing the template embeds, as Word wrote it, with the relationships it uses. */
export interface TemplateDrawing {
	/** The `<w:drawing>` element as written. */
	xml: string
	/** Its name (the icon's Office name, a figure's description). */
	name: string
	/** The package parts it embeds (the picture and, for an SVG, its PNG fallback). */
	media: string[]
	/** Its relationship ids in document.xml, each to its part. */
	embeds: Map<string, string>
}

export interface TemplateParagraph {
	id: string
	/** The paragraph as written. */
	xml: string
	/** Its `<w:pPr>` as written, or '' when it has none. */
	pPr: string
	/** Its paragraph style's id (the style's, or the document's default). */
	style: string | null
	/** Its numbering as set on the paragraph itself, when it is. */
	numPr: { numId: string; ilvl: number } | null
	cell: TemplateCell | null
	drawings: TemplateDrawing[]
	/** Whether it holds words (not only a drawing, a bookmark or nothing). */
	worded: boolean
	/** Its words run by run, as the reader reads them (a tab a space, a soft return a line
	 *  break, a field's instruction left out), each with the run's own `<w:rPr>` as written:
	 *  the direct formatting decision 181 carries onto the CMS's words. */
	runs: { text: string; rPr: string }[]
	/** The `<w:rPr>` of each footnote and endnote reference in it, in order. */
	notes: string[]
}

/** The containers of runs in a paragraph that the reader reads through. */
const RUN_CONTAINERS = new Set([
	'w:hyperlink',
	'w:ins',
	'w:smartTag',
	'w:customXml',
	'w:dir',
	'w:bdo',
	'w:fldSimple',
])

export interface TemplateCell {
	row: TemplateRow
	index: number
	/** Its `<w:tcPr>` as written. */
	tcPr: string
	paragraphs: TemplateParagraph[]
	/** It holds a drawing and no words: an icon's cell. */
	iconOnly: boolean
	/** It holds nothing at all (the continuation of a merge, a spacer). */
	empty: boolean
	/** It continues a cell merged from the row above. */
	continues: boolean
}

export interface TemplateRow {
	id: string
	table: TemplateTable
	index: number
	/** Its `<w:tblPrEx>` and `<w:trPr>` as written. */
	head: string
	cells: TemplateCell[]
}

export interface TemplateTable {
	/** Its `<w:tblPr>` and `<w:tblGrid>` as written. */
	head: string
	rows: TemplateRow[]
}

export interface Relationship {
	type: string
	target: string
	external: boolean
}

export interface TemplateBase {
	/** The template's parts, by package path. */
	files: Map<string, Uint8Array>
	/** document.xml's root start tag: the namespace declarations a copied part needs. */
	rootTag: string
	styles: StyleSheet
	numbering: NumberingSheet
	paragraphs: Map<string, TemplateParagraph>
	/** The paragraphs before its first heading: its cover's front matter (the banner). */
	front: TemplateParagraph[]
	rows: Map<string, TemplateRow>
	/** Drawings by the package part they show (its file name), and by name. */
	drawingsByMedia: Map<string, TemplateDrawing>
	drawingsByName: Map<string, TemplateDrawing>
	/** The body's own section properties (page size, margins). */
	sectPr: string
	/** How the template numbers its notes: the first `w:footnotePr` and `w:endnotePr` its
	 *  sections set (the reader reads a document's note numbering from the first). */
	notesPr: string
	/** How the template sets a footnote's and an endnote's paragraph: its first note's. */
	notePPr: { footnote: string; endnote: string }
	/** The first paragraph of the template set in a style, by style id: how the template
	 *  sets a paragraph of that role, for a block that was not read from it. */
	firstInStyle: Map<string, TemplateParagraph>
	/** The first paragraph whose list marker is of each kind, by kind and level. */
	firstListed: Map<string, TemplateParagraph>
	/** The first cell whose paragraphs are all in a style, by style id. */
	firstCellInStyle: Map<string, TemplateCell>
	/** With a template behind it (`withFallback`): the ids of the paragraphs that are the
	 *  document's own file's, the source of the words a pathway wrote there. */
	own?: ReadonlySet<string>
}

/** The key `firstListed` files a listed paragraph under: in a table cell or not, its
 *  marker's kind, its level. */
export const listKey = (inCell: boolean, kind: MarkerKind, level: number): string =>
	`${inCell ? 'cell' : 'body'}:${kind}:${level}`

const fileName = (path: string) => path.split('/').pop() ?? path

/** A relationship part's targets resolved to package paths. */
function relationshipsOf(files: Map<string, Uint8Array>, part: string): Map<string, Relationship> {
	const slash = part.lastIndexOf('/')
	const dir = part.slice(0, slash)
	const bytes = files.get(`${dir}/_rels/${part.slice(slash + 1)}.rels`)
	const out = new Map<string, Relationship>()
	if (!bytes) return out
	for (const r of childrenOf(parseXml(new TextDecoder().decode(bytes)), 'Relationship')) {
		const id = r.attrs.Id
		if (!id) continue
		const external = r.attrs.TargetMode === 'External'
		const target = r.attrs.Target ?? ''
		out.set(id, {
			type: (r.attrs.Type ?? '').split('/').pop() ?? '',
			target: external ? target : resolvePath(dir, target),
			external,
		})
	}
	return out
}

function resolvePath(dir: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1)
	const parts = dir.split('/').filter(Boolean)
	for (const segment of target.split('/')) {
		if (segment === '..') parts.pop()
		else if (segment !== '.') parts.push(segment)
	}
	return parts.join('/')
}

const numPrOf = (pPr: XmlElement | null): { numId: string; ilvl: number } | null => {
	const numPr = childOf(pPr, 'w:numPr')
	const numId = childOf(numPr, 'w:numId')?.attrs['w:val']
	if (numId === undefined) return null
	return { numId, ilvl: Number(childOf(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0) }
}

/**
 * A document's own Word file as the base, with its template's behind it (I-2, decision 181):
 * a pathway drafted in Word is its template with the drafters' work in it, keeping the
 * template's Word ids, so each block it holds is written with its own paragraph's properties,
 * row and cell, its styles and numbering the file's own. A paragraph or row the file does not
 * have (one of the template's the drafters had left out, which the pathway has since brought
 * back) is the template's. Both are one file's lineage: a Word id names one paragraph in both.
 */
export function withFallback(own: TemplateBase, template: TemplateBase): TemplateBase {
	const behind = <K, V>(mine: Map<K, V>, theirs: Map<K, V>) => new Map([...theirs, ...mine])
	return {
		...own,
		own: new Set(own.paragraphs.keys()),
		paragraphs: behind(own.paragraphs, template.paragraphs),
		rows: behind(own.rows, template.rows),
		drawingsByMedia: behind(own.drawingsByMedia, template.drawingsByMedia),
		drawingsByName: behind(own.drawingsByName, template.drawingsByName),
	}
}

/**
 * A base whose paragraphs and rows are another Word file's (`part`) and whose package (styles,
 * numbering, theme, notes) is the document's (`base`): what the QRG part is written with. The
 * part is read from the guide's own file, whose Word ids are that file's (`inQrgPart`): looked
 * up in the document's file, an id the guide shares with it would name another paragraph.
 */
export function partBase(base: TemplateBase, part: TemplateBase | null): TemplateBase {
	return {
		...base,
		paragraphs: part?.paragraphs ?? new Map(),
		rows: part?.rows ?? new Map(),
		drawingsByMedia: part?.drawingsByMedia ?? new Map(),
		drawingsByName: part?.drawingsByName ?? new Map(),
		front: [],
	}
}

/** Opens a template's Word file as the base an export writes onto. */
export async function openTemplate(bytes: Uint8Array): Promise<TemplateBase> {
	const files = await unzip(bytes)
	const decoder = new TextDecoder()
	const text = (part: string) => {
		const b = files.get(part)
		return b ? decoder.decode(b) : null
	}
	const documentXml = text('word/document.xml')
	const stylesXml = text('word/styles.xml')
	if (!documentXml || !stylesXml) throw new Error('the template has no document or style sheet')
	const root = parseXml(documentXml)
	for (const [prefix, uri] of Object.entries(NAMESPACES))
		if (root.attrs[`xmlns:${prefix}`] !== uri)
			throw new Error(
				`the template binds "${prefix}:" to ${root.attrs[`xmlns:${prefix}`] ?? 'nothing'}`,
			)
	const rootTag = documentXml.slice(root.start, documentXml.indexOf('>', root.start) + 1)
	const styles = new StyleSheet(stylesXml)
	const numbering = new NumberingSheet(text('word/numbering.xml'))
	const rels = relationshipsOf(files, 'word/document.xml')
	const body = childOf(root, 'w:body')
	if (!body) throw new Error('the template has no body')

	const paragraphs = new Map<string, TemplateParagraph>()
	const rows = new Map<string, TemplateRow>()
	const drawingsByMedia = new Map<string, TemplateDrawing>()
	const drawingsByName = new Map<string, TemplateDrawing>()
	const firstInStyle = new Map<string, TemplateParagraph>()
	const firstListed = new Map<string, TemplateParagraph>()
	const firstCellInStyle = new Map<string, TemplateCell>()

	const drawingOf = (el: XmlElement): TemplateDrawing => {
		const embeds = new Map<string, string>()
		const visit = (node: XmlElement) => {
			for (const [k, v] of Object.entries(node.attrs))
				if ((k === 'r:embed' || k === 'r:link') && rels.get(v) && !rels.get(v)?.external)
					embeds.set(v, rels.get(v)?.target ?? '')
			for (const c of childrenOf(node)) visit(c)
		}
		visit(el)
		const docPr = descendantsOf(el, 'wp:docPr')[0]
		return {
			xml: sliceOf(documentXml, el),
			name: (docPr?.attrs.descr || docPr?.attrs.title || '').trim(),
			media: [...embeds.values()],
			embeds,
		}
	}

	/** `part`: the XML the paragraph is in (the body's, or a notes part's). A note's
	 *  paragraph is kept by id for the formatting it carries (181), never as an example of
	 *  its style for the body. */
	const paragraph = (
		p: XmlElement,
		cell: TemplateCell | null,
		part: string = documentXml,
	): TemplateParagraph => {
		const note = part !== documentXml
		const pPr = childOf(p, 'w:pPr')
		const drawings: TemplateDrawing[] = []
		let worded = false
		const visit = (node: XmlElement) => {
			for (const c of childrenOf(node)) {
				if (c.name === 'w:drawing') {
					drawings.push(drawingOf(c))
					// A text box's paragraphs are paragraphs of their own (the reader reads them
					// after the one that holds the box).
					for (const box of descendantsOf(c, 'w:txbxContent')) textBox(box)
				} else if (c.name === 'w:txbxContent') textBox(c)
				else if (c.name === 'w:t' && textOf(c).trim() !== '') worded = true
				else if (
					c.name === 'w:sym' ||
					c.name === 'w:footnoteReference' ||
					c.name === 'w:endnoteReference'
				)
					worded = true
				else if (
					c.name !== 'w:pPr' &&
					c.name !== 'w:rPr' &&
					c.name !== 'w:instrText' &&
					c.name !== 'mc:Fallback'
				)
					visit(c)
			}
		}
		visit(p)
		const runs: TemplateParagraph['runs'] = []
		const notes: string[] = []
		/** Fields open in this paragraph: true while their instruction is being read. */
		const fields: boolean[] = []
		const read = (node: XmlElement) => {
			for (const c of childrenOf(node)) {
				if (RUN_CONTAINERS.has(c.name)) read(c)
				else if (c.name === 'w:sdt') read(childOf(c, 'w:sdtContent') ?? c)
				else if (c.name === 'w:r') {
					const rPr = childOf(c, 'w:rPr')
					const hidden = childOf(rPr, 'w:vanish')
					if (hidden && !['0', 'false', 'off'].includes(hidden.attrs['w:val'] ?? '')) continue
					const own = sliceOf(part, rPr)
					let text = ''
					for (const k of childrenOf(c)) {
						if (k.name === 'w:fldChar') {
							const type = k.attrs['w:fldCharType']
							if (type === 'begin') fields.push(true)
							else if (type === 'separate') fields[fields.length - 1] = false
							else if (type === 'end') fields.pop()
						} else if (fields.some((f) => f)) continue
						else if (k.name === 'w:t') text += textOf(k)
						else if (k.name === 'w:tab' || k.name === 'w:ptab') text += ' '
						else if (k.name === 'w:cr') text += '\n'
						else if (k.name === 'w:br' && !['page', 'column'].includes(k.attrs['w:type'] ?? ''))
							text += '\n'
						else if (k.name === 'w:noBreakHyphen') text += '-'
						else if (k.name === 'w:footnoteReference' || k.name === 'w:endnoteReference')
							notes.push(own)
					}
					if (text) runs.push({ text, rPr: own })
				}
			}
		}
		read(p)
		const info: TemplateParagraph = {
			id: p.attrs['w14:paraId'] ?? '',
			runs,
			notes,
			xml: sliceOf(part, p),
			pPr: sliceOf(part, pPr),
			style: childOf(pPr, 'w:pStyle')?.attrs['w:val'] ?? styles.defaultParagraph,
			numPr: numPrOf(pPr),
			cell,
			drawings,
			worded,
		}
		for (const d of drawings) {
			for (const media of d.media)
				if (!drawingsByMedia.has(fileName(media))) drawingsByMedia.set(fileName(media), d)
			if (d.name && !drawingsByName.has(d.name)) drawingsByName.set(d.name, d)
		}
		if (info.id && !paragraphs.has(info.id)) paragraphs.set(info.id, info)
		if (worded && info.style && !note) {
			if (!firstInStyle.has(info.style)) firstInStyle.set(info.style, info)
			const listed = info.numPr ?? styles.numbering(info.style)
			const kind = listed ? numbering.kind(listed.numId, listed.ilvl) : null
			const key = kind ? listKey(cell !== null, kind, listed?.ilvl ?? 0) : null
			if (key && !firstListed.has(key)) firstListed.set(key, info)
		}
		return info
	}

	const table = (tbl: XmlElement) => {
		const head = [childOf(tbl, 'w:tblPr'), childOf(tbl, 'w:tblGrid')]
			.map((el) => sliceOf(documentXml, el))
			.join('')
		const t: TemplateTable = { head, rows: [] }
		for (const tr of childrenOf(tbl, 'w:tr')) {
			const row: TemplateRow = {
				id: tr.attrs['w14:paraId'] ?? '',
				table: t,
				index: t.rows.length,
				head: [childOf(tr, 'w:tblPrEx'), childOf(tr, 'w:trPr')]
					.map((el) => sliceOf(documentXml, el))
					.join(''),
				cells: [],
			}
			t.rows.push(row)
			if (row.id && !rows.has(row.id)) rows.set(row.id, row)
			for (const tc of childrenOf(tr, 'w:tc')) {
				const tcPr = childOf(tc, 'w:tcPr')
				const vMerge = childOf(tcPr, 'w:vMerge')
				const cell: TemplateCell = {
					row,
					index: row.cells.length,
					tcPr: sliceOf(documentXml, tcPr),
					paragraphs: [],
					iconOnly: false,
					empty: false,
					continues: vMerge !== null && (vMerge.attrs['w:val'] ?? 'continue') === 'continue',
				}
				row.cells.push(cell)
				for (const c of childrenOf(tc)) {
					if (c.name === 'w:p') cell.paragraphs.push(paragraph(c, cell))
					else if (c.name === 'w:tbl') table(c)
				}
				const worded = cell.paragraphs.some((p) => p.worded)
				const drawn = cell.paragraphs.some((p) => p.drawings.length > 0)
				cell.iconOnly = !worded && drawn
				cell.empty = !worded && !drawn
				const styled = new Set(cell.paragraphs.filter((p) => p.worded).map((p) => p.style))
				const [only] = [...styled]
				if (styled.size === 1 && only && !firstCellInStyle.has(only))
					firstCellInStyle.set(only, cell)
			}
		}
	}

	function textBox(box: XmlElement) {
		for (const c of childrenOf(box)) {
			if (c.name === 'w:p') paragraph(c, null)
			else if (c.name === 'w:tbl') table(c)
		}
	}

	const visit = (parent: XmlElement) => {
		for (const c of childrenOf(parent)) {
			if (c.name === 'w:p') paragraph(c, null)
			else if (c.name === 'w:tbl') table(c)
			else if (c.name === 'w:sdt') visit(childOf(c, 'w:sdtContent') ?? c)
			else if (c.name === 'w:customXml') visit(c)
		}
	}
	visit(body)
	// The front matter: the body's paragraphs before its first heading (the cover's banner),
	// a heading being, as the reader reads one, a paragraph with words at an outline level
	// 0–5 that is not a contents entry (decision 176).
	const front: TemplateParagraph[] = []
	for (const c of childrenOf(body)) {
		if (c.name !== 'w:p') break
		const info = paragraphs.get(c.attrs['w14:paraId'] ?? '') ?? paragraph(c, null)
		const pPr = childOf(c, 'w:pPr')
		const outline = outlineOf(pPr) ?? styles.outline(info.style)
		const heading =
			info.worded &&
			outline !== null &&
			outline <= 5 &&
			!/^toc/i.test(styles.name(info.style) ?? '')
		if (heading) break
		front.push(info)
	}
	// The notes' paragraphs, by id: each reference and footnote read from Word is written
	// with its own note's formatting (V-8, 181).
	for (const [part, name] of [
		['word/endnotes.xml', 'w:endnote'],
		['word/footnotes.xml', 'w:footnote'],
	] as const) {
		const xml = text(part)
		if (!xml) continue
		for (const note of childrenOf(parseXml(xml), name))
			if ((note.attrs['w:type'] ?? 'normal') === 'normal')
				for (const p of childrenOf(note, 'w:p')) paragraph(p, null, xml)
	}

	const notePPr = (part: string, note: string) => {
		const xml = text(part)
		if (!xml) return ''
		const first = childrenOf(parseXml(xml), note).find(
			(n) => (n.attrs['w:type'] ?? 'normal') === 'normal',
		)
		return sliceOf(xml, childOf(childOf(first, 'w:p'), 'w:pPr'))
	}
	const firstOf = (name: string) => sliceOf(documentXml, descendantsOf(body, name)[0])

	return {
		files,
		rootTag,
		styles,
		numbering,
		paragraphs,
		front,
		rows,
		drawingsByMedia,
		drawingsByName,
		sectPr: sliceOf(documentXml, childOf(body, 'w:sectPr')),
		notesPr: firstOf('w:footnotePr') + firstOf('w:endnotePr'),
		notePPr: {
			footnote: notePPr('word/footnotes.xml', 'w:footnote'),
			endnote: notePPr('word/endnotes.xml', 'w:endnote'),
		},
		firstInStyle,
		firstListed,
		firstCellInStyle,
	}
}
