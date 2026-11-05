/**
 * Re-importing a newer Word redraft over a pathway's draft (I-1, I-2): what the newer draft
 * moves, and what the re-import may write. Pure: the current rows in, the plan out
 * (scripts/reimport-redraft.ts reads the database and writes the SQL).
 *
 * A row the last import wrote and nobody has touched since (its clock is still the import's:
 * every edit in the CMS moves it) takes the newer draft. A row the team has worked on keeps
 * the team's work, and the report says when the newer draft changed it too, so nothing of
 * either is lost unseen. A section new in the draft is added; one the draft no longer has is
 * hidden, flagged, as the first import hides a dropped template section.
 */

import { type Layers, parseLayers, sameWords, wordsOf } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'

/** A section as the re-import compares it. */
export interface ReimportSection {
	id: string
	address: string
	title: string | null
	hidden: boolean
	layersJson: unknown
	bodyJson: JsonNode | null
	/** The row's clock: the last import's stamp, or later where the CMS changed it. */
	updatedAt: number | null
}

/** One block the newer draft moves within a section. */
export interface BlockMove {
	kind:
		| 'left out'
		| 'brought back'
		| 'copy taken'
		| 'copy changed'
		| 'copy returned'
		| 'added'
		| 'changed'
		| 'removed'
		/** A core container the newer draft lays out in other rows (`Layers.sources`). */
		| 'laid out'
		/** A core container the newer draft removes, or brings back, keeping what it held
		 *  (`Layers.unwrapped`). */
		| 'frame removed'
		| 'frame restored'
	blockId: string
	words: string
}

export interface SectionMove {
	id: string
	address: string
	title: string | null
	/** What happens to the row: the newer draft's, kept as the team left it, new, or hidden. */
	action: 'updated' | 'kept' | 'added' | 'hidden' | 'shown'
	blocks: BlockMove[]
	/** For a kept row: the newer draft changed it too, so the team decides. */
	conflict?: true
}

export interface ReimportReport {
	sections: SectionMove[]
	/** Rows the newer draft does not change. */
	unchanged: number
	comments: { added: string[]; removed: string[]; resolved: string[] }
	references: { added: string[]; removed: string[] }
}

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

/** What one section's layers moved, from before to after: by block id, never by position. */
export function layerMoves(before: Layers, after: Layers, subject: string): BlockMove[] {
	const moves: BlockMove[] = []
	const was = new Set(before.omitted)
	const is = new Set(after.omitted)
	for (const id of is) if (!was.has(id)) moves.push({ kind: 'left out', blockId: id, words: '' })
	for (const id of was)
		if (!is.has(id)) moves.push({ kind: 'brought back', blockId: id, words: '' })
	const copiesBefore = new Map(before.copies.map((c) => [c.of, c]))
	const copiesAfter = new Map(after.copies.map((c) => [c.of, c]))
	for (const [of, copy] of copiesAfter) {
		const prior = copiesBefore.get(of)
		if (!prior) moves.push({ kind: 'copy taken', blockId: of, words: wordsOf(copy.node) })
		else if (!sameWords(prior.node, copy.node, subject))
			moves.push({ kind: 'copy changed', blockId: of, words: wordsOf(copy.node) })
	}
	for (const [of, copy] of copiesBefore)
		if (!copiesAfter.has(of))
			moves.push({ kind: 'copy returned', blockId: of, words: wordsOf(copy.node) })
	const blocksOf = (layers: Layers) =>
		new Map(
			layers.inserts.flatMap((i) =>
				i.nodes.flatMap((n) => {
					const id = idOf(n)
					return id ? [[id, n] as const] : []
				}),
			),
		)
	const insertedBefore = blocksOf(before)
	const insertedAfter = blocksOf(after)
	for (const [id, node] of insertedAfter) {
		const prior = insertedBefore.get(id)
		if (!prior) moves.push({ kind: 'added', blockId: id, words: wordsOf(node) })
		else if (!sameWords(prior, node, subject))
			moves.push({ kind: 'changed', blockId: id, words: wordsOf(node) })
	}
	for (const [id, node] of insertedBefore)
		if (!insertedAfter.has(id)) moves.push({ kind: 'removed', blockId: id, words: wordsOf(node) })
	for (const id of new Set([
		...Object.keys(before.sources ?? {}),
		...Object.keys(after.sources ?? {}),
	]))
		if (before.sources?.[id] !== after.sources?.[id])
			moves.push({ kind: 'laid out', blockId: id, words: after.sources?.[id] ?? '' })
	const framesBefore = new Set(before.unwrapped ?? [])
	const framesAfter = new Set(after.unwrapped ?? [])
	for (const id of framesAfter)
		if (!framesBefore.has(id)) moves.push({ kind: 'frame removed', blockId: id, words: '' })
	for (const id of framesBefore)
		if (!framesAfter.has(id)) moves.push({ kind: 'frame restored', blockId: id, words: '' })
	return moves
}

