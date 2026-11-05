/**
 * Who changed what in a pathway's section shared with core (L-4). The section reads as
 * core's body with the pathway's layers over it (decision 161), so a change since the
 * pathway last published is core's, the pathway's, or both, block by block — and the
 * record says which exactly, with nothing inferred from the words:
 *   - the PATHWAY's changes are its layers then against now: a core block left out or
 *     restored, an own copy or a fill taken, changed or returned to core, a block of its own
 *     added, changed or removed;
 *   - CORE's changes are core's words then against now, for the blocks the pathway reads as
 *     core's (not inside a block it leaves out or holds its own copy of): a block core
 *     changed, added or removed.
 * "Then" is the edition the pathway last published: its layers as frozen with it
 * (`version_sections.layers_json`) over the core version it was resolved against
 * (`versions.core_version_id`). Before a first edition there is no "then": every core block
 * the section reads is core's, and everything in its layers is the pathway's.
 *
 * Pure: bodies and layers in, the changes and each changed block's author out, by block id,
 * which is what the review diff colours its marks by (diff.ts).
 */

import { walkNodes } from './derived.ts'
import { type Layers, sameWords, wordsOf } from './layers.ts'
import { type ChangeAuthor, contentSchema, type JsonNode } from './schema.ts'

export type ChangeKind =
	| 'changed'
	| 'added'
	| 'removed'
	| 'left out'
	| 'restored'
	| 'own copy'
	| 'filled'
	| 'back to core'

export interface AuthoredChange {
	by: ChangeAuthor
	kind: ChangeKind
	/** The block it is about; null for the whole section (a section the pathway held as its
	 *  own copy when it last published, read as core's again now). */
	blockId: string | null
	/** Its words before and after, as one line each; '' where there were none. */
	was: string
	now: string
}

export interface SectionAuthors {
	changes: AuthoredChange[]
	/** Every block a change touched, by id, and who made it. */
	byBlock: Record<string, ChangeAuthor>
}

/** One side of the comparison: core's body and the pathway's layers over it. */
export interface LayeredSide {
	core: JsonNode | null
	layers: Layers
}

