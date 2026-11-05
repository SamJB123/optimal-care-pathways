/**
 * A Word package (.docx) opened for reading: its parts, their relationships, the style
 * sheet and the numbering definitions, with the property resolution Word applies before
 * anything is drawn (decision 159). read-docx.ts builds the document model on top of it;
 * the importer for migrated pathways (decision 165) will too.
 *
 * Node only: the zip is read with node:zlib and the XML parsed with jsdom's DOMParser
 * (namespace-aware). Nothing here is bundled into the worker.
 */

import { inflateRawSync } from 'node:zlib'
// biome-ignore lint/correctness/noUnresolvedImports: jsdom resolves through its package.json "main", which biome's resolver does not follow; jsdom.d.ts declares the part used
import { JSDOM } from 'jsdom'

export const NS = {
	w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
	w14: 'http://schemas.microsoft.com/office/word/2010/wordml',
	r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
	wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
	a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
	pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
	mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
	asvg: 'http://schemas.microsoft.com/office/drawing/2016/SVG/main',
	v: 'urn:schemas-microsoft-com:vml',
	rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
	dc: 'http://purl.org/dc/elements/1.1/',
	dcterms: 'http://purl.org/dc/terms/',
} as const

// ---------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------

/** The files in a zip archive, by path. Stored and deflated entries only (all a .docx
 *  uses); a zip64 archive or another method throws. */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let end = -1
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i
			break
		}
	}
	if (end < 0) throw new Error('not a zip archive: no end-of-central-directory record')
	const count = view.getUint16(end + 10, true)
	let at = view.getUint32(end + 16, true)
	const decoder = new TextDecoder()
	const files = new Map<string, Uint8Array>()
	for (let n = 0; n < count; n++) {
		if (view.getUint32(at, true) !== 0x02014b50) throw new Error('corrupt zip central directory')
		const method = view.getUint16(at + 10, true)
		const compressed = view.getUint32(at + 20, true)
		const nameLength = view.getUint16(at + 28, true)
		const extraLength = view.getUint16(at + 30, true)
		const commentLength = view.getUint16(at + 32, true)
		const local = view.getUint32(at + 42, true)
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
		at += 46 + nameLength + extraLength + commentLength
		if (name.endsWith('/')) continue
		if (compressed === 0xffffffff) throw new Error(`zip64 entry not supported: ${name}`)
		const dataStart =
			local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
		const raw = bytes.subarray(dataStart, dataStart + compressed)
		if (method === 0) files.set(name, raw)
		else if (method === 8) files.set(name, new Uint8Array(inflateRawSync(raw)))
		else throw new Error(`zip method ${method} not supported: ${name}`)
	}
	return files
}

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

const parser = new new JSDOM('').window.DOMParser()

export function parseXml(xml: string): Document {
	const doc = parser.parseFromString(xml, 'application/xml')
	const error = doc.getElementsByTagName('parsererror')[0]
	if (error) throw new Error(`invalid XML: ${error.textContent?.slice(0, 200)}`)
	return doc
}

/** The element's child elements, optionally only those named `local` in `ns`. */
export function kids(el: Element | null | undefined, local?: string, ns: string = NS.w): Element[] {
	if (!el) return []
	const out: Element[] = []
	for (let c = el.firstElementChild; c; c = c.nextElementSibling)
		if (!local || (c.localName === local && c.namespaceURI === ns)) out.push(c)
	return out
}

export const kid = (el: Element | null | undefined, local: string, ns: string = NS.w) =>
	kids(el, local, ns)[0] ?? null

/** Every descendant named `local` in `ns`, in document order. */
export function descendants(el: Element, local: string, ns: string = NS.w): Element[] {
	return Array.from(el.getElementsByTagNameNS(ns, local))
}

/** A WordprocessingML attribute (`w:val` and friends). */
export const attr = (el: Element | null | undefined, local: string, ns: string = NS.w) =>
	el ? el.getAttributeNS(ns, local) : null

export const is = (el: Element, local: string, ns: string = NS.w) =>
	el.localName === local && el.namespaceURI === ns

