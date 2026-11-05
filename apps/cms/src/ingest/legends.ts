/**
 * Each redraft's colour code for its comments, as its own legend comment defines it
 * (decision 182). Written out per document, word for word from the legend, never inferred:
 * an import checks that the document still carries a legend saying exactly this, and
 * refuses otherwise, so a changed legend is read again by a person rather than guessed.
 */

import type { DocxComment } from './docx-comments.ts'

/** Who a comment is for, in the legends' own terms: what an imported comment's colour says,
 *  and what a comment written in the CMS names (V-6). */
export const AUDIENCES = ['digitisation', 'cancer-australia', 'developer', 'template'] as const

export type Audience = (typeof AUDIENCES)[number]

export interface Legend {
	/** Lines the legend comment must contain, as written (whitespace aside). */
	says: readonly string[]
	/** A comment's named highlight → its audience. */
	highlights: Readonly<Record<string, Audience>>
	/** A comment's text colour (upper-case hex) → its audience. */
	colours: Readonly<Record<string, Audience>>
}

/** By pathway slug. */
export const LEGENDS: Readonly<Record<string, Legend>> = {
	'colorectal-cancer': {
		says: [
			'Green highlights in comments: notes for digitisation team',
			'Red comments: Notes on changes needed to OCP template (to be done as part of NCEG changes)',
			'Blue highlights in comments: Issues for Cancer Australia consideration',
		],
		highlights: { green: 'digitisation', cyan: 'cancer-australia' },
		colours: { EE0000: 'template' },
	},
	'older-people-with-cancer': {
		says: [
			'Green highlights in comments: notes for digitisation team',
			'Blue highlights in comments: for Cancer Australia action / review',
			'Purple highlights in comments: for developer consideration',
		],
		highlights: { green: 'digitisation', cyan: 'cancer-australia', magenta: 'developer' },
		colours: {},
	},
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The legend comment of a document: the one that says everything its legend says. */
export function legendComment(comments: readonly DocxComment[], legend: Legend): DocxComment {
	const found = comments.filter((c) =>
		legend.says.every((line) => flat(c.text).includes(flat(line))),
	)
	if (found.length !== 1)
		throw new Error(
			`expected one legend comment saying the colour code, found ${found.length}: the legend has changed and must be read again (decision 182)`,
		)
	return found[0] as DocxComment
}

/** A comment's audiences by its document's legend: none for an uncoloured comment, and none
 *  for the legend itself. */
export function audiencesOf(comment: DocxComment, legend: Legend, legendId: string): Audience[] {
	if (comment.id === legendId) return []
	const out = new Set<Audience>()
	for (const h of comment.highlights) {
		const a = legend.highlights[h]
		if (a) out.add(a)
	}
	for (const c of comment.colours) {
		const a = legend.colours[c]
		if (a) out.add(a)
	}
	return AUDIENCES.filter((a) => out.has(a))
}
