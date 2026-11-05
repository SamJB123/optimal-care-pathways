/**
 * The DOM the Word reader reads through (docx-package.ts, read-docx.ts, ingest/docx-
 * comments.ts), without a browser and without jsdom: the export's own XML parser
 * (export/xml.ts), which runs in the Workers runtime, under the namespace-aware element
 * interface the reader uses. jsdom cannot run there: it fails to load in workerd, and its
 * window rests on node:vm, which Workers provide only as a stub (tried 6 Nov 2026), so the
 * reader would otherwise be Node-only. node:zlib, the reader's other Node module, does run
 * there (nodejs_compat).
 *
 * Only what the reader uses: an element's local name and namespace, its attributes by
 * namespace or by name, its child elements and siblings, its descendants by namespace and
 * local name, and its text. Namespaces resolve as XML defines them: a prefixed name by the
 * nearest declaration of its prefix in scope, an unprefixed element by the default
 * namespace in scope, an unprefixed attribute in no namespace; `xml:` is bound throughout.
 */

import { parseXml as parseXmlText, type XmlElement } from '../../export/xml.ts'

const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'

interface Attribute {
	name: string
	namespace: string | null
	local: string
	value: string
}

const split = (name: string): [string, string] => {
	const colon = name.indexOf(':')
	return colon < 0 ? ['', name] : [name.slice(0, colon), name.slice(colon + 1)]
}

/** One element of a parsed part. */
export class DomElement {
	/** The name as written ("w:p"). */
	readonly tagName: string
	readonly localName: string
	readonly namespaceURI: string | null
	/** Its child elements, in order. */
	readonly children: DomElement[] = []
	nextElementSibling: DomElement | null = null
	readonly #nodes: (DomElement | string)[] = []
	readonly #attributes: Attribute[] = []

	constructor(source: XmlElement, inherited: ReadonlyMap<string, string>) {
		// The namespaces this element declares join those in scope (a copy only when it
		// declares any: most elements of a Word part declare none).
		let scope = inherited
		for (const name of Object.keys(source.attrs))
			if (name === 'xmlns' || name.startsWith('xmlns:')) {
				if (scope === inherited) scope = new Map(inherited)
				;(scope as Map<string, string>).set(
					name === 'xmlns' ? '' : name.slice(6),
					source.attrs[name] ?? '',
				)
			}
		this.tagName = source.name
		const [prefix, local] = split(source.name)
		this.localName = local
		this.namespaceURI = scope.get(prefix) || null
		for (const [name, value] of Object.entries(source.attrs)) {
			const [p, l] = split(name)
			const namespace =
				name === 'xmlns' || p === 'xmlns'
					? XMLNS_NS
					: p === ''
						? null
						: p === 'xml'
							? XML_NS
							: (scope.get(p) ?? null)
			this.#attributes.push({ name, namespace, local: l, value })
		}
		let previous: DomElement | null = null
		for (const child of source.children) {
			if (typeof child === 'string') {
				this.#nodes.push(child)
				continue
			}
			const element = new DomElement(child, scope)
			this.#nodes.push(element)
			this.children.push(element)
			if (previous) previous.nextElementSibling = element
			previous = element
		}
	}

	get firstElementChild(): DomElement | null {
		return this.children[0] ?? null
	}

	/** An attribute by the name it is written with ("Id", "w:val"). */
	getAttribute(name: string): string | null {
		return this.#attributes.find((a) => a.name === name)?.value ?? null
	}

	/** An attribute by its namespace and local name (`w:val` is NS.w and "val"). */
	getAttributeNS(namespace: string | null, local: string): string | null {
		const ns = namespace || null
		return this.#attributes.find((a) => a.namespace === ns && a.local === local)?.value ?? null
	}

	/** Every descendant (not the element itself) of a namespace and local name, in
	 *  document order. */
	getElementsByTagNameNS(namespace: string, local: string): DomElement[] {
		const out: DomElement[] = []
		const visit = (el: DomElement) => {
			for (const c of el.children) {
				if (c.localName === local && c.namespaceURI === namespace) out.push(c)
				visit(c)
			}
		}
		visit(this)
		return out
	}

	/** Every descendant (not the element itself) written with this name. */
	getElementsByTagName(name: string): DomElement[] {
		const out: DomElement[] = []
		const visit = (el: DomElement) => {
			for (const c of el.children) {
				if (c.tagName === name) out.push(c)
				visit(c)
			}
		}
		visit(this)
		return out
	}

	/** Its text, its descendants' included. */
	get textContent(): string {
		return this.#nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('')
	}
}

/** A parsed part: its root element, and searches from the top. */
export class DomDocument {
	constructor(readonly documentElement: DomElement) {}

	getElementsByTagNameNS(namespace: string, local: string): DomElement[] {
		const root = this.documentElement
		const self = root.localName === local && root.namespaceURI === namespace ? [root] : []
		return [...self, ...root.getElementsByTagNameNS(namespace, local)]
	}

	getElementsByTagName(name: string): DomElement[] {
		const root = this.documentElement
		return [...(root.tagName === name ? [root] : []), ...root.getElementsByTagName(name)]
	}
}

/** A part's text as a document. Throws on text that is not well-formed. */
export function parseXmlDocument(text: string): DomDocument {
	return new DomDocument(new DomElement(parseXmlText(text), new Map([['xml', XML_NS]])))
}
