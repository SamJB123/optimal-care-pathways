/**
 * XML for the Word export, without a DOM: the Worker has no DOMParser, and the export
 * reads its template's parts (export/template-base.ts) where it runs. A small parser for
 * the WordprocessingML Word itself writes — elements, attributes, text, comments and
 * declarations; no DTDs — that keeps each element's place in the source text, so a part
 * of the template (a paragraph's properties, a table's grid, a drawing) can be copied
 * into the export exactly as Word wrote it.
 *
 * Names are matched as Word writes them, prefix and all ("w:p", "w14:paraId"): the
 * template base checks once that the prefixes are bound to WordprocessingML's
 * namespaces.
 */

export interface XmlElement {
	/** The qualified name as written ("w:p"). */
	name: string
	/** Attributes by qualified name, their values unescaped. */
	attrs: Record<string, string>
	children: XmlNode[]
	/** Where the element sits in the text it was parsed from: from its "<" to just past
	 *  its end tag (or its "/>"). */
	start: number
	end: number
}

export type XmlNode = XmlElement | string

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

/** Text with its character and entity references resolved. */
export function unescapeXml(text: string): string {
	if (!text.includes('&')) return text
	return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, ref: string) => {
		if (ref[0] === '#') {
			const code =
				ref[1] === 'x' || ref[1] === 'X'
					? Number.parseInt(ref.slice(2), 16)
					: Number.parseInt(ref.slice(1), 10)
			return Number.isNaN(code) ? whole : String.fromCodePoint(code)
		}
		return ENTITIES[ref] ?? whole
	})
}

/** Text as it may stand between tags. Characters XML 1.0 cannot carry at all (C0
 *  controls other than tab and line breaks) are left out. */
export const escapeText = (text: string): string =>
	text
		// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what XML cannot carry
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')

/** Text as it may stand in a double-quoted attribute. */
export const escapeAttr = (text: string): string => escapeText(text).replace(/"/g, '&quot;')

const NAME_END = /[\s/>]/

/** The document's root element. Throws on text that is not well-formed where it matters
 *  (an unclosed tag, an end tag that closes nothing open). */
export function parseXml(text: string): XmlElement {
	const root: XmlElement = {
		name: '#document',
		attrs: {},
		children: [],
		start: 0,
		end: text.length,
	}
	const stack: XmlElement[] = [root]
	let at = 0
	while (at < text.length) {
		const lt = text.indexOf('<', at)
		const top = stack[stack.length - 1] as XmlElement
		if (lt < 0) {
			const rest = text.slice(at)
			if (rest.trim() !== '') top.children.push(unescapeXml(rest))
			break
		}
		if (lt > at) top.children.push(unescapeXml(text.slice(at, lt)))
		if (text.startsWith('<!--', lt)) {
			const close = text.indexOf('-->', lt + 4)
			if (close < 0) throw new Error('XML: an unclosed comment')
			at = close + 3
			continue
		}
		if (text.startsWith('<![CDATA[', lt)) {
			const close = text.indexOf(']]>', lt + 9)
			if (close < 0) throw new Error('XML: an unclosed CDATA section')
			top.children.push(text.slice(lt + 9, close))
			at = close + 3
			continue
		}
		if (text[lt + 1] === '?' || text[lt + 1] === '!') {
			const close = text.indexOf('>', lt)
			if (close < 0) throw new Error('XML: an unclosed declaration')
			at = close + 1
			continue
		}
		if (text[lt + 1] === '/') {
			const close = text.indexOf('>', lt)
			if (close < 0) throw new Error('XML: an unclosed end tag')
			const name = text.slice(lt + 2, close).trim()
			const open = stack.pop()
			if (!open || open.name !== name) throw new Error(`XML: </${name}> closes nothing open`)
			open.end = close + 1
			at = close + 1
			continue
		}
		// A start tag: its name, then attributes up to ">" or "/>" (a quoted value may hold
		// either character).
		let i = lt + 1
		while (i < text.length && !NAME_END.test(text[i] as string)) i++
		const element: XmlElement = {
			name: text.slice(lt + 1, i),
			attrs: {},
			children: [],
			start: lt,
			end: -1,
		}
		let selfClosing = false
		for (;;) {
			while (i < text.length && /\s/.test(text[i] as string)) i++
			const ch = text[i]
			if (ch === undefined) throw new Error(`XML: <${element.name} is never closed`)
			if (ch === '>') {
				i++
				break
			}
			if (ch === '/' && text[i + 1] === '>') {
				selfClosing = true
				i += 2
				break
			}
			const eq = text.indexOf('=', i)
			if (eq < 0) throw new Error(`XML: an attribute without a value in <${element.name}>`)
			const attrName = text.slice(i, eq).trim()
			let q = eq + 1
			while (/\s/.test(text[q] as string)) q++
			const quote = text[q]
			if (quote !== '"' && quote !== "'") throw new Error(`XML: an unquoted attribute ${attrName}`)
			const close = text.indexOf(quote, q + 1)
			if (close < 0) throw new Error(`XML: an unclosed attribute ${attrName}`)
			element.attrs[attrName] = unescapeXml(text.slice(q + 1, close))
			i = close + 1
		}
		top.children.push(element)
		if (selfClosing) element.end = i
		else stack.push(element)
		at = i
	}
	if (stack.length > 1) throw new Error(`XML: <${stack[stack.length - 1]?.name}> is never closed`)
	const first = root.children.find((c): c is XmlElement => typeof c !== 'string')
	if (!first) throw new Error('XML: no root element')
	return first
}

/** The element's child elements, optionally only those of one name. */
export const childrenOf = (el: XmlElement | null | undefined, name?: string): XmlElement[] =>
	el
		? el.children.filter(
				(c): c is XmlElement => typeof c !== 'string' && (name === undefined || c.name === name),
			)
		: []

export const childOf = (el: XmlElement | null | undefined, name: string): XmlElement | null =>
	childrenOf(el, name)[0] ?? null

/** Every descendant of one name, in document order. */
export function descendantsOf(el: XmlElement, name: string, into: XmlElement[] = []): XmlElement[] {
	for (const c of el.children) {
		if (typeof c === 'string') continue
		if (c.name === name) into.push(c)
		descendantsOf(c, name, into)
	}
	return into
}

/** The text an element holds, its descendants' included. */
export const textOf = (el: XmlElement): string =>
	el.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('')

/** The element as it was written in `source`. */
export const sliceOf = (source: string, el: XmlElement | null | undefined): string =>
	el ? source.slice(el.start, el.end) : ''

/** An element written out: a name, attributes in order (undefined ones left out), and
 *  content already written as XML. Empty content closes the tag. */
export function tag(
	name: string,
	attrs: Record<string, string | number | undefined> = {},
	content = '',
): string {
	const written = Object.entries(attrs)
		.filter((entry): entry is [string, string | number] => entry[1] !== undefined)
		.map(([k, v]) => ` ${k}="${escapeAttr(String(v))}"`)
		.join('')
	return content === '' ? `<${name}${written}/>` : `<${name}${written}>${content}</${name}>`
}