/** The moves within a section whose own body (one the pathway added) changed. */
function bodyMoves(before: JsonNode | null, after: JsonNode | null, subject: string): BlockMove[] {
	const top = (body: JsonNode | null) =>
		new Map(
			(body?.content ?? []).flatMap((n) => {
				const id = idOf(n)
				return id ? [[id, n] as const] : []
			}),
		)
	const was = top(before)
	const is = top(after)
	const moves: BlockMove[] = []
	for (const [id, node] of is) {
		const prior = was.get(id)
		if (!prior) moves.push({ kind: 'added', blockId: id, words: wordsOf(node) })
		else if (!sameWords(prior, node, subject))
			moves.push({ kind: 'changed', blockId: id, words: wordsOf(node) })
	}
	for (const [id, node] of was)
		if (!is.has(id)) moves.push({ kind: 'removed', blockId: id, words: wordsOf(node) })
	return moves
}

/**
 * The plan for a re-import: each section's action and moves, against the rows as they stand.
 * `importedAt`: the clock the last import stamped its rows with.
 */
export function reimportPlan(input: {
	current: readonly ReimportSection[]
	next: readonly ReimportSection[]
	importedAt: number
	subject: string
	comments: { current: readonly CommentState[]; next: readonly CommentState[] }
	references: { current: readonly string[]; next: readonly string[] }
}): ReimportReport {
	const { current, next, importedAt, subject } = input
	const byId = new Map(current.map((s) => [s.id, s]))
	const nextIds = new Set(next.map((s) => s.id))
	const sections: SectionMove[] = []
	let unchanged = 0
	for (const s of next) {
		const now = byId.get(s.id)
		if (!now) {
			sections.push({ id: s.id, address: s.address, title: s.title, action: 'added', blocks: [] })
			continue
		}
		const blocks = [
			...layerMoves(parseLayers(now.layersJson), parseLayers(s.layersJson), subject),
			...bodyMoves(now.bodyJson, s.bodyJson, subject),
		]
		const hiddenMoved = now.hidden !== s.hidden
		if (blocks.length === 0 && !hiddenMoved) {
			unchanged++
			continue
		}
		const untouched = (now.updatedAt ?? 0) <= importedAt
		if (!untouched) {
			sections.push({
				id: s.id,
				address: s.address,
				title: s.title,
				action: 'kept',
				blocks,
				conflict: true,
			})
			continue
		}
		sections.push({
			id: s.id,
			address: s.address,
			title: s.title,
			action: hiddenMoved ? (s.hidden ? 'hidden' : 'shown') : 'updated',
			blocks,
		})
	}
	// A section the draft holds that the newer import does not make (one a redraft dropped
	// is made hidden by the import itself): one the team added stays.
	for (const s of current)
		if (!nextIds.has(s.id) && (s.updatedAt ?? 0) <= importedAt && !s.hidden)
			sections.push({ id: s.id, address: s.address, title: s.title, action: 'hidden', blocks: [] })
	const keyed = (list: readonly CommentState[]) => new Map(list.map((c) => [c.key, c]))
	const before = keyed(input.comments.current)
	const after = keyed(input.comments.next)
	const refsBefore = new Set(input.references.current)
	const refsAfter = new Set(input.references.next)
	return {
		sections,
		unchanged,
		comments: {
			added: [...after.keys()].filter((k) => !before.has(k)),
			removed: [...before.keys()].filter((k) => !after.has(k)),
			resolved: [...after.values()]
				.filter((c) => c.resolved && before.get(c.key)?.resolved === false)
				.map((c) => c.key),
		},
		references: {
			added: [...refsAfter].filter((r) => !refsBefore.has(r)),
			removed: [...refsBefore].filter((r) => !refsAfter.has(r)),
		},
	}
}

/** An imported comment as the re-import compares it: by its Word id, resolved or not. */
export interface CommentState {
	key: string
	resolved: boolean
}
