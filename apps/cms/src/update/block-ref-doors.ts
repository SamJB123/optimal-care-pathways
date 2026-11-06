/**
 * The doors behind a block shown by reference (L-8): the blocks of a document's own a drafter
 * can show elsewhere (found by their words), and one of them by id, for the editor to draw a
 * reference whose block its page has not loaded yet. Members of the document only.
 */

import { eq } from 'drizzle-orm'
import type { BlockTarget } from '#/content/block-refs.ts'
import { schema } from '#/db/index.ts'
import { documentOf, type Lifecycle, refuse, roleOn } from '#/server/lifecycle.ts'
import { ownBlocks } from './review-state.ts'
import { normalWords, textsOf } from './sentences.ts'

export interface BlockChoice {
	blockId: string
	address: string
	title: string | null
	/** Its opening words, to choose it by. */
	words: string
}

async function ownOf(lc: Lifecycle, documentId: string, userId: string) {
	const document = await documentOf(lc, documentId)
	if ((await roleOn(lc, userId, document)) === null) refuse('You are not on this document’s team.')
	const rows = await lc.d
		.select()
		.from(schema.sections)
		.where(eq(schema.sections.documentId, document.id))
	return rows
		.filter((r) => !r.hidden && !r.apparatus)
		.sort((a, b) => a.orderIndex - b.orderIndex)
		.flatMap((r) =>
			ownBlocks(r, r.bodyJson ?? null)
				.filter((n) => n.type !== 'blockRef' && typeof n.attrs?.blockId === 'string')
				.map((node) => ({ node, address: r.address, title: r.title })),
		)
}

/** The document's own blocks whose words hold every word of `query`: at most 30, in order. */
export async function blockChoices(
	lc: Lifecycle,
	input: { documentId: string; query: string; userId: string },
): Promise<BlockChoice[]> {
	const words = normalWords(input.query).split(' ').filter(Boolean)
	const out: BlockChoice[] = []
	for (const { node, address, title } of await ownOf(lc, input.documentId, input.userId)) {
		const text = textsOf(node).join(' ')
		if (!text.trim()) continue
		const normal = normalWords(text)
		if (!words.every((w) => normal.includes(w))) continue
		out.push({ blockId: String(node.attrs?.blockId), address, title, words: text.slice(0, 160) })
		if (out.length >= 30) break
	}
	return out
}

/** One of the document's own blocks by id, as a reference shows it; null when it is gone. */
export async function shownBlock(
	lc: Lifecycle,
	input: { documentId: string; blockId: string; userId: string },
): Promise<BlockTarget | null> {
	const found = (await ownOf(lc, input.documentId, input.userId)).find(
		(b) => b.node.attrs?.blockId === input.blockId,
	)
	return found ?? null
}
