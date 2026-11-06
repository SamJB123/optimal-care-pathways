/**
 * The review diff (decision 96, 112): a section's draft body annotated against its
 * PUBLISHED body as ONE body — insertions carry the `insertion` mark, deleted text is
 * put back where it was under the `deletion` mark — so the Solid renderer paints it
 * like any other body and a reviewer reads the change in place. Where who made a change is
 * known (a pathway's section shared with core, L-4: change-authors.ts), each mark carries
 * it, by the block the change sits in.
 *
 * prosemirror-changeset does the work: the old document's blocks between the first and the
 * last that differ are replaced by the new one's in a single step, and the changeset's token
 * diff (nodes by name, text by character) narrows that to the ranges that actually differ;
 * `simplifyChanges` widens mixed edits to word boundaries so a reviewer never reads half a
 * word struck through.
 * Block ids are kept on both sides (the diff reads node names, never attributes) so a
 * change can be traced to its block; whether anything changed is judged on content alone.
 */

import type { Node as PmNode } from '@prosekit/pm/model'
import { ReplaceStep, Transform } from '@prosekit/pm/transform'
import { ChangeSet, simplifyChanges } from 'prosemirror-changeset'
import {
	type ChangeAuthor,
	contentSchema,
	emptyBody,
	type JsonNode,
	jsonOf,
	parseBody,
	withoutIdentity,
} from './schema.ts'

export interface AnnotatedBody {
	body: JsonNode
	/** Characters inserted and deleted, for the section's change chip. */
	inserted: number
	deleted: number
	changed: boolean
}

/** Who made the change at a position: the author of the nearest block around it that has
 *  one; null where none is known. */
function authorAt(
	doc: PmNode,
	pos: number,
	authorOf: (blockId: string) => ChangeAuthor | null,
): ChangeAuthor | null {
	const $pos = doc.resolve(pos)
	for (let depth = $pos.depth; depth > 0; depth--) {
		const id = $pos.node(depth).attrs.blockId
		if (typeof id === 'string') {
			const by = authorOf(id)
			if (by) return by
		}
	}
	return null
}

/** The draft body with its changes against `published` marked. A body never published
 *  is wholly an insertion. `authorOf` names who changed a block, by its id, where known. */
export function annotateChanges(
	published: JsonNode | null,
	draft: JsonNode | null,
	authorOf: (blockId: string) => ChangeAuthor | null = () => null,
): AnnotatedBody {
	const oldDoc = parseBody(published ?? emptyBody())
	const newDoc = parseBody(draft ?? emptyBody())
	// Compared as content: a block's identity and provenance are never a change (F-1).
	if (
		parseBody(withoutIdentity(published ?? emptyBody())).eq(
			parseBody(withoutIdentity(draft ?? emptyBody())),
		)
	)
		return { body: jsonOf(newDoc), inserted: 0, deleted: 0, changed: false }

	// The blocks that read the same at either end are no change: the diff is of what lies
	// between. The change set refuses a diff past 2,500 tokens and calls the whole range
	// replaced, so without this a small change to a long section reads as all of it.
	const a = oldDoc.content
	const b = newDoc.content
	const same = (x: PmNode, y: PmNode) =>
		JSON.stringify(withoutIdentity(jsonOf(x))) === JSON.stringify(withoutIdentity(jsonOf(y)))
	let head = 0
	while (head < a.childCount && head < b.childCount && same(a.child(head), b.child(head))) head++
	let tail = 0
	while (
		tail < a.childCount - head &&
		tail < b.childCount - head &&
		same(a.child(a.childCount - 1 - tail), b.child(b.childCount - 1 - tail))
	)
		tail++
	const at = (fragment: typeof a, index: number) => {
		let pos = 0
		for (let k = 0; k < index; k++) pos += fragment.child(k).nodeSize
		return pos
	}
	const step = new ReplaceStep(
		at(a, head),
		at(a, a.childCount - tail),
		newDoc.slice(at(b, head), at(b, b.childCount - tail)),
	)
	const changes = simplifyChanges(
		ChangeSet.create(oldDoc).addSteps(newDoc, [step.getMap()], 0).changes,
		newDoc,
	)
	const insertion = contentSchema.marks.insertion
	const deletion = contentSchema.marks.deletion
	if (!insertion || !deletion) throw new Error('[diff] the content schema lacks the review marks')

	const tr = new Transform(newDoc)
	let inserted = 0
	let deleted = 0
	// Latest change first, so the positions of earlier ones stay valid as text is put back.
	for (const change of [...changes].reverse()) {
		inserted += change.toB - change.fromB
		// Marked block by block, each with its block's author.
		if (change.toB > change.fromB)
			tr.doc.nodesBetween(change.fromB, change.toB, (node, pos) => {
				if (!node.isTextblock) return true
				const from = Math.max(change.fromB, pos + 1)
				const to = Math.min(change.toB, pos + node.nodeSize - 1)
				if (to > from)
					tr.addMark(from, to, insertion.create({ by: authorAt(tr.doc, from, authorOf) }))
				return false
			})
		// What was removed, block by block as the published body had it, each piece with its
		// block's author.
		const pieces: { text: string; by: ChangeAuthor | null }[] = []
		if (change.toA > change.fromA)
			oldDoc.nodesBetween(change.fromA, change.toA, (node, pos) => {
				if (!node.isTextblock) return true
				const from = Math.max(change.fromA, pos + 1)
				const to = Math.min(change.toA, pos + node.nodeSize - 1)
				const text = to > from ? oldDoc.textBetween(from, to, '\n', ' ').trim() : ''
				if (text.length > 0) pieces.push({ text, by: authorAt(oldDoc, from, authorOf) })
				return false
			})
		if (pieces.length === 0) continue
		let at = change.fromB
		const inText = tr.doc.resolve(at).parent.isTextblock
		for (const [index, piece] of pieces.entries()) {
			deleted += piece.text.length
			// Pieces put back inside a sentence run on, a space between; between blocks each is
			// a struck paragraph of its own.
			const words = inText && index < pieces.length - 1 ? `${piece.text} ` : piece.text
			const text = contentSchema.text(words, [deletion.create({ by: piece.by })])
			if (inText) {
				tr.insert(at, text)
				at += text.nodeSize
			} else {
				const paragraph = contentSchema.nodes.paragraph?.create(null, text)
				if (!paragraph) continue
				tr.insert(at, paragraph)
				at += paragraph.nodeSize
			}
		}
	}
	return { body: jsonOf(tr.doc), inserted, deleted, changed: true }
}

/** A stable hash of a body's JSON, for pinning what a review saw (decision 119). */
export async function bodyHash(body: JsonNode | null): Promise<string> {
	// Content only: a block's identity and provenance are nothing a reader sees (F-1).
	const bytes = new TextEncoder().encode(JSON.stringify(withoutIdentity(body ?? emptyBody())))
	const digest = await crypto.subtle.digest('SHA-256', bytes)
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
