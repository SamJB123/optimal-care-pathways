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
