/**
 * A population pathway's words to readers on the core blocks it leaves out or words its own
 * way (P-3): the layered reading shows them on that block ("Not relevant for older people:
 * …"). Kept in the section's layers (`forReaders`), by the core block's id, beside the
 * omission or the copy itself; they print nowhere in the pathway's own reading.
 */

import { eq } from 'drizzle-orm'
import { walkNodes } from '#/content/derived.ts'
import { type Layers, parseLayers } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import { publishSectionRows } from '#/lib/live-publish.ts'
import { restingBodiesOf } from '#/server/bodies.ts'
import { documentOf, foldRoom, type Lifecycle, refuse, requireRole } from '#/server/lifecycle.ts'
import { textsOf } from './sentences.ts'

export interface ReaderNote {
	blockId: string
	kind: 'left out' | 'own copy'
	/** Core's words, to know the block by. */
	words: string
	note: string | null
}

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

async function sectionAndCore(lc: Lifecycle, sectionId: string) {
	const row = (
		await lc.d.select().from(schema.sections).where(eq(schema.sections.id, sectionId)).limit(1)
	)[0]
	if (!row) refuse('Section not found.')
	return { row, core: (await restingBodiesOf(lc.d, [row]))[row.id]?.core ?? null }
}

/** The core blocks a section leaves out or holds its own copy of, each with its note. */
export async function readerNotes(
	lc: Lifecycle,
	input: { sectionId: string; userId: string },
): Promise<ReaderNote[]> {
	const { row, core } = await sectionAndCore(lc, input.sectionId)
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'viewer', 'read this section')
	const layers = parseLayers(row.layersJson)
	const coreNodes = new Map<string, JsonNode>()
	if (core)
		walkNodes(core, (n) => {
			const id = idOf(n)
			if (id) coreNodes.set(id, n)
		})
	const wordsOf = (node: JsonNode | null | undefined) =>
		node ? textsOf(node).join(' ').slice(0, 200) : ''
	return [
		...layers.omitted.map((id) => ({
			blockId: id,
			kind: 'left out' as const,
			words: wordsOf(coreNodes.get(id)),
			note: layers.forReaders?.[id] ?? null,
		})),
		...layers.copies.map((c) => ({
			blockId: c.of,
			kind: 'own copy' as const,
			words: wordsOf(c.base ?? coreNodes.get(c.of)),
			note: layers.forReaders?.[c.of] ?? null,
		})),
	].filter((n) => n.words !== '')
}

/** A note set, or cleared (empty), on a block the section leaves out or copies. */
export async function setReaderNote(
	lc: Lifecycle,
	input: { sectionId: string; blockId: string; text: string; userId: string },
): Promise<void> {
	const { row } = await sectionAndCore(lc, input.sectionId)
	const document = await documentOf(lc, row.documentId)
	await requireRole(lc, input.userId, document, 'member', 'write to readers')
	// What the room holds live is folded first, so the note joins the layers as they stand.
	await foldRoom(lc, document.id)
	const current = (
		await lc.d.select().from(schema.sections).where(eq(schema.sections.id, row.id)).limit(1)
	)[0]
	const layers: Layers = parseLayers(current?.layersJson ?? row.layersJson)
	const qualified =
		layers.omitted.includes(input.blockId) || layers.copies.some((c) => c.of === input.blockId)
	if (!qualified) refuse('That block is not one this section leaves out or words its own way.')
	const forReaders = { ...(layers.forReaders ?? {}) }
	const text = input.text.trim()
	if (text) forReaders[input.blockId] = text
	else delete forReaders[input.blockId]
	const { forReaders: _old, ...rest } = layers
	const updated = await lc.d
		.update(schema.sections)
		.set({
			layersJson: Object.keys(forReaders).length > 0 ? { ...rest, forReaders } : rest,
			updatedAt: new Date(),
			updatedBy: input.userId,
		})
		.where(eq(schema.sections.id, row.id))
		.returning()
	void publishSectionRows(document.id, updated)
}
