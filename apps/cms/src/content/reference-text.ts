/**
 * A listed reference's words, as the reference list (content/references.tsx) and the Word
 * export (export/docx.ts) both print them. Pure: the export runs in the worker.
 */

import type { JsonNode } from './schema.ts'

export interface ListedReference {
	number: number
	/** Its words as one line. */
	citation: string
	url: string | null
	/** Its words as Word sets them, for a reference read from Word (V-8): what is printed
	 *  in place of `citation` and `url`. */
	content?: JsonNode[] | null
	/** Its endnote's Word paragraphs, by id: whose formatting the export carries (181). */
	source?: string | null
}

/** The citation split at the address it prints in angle brackets, if any. */
export const printedAddress = (citation: string) => {
	const m = /<\s*((?:https?:\/\/|www\.)[^>\s]+)\s*>/.exec(citation)
	if (!m || m.index === undefined) return null
	return {
		before: citation.slice(0, m.index),
		address: m[1] ?? '',
		after: citation.slice(m.index + m[0].length),
	}
}

export const hrefOf = (address: string) =>
	/^https?:\/\//.test(address) ? address : `https://${address}`

const linked = (text: string, href: string): JsonNode => ({
	type: 'text',
	text,
	marks: [{ type: 'link', attrs: { href } }],
})

/** A reference's printed words as nodes: its Word-set words, or what the list prints for
 *  one without them (the citation, its printed address the link, else the link after it).
 *  What the reference editor opens on. */
export function printedContent(reference: {
	citation: string
	url: string | null
	content?: JsonNode[] | null
}): JsonNode[] {
	if (reference.content?.length) return reference.content
	const plain = (text: string): JsonNode => ({ type: 'text', text })
	const split = printedAddress(reference.citation)
	if (split)
		return [
			plain(`${split.before}<`),
			linked(split.address, reference.url ?? hrefOf(split.address)),
			plain(`>${split.after}`),
		].filter((n) => n.text !== '')
	return [
		plain(reference.citation),
		...(reference.url ? [plain(' '), linked(reference.url, reference.url)] : []),
	]
}

/** A reference's words as a server function carries them (plain JSON objects). */
export const wireWords = (nodes: readonly JsonNode[]): { [key: string]: unknown; type: string }[] =>
	nodes.map((n) => ({ ...n }))

/** A reference's words as one line, and its address (the first link its words carry). */
export function citationOf(content: readonly JsonNode[]): { citation: string; url: string | null } {
	let citation = ''
	let url: string | null = null
	const walk = (n: JsonNode) => {
		if (n.type === 'text') {
			citation += n.text ?? ''
			const link = n.marks?.find((m) => m.type === 'link')
			if (url === null && typeof link?.attrs?.href === 'string') url = link.attrs.href
		} else if (n.type === 'hardBreak') citation += ' '
		for (const c of n.content ?? []) walk(c)
	}
	for (const n of content) walk(n)
	return { citation: citation.replace(/\s+/g, ' ').trim(), url }
}