/** An on/off property (`<w:b/>`, `<w:b w:val="0"/>`): absent is null. */
export function onOff(el: Element | null): boolean | null {
	if (!el) return null
	const v = attr(el, 'val')
	return v === null ? true : !['0', 'false', 'off', 'none'].includes(v.toLowerCase())
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

/** The run properties the template grammar reads, as far as one rPr sets them. */
export interface RunProps {
	bold?: boolean
	italic?: boolean
	underline?: boolean
	hidden?: boolean
	/** `#rrggbb`, or 'auto'. */
	colour?: string
	/** A highlight name ('yellow', 'cyan', …) or 'none'. */
	highlight?: string
	/** Run shading fill `#rrggbb`, or 'auto'. */
	shading?: string
	vertAlign?: 'superscript' | 'subscript' | 'baseline'
	/** Points. */
	size?: number
	font?: string
	charStyle?: string
}

/** The paragraph properties the reader uses, as far as one pPr sets them. */
export interface ParaProps {
	style?: string
	outline?: number
	numId?: string
	ilvl?: number
	/** Paragraph shading fill `#rrggbb`, or 'auto'. */
	shading?: string
	jc?: string
}

const hexOf = (value: string | null): string | undefined =>
	value === null
		? undefined
		: /^[0-9a-f]{6}$/i.test(value)
			? `#${value.toLowerCase()}`
			: value.toLowerCase()

export function runProps(rPr: Element | null): RunProps {
	const out: RunProps = {}
	if (!rPr) return out
	const set = <K extends keyof RunProps>(key: K, value: RunProps[K] | null | undefined) => {
		if (value !== null && value !== undefined) out[key] = value
	}
	set('bold', onOff(kid(rPr, 'b')))
	set('italic', onOff(kid(rPr, 'i')))
	set('hidden', onOff(kid(rPr, 'vanish')))
	const u = kid(rPr, 'u')
	if (u) out.underline = (attr(u, 'val') ?? 'single') !== 'none'
	set('colour', hexOf(attr(kid(rPr, 'color'), 'val')))
	set('highlight', attr(kid(rPr, 'highlight'), 'val'))
	set('shading', hexOf(attr(kid(rPr, 'shd'), 'fill')))
	const va = attr(kid(rPr, 'vertAlign'), 'val')
	if (va === 'superscript' || va === 'subscript' || va === 'baseline') out.vertAlign = va
	const sz = attr(kid(rPr, 'sz'), 'val')
	if (sz !== null) out.size = Number(sz) / 2
	const fonts = kid(rPr, 'rFonts')
	set('font', attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi'))
	set('charStyle', attr(kid(rPr, 'rStyle'), 'val'))
	return out
}

export function paraProps(pPr: Element | null): ParaProps {
	const out: ParaProps = {}
	if (!pPr) return out
	const style = attr(kid(pPr, 'pStyle'), 'val')
	if (style !== null) out.style = style
	const outline = attr(kid(pPr, 'outlineLvl'), 'val')
	if (outline !== null) out.outline = Number(outline)
	const numPr = kid(pPr, 'numPr')
	if (numPr) {
		const numId = attr(kid(numPr, 'numId'), 'val')
		const ilvl = attr(kid(numPr, 'ilvl'), 'val')
		if (numId !== null) out.numId = numId
		if (ilvl !== null) out.ilvl = Number(ilvl)
	}
	const shading = hexOf(attr(kid(pPr, 'shd'), 'fill'))
	if (shading) out.shading = shading
	const jc = attr(kid(pPr, 'jc'), 'val')
	if (jc !== null) out.jc = jc
	return out
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

interface StyleDef {
	type: string | null
	name: string | null
	basedOn: string | null
	run: RunProps
	para: ParaProps
}

/** The style sheet, resolving a paragraph or character style down its basedOn chain
 *  (the most specific style wins), over the document defaults. */
export class Styles {
	readonly defs = new Map<string, StyleDef>()
	readonly defaultRun: RunProps
	readonly defaultPara: ParaProps
	readonly defaultParagraphStyle: string | null

	constructor(xml: string | null) {
		let defaultParagraphStyle: string | null = null
		if (!xml) {
			this.defaultRun = {}
			this.defaultPara = {}
			this.defaultParagraphStyle = null
			return
		}
		const root = parseXml(xml).documentElement
		const defaults = kid(root, 'docDefaults')
		this.defaultRun = runProps(kid(kid(defaults, 'rPrDefault'), 'rPr'))
		this.defaultPara = paraProps(kid(kid(defaults, 'pPrDefault'), 'pPr'))
		for (const st of kids(root, 'style')) {
			const id = attr(st, 'styleId')
			if (!id) continue
			const type = attr(st, 'type')
			this.defs.set(id, {
				type,
				name: attr(kid(st, 'name'), 'val'),
				basedOn: attr(kid(st, 'basedOn'), 'val'),
				run: runProps(kid(st, 'rPr')),
				para: paraProps(kid(st, 'pPr')),
			})
			if (type === 'paragraph' && ['1', 'true', 'on'].includes(attr(st, 'default') ?? ''))
				defaultParagraphStyle = id
		}
		this.defaultParagraphStyle = defaultParagraphStyle
	}

	/** The chain from the root style to `id`, root first. */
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

	name(id: string | null | undefined): string | null {
		return (id && this.defs.get(id)?.name) || null
	}

	/** Paragraph properties: defaults, then the paragraph style chain, then direct. */
	para(direct: ParaProps): ParaProps {
		const style = direct.style ?? this.defaultParagraphStyle ?? undefined
		const out: ParaProps = { ...this.defaultPara }
		for (const def of this.chain(style)) Object.assign(out, def.para)
		Object.assign(out, direct)
		if (style) out.style = style
		return out
	}

	/** Run properties: defaults, the paragraph style chain's run properties, the character
	 *  style chain, then direct formatting. */
	run(paragraphStyle: string | undefined, direct: RunProps): RunProps {
		const out: RunProps = { ...this.defaultRun }
		for (const def of this.chain(paragraphStyle)) Object.assign(out, def.run)
		if (direct.charStyle)
			for (const def of this.chain(direct.charStyle)) Object.assign(out, def.run)
		Object.assign(out, direct)
		return out
	}
}

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

export interface NumberingLevel {
	/** 'bullet', 'decimal', 'lowerLetter', … */
	format: string
	/** The level text: a glyph for a bullet, a pattern ("%1.") for a number. */
	text: string
	font: string | null
	start: number
}

/** The numbering definitions: a numId's level, through its abstract definition and any
 *  level override. */
export class Numbering {
	private readonly abstract = new Map<string, Map<number, NumberingLevel>>()
	private readonly nums = new Map<
		string,
		{ abstractId: string; overrides: Map<number, NumberingLevel> }
	>()

	constructor(xml: string | null) {
		if (!xml) return
		const root = parseXml(xml).documentElement
		const levelOf = (lvl: Element): NumberingLevel => ({
			format: attr(kid(lvl, 'numFmt'), 'val') ?? 'decimal',
			text: attr(kid(lvl, 'lvlText'), 'val') ?? '',
			font:
				attr(kid(kid(lvl, 'rPr'), 'rFonts'), 'ascii') ??
				attr(kid(kid(lvl, 'rPr'), 'rFonts'), 'hAnsi'),
			start: Number(attr(kid(lvl, 'start'), 'val') ?? '1'),
		})
		for (const an of kids(root, 'abstractNum')) {
			const id = attr(an, 'abstractNumId')
			if (id === null) continue
			const levels = new Map<number, NumberingLevel>()
			for (const lvl of kids(an, 'lvl')) levels.set(Number(attr(lvl, 'ilvl') ?? '0'), levelOf(lvl))
			this.abstract.set(id, levels)
		}
		for (const num of kids(root, 'num')) {
			const id = attr(num, 'numId')
			const abstractId = attr(kid(num, 'abstractNumId'), 'val')
			if (id === null || abstractId === null) continue
			const overrides = new Map<number, NumberingLevel>()
			for (const o of kids(num, 'lvlOverride')) {
				const lvl = kid(o, 'lvl')
				if (lvl) overrides.set(Number(attr(o, 'ilvl') ?? '0'), levelOf(lvl))
			}
			this.nums.set(id, { abstractId, overrides })
		}
	}

	level(numId: string, ilvl: number): NumberingLevel | null {
		const num = this.nums.get(numId)
		if (!num) return null
		return num.overrides.get(ilvl) ?? this.abstract.get(num.abstractId)?.get(ilvl) ?? null
	}
}

// ---------------------------------------------------------------------------
// The package
// ---------------------------------------------------------------------------

export interface Relationship {
	type: string
	target: string
	external: boolean
}

export class DocxPackage {
	readonly files: Map<string, Uint8Array>
	readonly styles: Styles
	readonly numbering: Numbering
	private readonly decoder = new TextDecoder()

	constructor(bytes: Uint8Array) {
		this.files = readZip(bytes)
		this.styles = new Styles(this.text('word/styles.xml'))
		this.numbering = new Numbering(this.text('word/numbering.xml'))
	}

	text(part: string): string | null {
		const bytes = this.files.get(part)
		return bytes ? this.decoder.decode(bytes) : null
	}

	xml(part: string): Document | null {
		const text = this.text(part)
		return text === null ? null : parseXml(text)
	}

	/** A part's relationships by id, with targets resolved to package paths (external
	 *  targets kept as given). */
	relationships(part: string): Map<string, Relationship> {
		const slash = part.lastIndexOf('/')
		const dir = part.slice(0, slash)
		const relsPart = `${dir}/_rels/${part.slice(slash + 1)}.rels`
		const out = new Map<string, Relationship>()
		const doc = this.xml(relsPart)
		if (!doc) return out
		for (const r of kids(doc.documentElement, 'Relationship', NS.rel)) {
			const id = r.getAttribute('Id')
			const target = r.getAttribute('Target') ?? ''
			if (!id) continue
			const external = r.getAttribute('TargetMode') === 'External'
			out.set(id, {
				type: (r.getAttribute('Type') ?? '').split('/').pop() ?? '',
				target: external ? target : resolvePath(dir, target),
				external,
			})
		}
		return out
	}
}

/** `word` + `media/image1.png` → `word/media/image1.png`; handles `../` and absolute. */
function resolvePath(dir: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1)
	const parts = dir.split('/').filter(Boolean)
	for (const segment of target.split('/')) {
		if (segment === '..') parts.pop()
		else if (segment !== '.') parts.push(segment)
	}
	return parts.join('/')
}
