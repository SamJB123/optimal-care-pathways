/**
 * Words compared by the sentence (decisions 189, 190): whether a passage of the printed edition
 * is covered by core, and whether a block of a draft is from the edition or the template, are
 * both "every sentence of it is found there, word for word". Word for word means case,
 * spacing and quotation marks aside, nothing else: a changed figure ("2 weeks" to "1 week")
 * is a changed sentence.
 */

import type { JsonNode } from '#/content/schema.ts'

/** Words as compared: case, spacing and quotation marks aside. Spacing includes a space left
 *  before a stop or a comma, or inside a bracket, where a citation stood ("in 2020 ." where
 *  the draft has "in 2020."), and the brackets a citation stood in, empty without it ("in
 *  2020 ()."): a citation is no word, and the words and their punctuation are the same. */
export const normalWords = (text: string): string =>
	text
		.normalize('NFKC')
		.replace(/[‘’‛`´]/g, "'")
		.replace(/[“”„]/g, '"')
		.replace(/[ \s]+/g, ' ')
		.replace(/ ?(\( ?\)|\[ ?\])/g, '')
		.replace(/ (?=[.,;:!?)\]])/g, '')
		.replace(/(?<=[([]) /g, '')
		.trim()
		.toLowerCase()

/**
 * A text's sentences: it breaks after a full stop, question or exclamation mark (and any
 * closing quotation mark or bracket) where the next word begins with a capital, a digit or an
 * opening mark. A list item, a table cell and a heading are each their own text.
 */
export function sentencesOf(text: string): string[] {
	return text
		.replace(/\s+/g, ' ')
		.split(/(?<=[.!?][’”"')\]]?)\s+(?=[\p{Lu}\d‘“"'(])/u)
		.map((s) => s.trim())
		.filter((s) => /[\p{L}\p{N}]/u.test(s))
}

/** A block's own words, its textblocks each a text of their own (a citation is no word). */
export function textsOf(node: JsonNode): string[] {
	const out: string[] = []
	const inline = (n: JsonNode): string =>
		n.type === 'text'
			? (n.text ?? '')
			: n.type === 'hardBreak'
				? ' '
				: n.type === 'citation' || n.type === 'footnote'
					? ''
					: (n.content ?? []).map(inline).join('')
	const visit = (n: JsonNode) => {
		const children = n.content ?? []
		// A textblock: its inline content is one text.
		if (children.length > 0 && children.every((c) => isInline(c))) {
			const t = children.map(inline).join('').replace(/\s+/g, ' ').trim()
			if (t) out.push(t)
			return
		}
		for (const c of children) visit(c)
	}
	visit(node)
	return out
}

const INLINE = new Set([
	'text',
	'hardBreak',
	'citation',
	'footnote',
	'sectionRef',
	'mention',
	'image',
])
const isInline = (n: JsonNode) => INLINE.has(n.type)

/** The sentences of a block, every textblock in it. */
export const blockSentences = (node: JsonNode): string[] => textsOf(node).flatMap(sentencesOf)

/**
 * What a body of text holds, for finding a sentence in it word for word: each textblock
 * apart, so a sentence never straddles two.
 */
export class Corpus {
	private readonly text: string
	private readonly entries: { id: string | null; text: string }[]
	/** Texts, each with the block it is (or null). */
	constructor(entries: readonly ({ id: string | null; text: string } | string)[]) {
		this.entries = entries.map((e) =>
			typeof e === 'string'
				? { id: null, text: normalWords(e) }
				: { id: e.id, text: normalWords(e.text) },
		)
		this.text = `\u0001${this.entries.map((e) => e.text).join('\u0001')}\u0001`
	}
	has(sentence: string): boolean {
		const s = normalWords(sentence)
		return s !== '' && this.text.includes(s)
	}
	/** Whether every sentence of a block is here (a block with no words is not). */
	holdsAll(sentences: readonly string[]): boolean {
		return sentences.length > 0 && sentences.every((s) => this.has(s))
	}
	/** The first block whose words hold a sentence. */
	blockOf(sentence: string): string | null {
		const s = normalWords(sentence)
		return this.entries.find((e) => e.text.includes(s))?.id ?? null
	}
}

/** A body's blocks as corpus entries: each top-level block's texts, under its block id. */
export function corpusEntries(
	body: JsonNode | null | undefined,
): { id: string | null; text: string }[] {
	return (body?.content ?? []).flatMap((n) => {
		const id = typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : null
		return textsOf(n).map((text) => ({ id, text }))
	})
}
