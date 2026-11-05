/**
 * The comments of a Word file (I-1, V-6): each with its author, date, words and colours,
 * the paragraph it is anchored in (by Word's own paragraph id), the words it covers, the
 * comment it replies to and whether it was marked done. Read from the parts Word writes:
 * `comments.xml` (the comments), `commentsExtended.xml` (threads and done), and
 * `document.xml` (where each comment's range starts and what it covers).
 */

import { attr, DocxPackage, descendants, NS } from '#/template/extract/docx-package.ts'
import type { DomElement } from '#/template/extract/xml-dom.ts'

/** Word 2012's namespace: threads and done state. */
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml'

export interface DocxComment {
	/** Word's id for the comment, unique in its file. */
	id: string
	author: string
	/** When it was written, as Word recorded it; null when Word did not. */
	date: number | null
	/** Its words, a paragraph to a line. */
	text: string
	/** The named highlights its runs carry (Word's `w:highlight`, e.g. green, cyan). */
	highlights: string[]
	/** The colours its runs are set in (`w:color`, upper-case hex), automatic left out. */
	colours: string[]
	/** The paragraph its range starts in, by Word's paragraph id; null when Word anchored it
	 *  nowhere (a comment on a deleted passage). */
	anchor: string | null
	/** The document's words its range covers. */
	quote: string
	/** The words of its anchor paragraph before the point its range ends, when it ends in
	 *  the paragraph it starts in: where a citation it gives stands. */
	before: string | null
	/** The comment it replies to, by Word id; null for a thread's first comment. */
	parent: string | null
	/** Marked done in Word. */
	done: boolean
}

const textOf = (el: DomElement): string =>
	descendants(el, 't')
		.map((t) => t.textContent ?? '')
		.join('')

export function readDocxComments(bytes: Uint8Array): DocxComment[] {
	const pkg = new DocxPackage(bytes)
	const comments = pkg.xml('word/comments.xml')
	if (!comments) return []

	// Threads and done state, keyed by the paragraph id of each comment's last paragraph.
	const extended = new Map<string, { parent: string | null; done: boolean }>()
	const ext = pkg.xml('word/commentsExtended.xml')
	if (ext)
		for (const ex of descendants(ext.documentElement, 'commentEx', W15)) {
			const paraId = attr(ex, 'paraId', W15)
			if (paraId)
				extended.set(paraId, {
					parent: attr(ex, 'paraIdParent', W15) || null,
					done: attr(ex, 'done', W15) === '1',
				})
		}

	const read = descendants(comments.documentElement, 'comment').map((c) => {
		const paragraphs = descendants(c, 'p')
		const highlights = new Set<string>()
		const colours = new Set<string>()
		for (const r of descendants(c, 'r')) {
			const highlight = descendants(r, 'highlight')[0]
			const value = attr(highlight, 'val')
			if (value && value !== 'none') highlights.add(value)
			const colour = attr(descendants(r, 'color')[0], 'val')
			if (colour && colour.toLowerCase() !== 'auto' && textOf(r).trim() !== '')
				colours.add(colour.toUpperCase())
		}
		const last = paragraphs.at(-1)
		const lastParaId = last ? attr(last, 'paraId', NS.w14) : null
		const date = attr(c, 'date')
		return {
			id: attr(c, 'id') ?? '',
			author: attr(c, 'author') ?? '',
			date: date ? Date.parse(date) : null,
			text: paragraphs
				.map(textOf)
				.join('\n')
				.replace(/[ \t]+/g, ' ')
				.trim(),
			highlights: [...highlights],
			colours: [...colours],
			lastParaId,
		}
	})
	// A reply names its parent by the parent's last paragraph id.
	const byLastPara = new Map(
		read.flatMap((c) => (c.lastParaId ? [[c.lastParaId, c.id] as const] : [])),
	)

	// Where each comment's range starts, and the words between its start and end.
	const anchors = new Map<string, string>()
	const quotes = new Map<string, string[]>()
	const ends = new Map<string, string>()
	const document = pkg.xml('word/document.xml')
	if (document) {
		const open = new Set<string>()
		// Each paragraph's words so far, by paragraph id.
		const said = new Map<string, string>()
		const endAt = (id: string, here: string | null) => {
			if (here && anchors.get(id) === here && !ends.has(id)) ends.set(id, said.get(here) ?? '')
		}
		const walk = (el: DomElement, paraId: string | null) => {
			const here =
				el.localName === 'p' && el.namespaceURI === NS.w
					? (attr(el, 'paraId', NS.w14) ?? paraId)
					: paraId
			for (const child of el.children) {
				if (child.namespaceURI === NS.w) {
					const id = attr(child, 'id')
					if (child.localName === 'commentRangeStart' && id) {
						open.add(id)
						if (here && !anchors.has(id)) anchors.set(id, here)
						continue
					}
					if (child.localName === 'commentRangeEnd' && id) {
						open.delete(id)
						endAt(id, here)
						continue
					}
					if (child.localName === 'commentReference' && id) {
						if (here && !anchors.has(id)) anchors.set(id, here)
						endAt(id, here)
						continue
					}
					if (child.localName === 't') {
						const words = child.textContent ?? ''
						if (here) said.set(here, `${said.get(here) ?? ''}${words}`)
						for (const o of open) quotes.set(o, [...(quotes.get(o) ?? []), words])
						continue
					}
				}
				walk(child, here)
			}
		}
		walk(document.documentElement, null)
	}

	return read.map(({ lastParaId, ...c }) => {
		const thread = lastParaId ? extended.get(lastParaId) : undefined
		return {
			...c,
			anchor: anchors.get(c.id) ?? null,
			quote: (quotes.get(c.id) ?? []).join('').replace(/\s+/g, ' ').trim(),
			before: ends.get(c.id) ?? null,
			parent: thread?.parent ? (byLastPara.get(thread.parent) ?? null) : null,
			done: thread?.done ?? false,
		}
	})
}