const idOf = (node: JsonNode | null | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

const isTextblock = (node: JsonNode): boolean => !!contentSchema.nodes[node.type]?.isTextblock

/** Every block of a body by id. */
function blocksOf(body: JsonNode | null): Map<string, JsonNode> {
	const out = new Map<string, JsonNode>()
	if (body)
		walkNodes(body, (n) => {
			const id = idOf(n)
			if (id) out.set(id, n)
		})
	return out
}

/** Core's blocks the pathway reads as core's: its identified textblocks and leaf blocks,
 *  not inside a block it leaves out or holds its own copy of. */
function referenced(core: JsonNode | null, layers: Layers): Map<string, JsonNode> {
	const out = new Map<string, JsonNode>()
	if (!core) return out
	const theirs = new Set([...layers.omitted, ...layers.copies.map((c) => c.of)])
	const visit = (node: JsonNode) => {
		const id = idOf(node)
		if (id && theirs.has(id)) return
		if (id && (isTextblock(node) || !node.content)) {
			out.set(id, node)
			return
		}
		for (const child of node.content ?? []) visit(child)
	}
	visit(core)
	return out
}

/** The inserted blocks of some layers, by id. */
function insertedOf(layers: Layers): Map<string, JsonNode> {
	const out = new Map<string, JsonNode>()
	for (const insert of layers.inserts)
		for (const node of insert.nodes) {
			const id = idOf(node)
			if (id) out.set(id, node)
		}
	return out
}

export function changeAuthors(input: {
	/** The section as the pathway last published it; null before its first edition;
	 *  'own' when it was the pathway's own copy of the whole section then. */
	published: LayeredSide | 'own' | null
	now: LayeredSide
	/** The pathway's subject, which fills core's subject placeholder in both. */
	subject: string
}): SectionAuthors {
	const { published: then, now, subject } = input
	const changes: AuthoredChange[] = []
	const byBlock: Record<string, ChangeAuthor> = {}
	/** A subtree's blocks to its author; what the pathway did wins over what core did. */
	const mark = (node: JsonNode | null | undefined, by: ChangeAuthor) => {
		if (node)
			walkNodes(node, (n) => {
				const id = idOf(n)
				if (id && byBlock[id] !== 'pathway') byBlock[id] = by
			})
	}
	const add = (
		by: ChangeAuthor,
		kind: ChangeKind,
		blockId: string | null,
		was: JsonNode | null | undefined,
		is: JsonNode | null | undefined,
	) => changes.push({ by, kind, blockId, was: wordsOf(was ?? null), now: wordsOf(is ?? null) })
	const coreNow = blocksOf(now.core)
	const refNow = referenced(now.core, now.layers)

	if (then === 'own') {
		// The whole section was the pathway's own copy; it reads as core's again: the pathway
		// returned it, and everything in it now is that act.
		add('pathway', 'back to core', null, null, null)
		if (now.core) mark(now.core, 'pathway')
		for (const insert of now.layers.inserts) for (const n of insert.nodes) mark(n, 'pathway')
		for (const copy of now.layers.copies) mark(copy.node, 'pathway')
		return { changes, byBlock }
	}

	if (then === null) {
		// A first edition: core's words are core's, the layers the pathway's.
		for (const node of refNow.values()) mark(node, 'core')
		for (const id of now.layers.omitted) {
			const node = coreNow.get(id)
			add('pathway', 'left out', id, node, null)
			mark(node, 'pathway')
		}
		for (const copy of now.layers.copies) {
			add(
				'pathway',
				copy.kind === 'fill' ? 'filled' : 'own copy',
				copy.of,
				coreNow.get(copy.of),
				copy.node,
			)
			mark(copy.node, 'pathway')
		}
		for (const insert of now.layers.inserts)
			for (const node of insert.nodes) {
				add('pathway', 'added', idOf(node), null, node)
				mark(node, 'pathway')
			}
		return { changes, byBlock }
	}

	const coreThen = blocksOf(then.core)

	// The pathway: its layers then against now.
	const omittedThen = new Set(then.layers.omitted)
	const omittedNow = new Set(now.layers.omitted)
	for (const id of omittedNow)
		if (!omittedThen.has(id)) {
			const node = coreNow.get(id) ?? coreThen.get(id)
			add('pathway', 'left out', id, node, null)
			mark(node, 'pathway')
			mark(coreThen.get(id), 'pathway')
		}
	for (const id of omittedThen) {
		const node = coreNow.get(id)
		// A block left out that core has since removed reads the same: nothing to say.
		if (omittedNow.has(id) || !node) continue
		add('pathway', 'restored', id, null, node)
		mark(node, 'pathway')
	}
	const copiesThen = new Map(then.layers.copies.map((c) => [c.of, c]))
	const copiesNow = new Map(now.layers.copies.map((c) => [c.of, c]))
	for (const [of, copy] of copiesNow) {
		const before = copiesThen.get(of)
		if (!before) {
			add(
				'pathway',
				copy.kind === 'fill' ? 'filled' : 'own copy',
				of,
				coreThen.get(of) ?? coreNow.get(of),
				copy.node,
			)
			mark(copy.node, 'pathway')
			mark(coreThen.get(of), 'pathway')
		} else if (!sameWords(before.node, copy.node, subject)) {
			add('pathway', 'changed', of, before.node, copy.node)
			mark(copy.node, 'pathway')
			mark(before.node, 'pathway')
		}
	}
	for (const [of, copy] of copiesThen)
		if (!copiesNow.has(of)) {
			const core = coreNow.get(of)
			add('pathway', 'back to core', of, copy.node, core)
			mark(core, 'pathway')
			mark(copy.node, 'pathway')
		}
	const insertedThen = insertedOf(then.layers)
	const insertedNow = insertedOf(now.layers)
	for (const [id, node] of insertedNow) {
		const before = insertedThen.get(id)
		if (!before) {
			add('pathway', 'added', id, null, node)
			mark(node, 'pathway')
		} else if (!sameWords(before, node, subject)) {
			add('pathway', 'changed', id, before, node)
			mark(node, 'pathway')
			mark(before, 'pathway')
		}
	}
	for (const [id, node] of insertedThen)
		if (!insertedNow.has(id)) {
			add('pathway', 'removed', id, node, null)
			mark(node, 'pathway')
		}

	// Core: its words then against now, where the pathway reads them as core's.
	const refThen = referenced(then.core, then.layers)
	for (const [id, node] of refNow) {
		const before = refThen.get(id)
		if (before) {
			if (!sameWords(before, node, subject)) {
				add('core', 'changed', id, before, node)
				mark(node, 'core')
				mark(before, 'core')
			}
		} else if (!coreThen.has(id)) {
			add('core', 'added', id, null, node)
			mark(node, 'core')
		}
		// Otherwise the pathway left it out or held its own copy then, and reads it as core's
		// now: the pathway's act, said above.
	}
	for (const [id, node] of refThen)
		if (!refNow.has(id) && !coreNow.has(id)) {
			add('core', 'removed', id, node, null)
			mark(node, 'core')
		}
	return { changes, byBlock }
}
