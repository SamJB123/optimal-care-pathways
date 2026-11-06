/**
 * Block layering in the editor (decisions 161–164, 179; L-2). A pathway's shared section
 * opens as core's body with the pathway's layers over it, each block marked with its layer
 * (content/layers.ts). Here:
 *
 *   - THE LOCK: in shared core content, core's words cannot be typed over, deleted, split or
 *     reformatted. A core container still takes the pathway's own blocks between its blocks
 *     (an insert, 163). A block left out is locked with everything in it until restored.
 *   - FILLS: a core block holding a slot (a placeholder that is not the subject's), or
 *     standing in a developer box, is the pathway's to write: typing in it is allowed, and
 *     the block becomes the pathway's fill of it (179). In a section the template hands the
 *     pathway to write (`scaffold`, decision 186) every core block is: the template's words
 *     there are a starting point, and what the pathway types is its own.
 *   - THE MOVES: leave a core block out (and restore it), take an own copy of it (162),
 *     return a copy or fill to core's words, and add a block of the pathway's own after it.
 *
 * Changes that arrive from the shared document (another drafter, a re-hydration) are never
 * refused: the lock guards this editor's own hands only.
 */

import { definePlugin } from '@prosekit/core'
import type { Node as PmNode, Schema } from '@prosekit/pm/model'
import {
	type EditorState,
	NodeSelection,
	Plugin,
	TextSelection,
	type Transaction,
} from '@prosekit/pm/state'
import { isSubjectPlaceholder } from '#/content/publish.ts'
import type { JsonNode, Layer } from '#/content/schema.ts'

/** Set on the transactions the moves make: they change layers, which the lock allows. */
export const LAYERING_META = 'ocp-layering'

/** y-prosemirror's sync plugin key: a change from the shared document. */
const Y_SYNC = 'y-sync$'

const layerOf = (node: PmNode): Layer | null => (node.attrs.layer as Layer | null) ?? null
const idOf = (node: PmNode): string | null =>
	typeof node.attrs.blockId === 'string' ? node.attrs.blockId : null

/** Whether a block holds a placeholder that is not the subject's. */
function holdsSlot(node: PmNode): boolean {
	let found = false
	node.descendants((n) => {
		if (found) return false
		if (!n.isText) return true
		const mark = n.marks.find((m) => m.type.name === 'placeholder')
		if (!mark) return false
		const label = typeof mark.attrs.label === 'string' ? mark.attrs.label : (n.text ?? '')
		if (!isSubjectPlaceholder(label) && !isSubjectPlaceholder(n.text ?? '')) found = true
		return false
	})
	return found
}

const isDeveloperBox = (node: PmNode): boolean =>
	node.type.name === 'box' && node.attrs.kind === 'developer'

/** A block's own attributes, as the lock compares them. */
const ownAttrs = (node: PmNode): string => JSON.stringify(node.attrs)

/**
 * What must not change, by block id: a locked block's own attributes and, for a textblock,
 * its words; for a container, which core blocks it holds, in order (the pathway's own blocks
 * among them aside). `present`: every core block that must still be there, the fillable
 * ones included (leaving a block out is a move, never a deletion). In a scaffold every core
 * textblock is fillable.
 */
function lockedState(
	doc: PmNode,
	scaffold: boolean,
): { signatures: Map<string, string>; present: Set<string> } {
	const signatures = new Map<string, string>()
	const present = new Set<string>()
	const visit = (node: PmNode, omittedAbove: boolean, developerAbove: boolean) => {
		node.forEach((child) => {
			const id = idOf(child)
			const layer = layerOf(child)
			const leftOut = omittedAbove || layer === 'omitted'
			const coreHere = layer === 'core' || layer === 'omitted'
			const developer = developerAbove || (coreHere && isDeveloperBox(child))
			if (id && (coreHere || omittedAbove)) {
				present.add(id)
				const fillable =
					layer === 'core' &&
					!leftOut &&
					child.isTextblock &&
					(scaffold || developerAbove || holdsSlot(child))
				if (!fillable) signatures.set(id, signatureOf(child, leftOut))
			}
			if (!child.isTextblock && (coreHere || omittedAbove)) visit(child, leftOut, developer)
		})
	}
	visit(doc, false, false)
	return { signatures, present }
}

function signatureOf(node: PmNode, leftOut: boolean): string {
	if (node.isTextblock || node.isLeaf)
		return JSON.stringify([node.type.name, ownAttrs(node), node.content.toJSON()])
	const held: string[] = []
	node.forEach((child) => {
		const layer = layerOf(child)
		// Inside a block left out, everything is held; elsewhere only core's own blocks are.
		if (leftOut || layer !== null) held.push(idOf(child) ?? child.type.name)
	})
	return JSON.stringify([node.type.name, ownAttrs(node), held])
}

/** Whether a transaction leaves every locked block as it was. */
function keepsCore(before: PmNode, after: PmNode, scaffold: boolean): boolean {
	const was = lockedState(before, scaffold)
	if (was.signatures.size === 0 && was.present.size === 0) return true
	const now = lockedState(after, scaffold)
	for (const id of was.present) if (!now.present.has(id)) return false
	for (const [id, signature] of was.signatures)
		if (now.signatures.get(id) !== signature) return false
	return true
}

/** The fillable core blocks whose words a transaction changed: they become fills. */
function newlyFilled(before: PmNode, after: PmNode): number[] {
	const wordsBefore = new Map<string, string>()
	before.descendants((n) => {
		const id = idOf(n)
		if (id && layerOf(n) === 'core' && n.isTextblock)
			wordsBefore.set(id, JSON.stringify(n.content.toJSON()))
		return true
	})
	const out: number[] = []
	after.descendants((n, pos) => {
		const id = idOf(n)
		if (id && layerOf(n) === 'core' && n.isTextblock) {
			const was = wordsBefore.get(id)
			if (was !== undefined && was !== JSON.stringify(n.content.toJSON())) out.push(pos)
		}
		return true
	})
	return out
}

/** `scaffold`: the section is the pathway's to write (decision 186), not shared core content. */
export interface CoreLockOptions {
	scaffold?: boolean
}

export function defineCoreLock(options: CoreLockOptions = {}) {
	return definePlugin(coreLockPlugin(options))
}

/** The lock as a ProseMirror plugin (what `defineCoreLock` adds to the editor). */
export function coreLockPlugin({ scaffold = false }: CoreLockOptions = {}): Plugin {
	return new Plugin({
		filterTransaction(tr: Transaction, state: EditorState) {
			if (!tr.docChanged || tr.getMeta(LAYERING_META) || tr.getMeta(Y_SYNC)) return true
			return keepsCore(state.doc, tr.doc, scaffold)
		},
		appendTransaction(transactions, oldState, newState) {
			const own = transactions.some(
				(tr) => tr.docChanged && !tr.getMeta(Y_SYNC) && !tr.getMeta(LAYERING_META),
			)
			if (!own) return null
			const filled = newlyFilled(oldState.doc, newState.doc)
			if (filled.length === 0) return null
			const tr = newState.tr.setMeta(LAYERING_META, true)
			for (const pos of filled) {
				const node = tr.doc.nodeAt(pos)
				if (node) tr.setNodeMarkup(pos, undefined, { ...node.attrs, layer: 'fill' })
			}
			return tr
		},
	})
}

// ---------------------------------------------------------------------------
// The moves
// ---------------------------------------------------------------------------

/** The block the moves act on: the innermost block with a layer around the caret, or the
 *  innermost one of the pathway's own (for "add after"). */
export interface MoveTarget {
	pos: number
	node: PmNode
	layer: Layer | null
}

export function moveTarget(state: EditorState): MoveTarget | null {
	// A block selected whole (an atom such as the derived snapshot, clicked): that block.
	const selected = state.selection instanceof NodeSelection ? state.selection.node : null
	if (selected && idOf(selected) && layerOf(selected) !== null)
		return { pos: state.selection.from, node: selected, layer: layerOf(selected) }
	const { $from } = state.selection
	let own: MoveTarget | null = null
	for (let depth = $from.depth; depth > 0; depth--) {
		const node = $from.node(depth)
		if (!idOf(node)) continue
		const layer = layerOf(node)
		// A block left out answers for everything inside it.
		for (let up = depth - 1; up > 0; up--)
			if (layerOf($from.node(up)) === 'omitted')
				return { pos: $from.before(up), node: $from.node(up), layer: 'omitted' }
		if (layer !== null) {
			// The unit a drafter means: an item rather than its only paragraph, a row rather
			// than one of its cells, while the block above is core's too.
			let at = depth
			while (at > 1) {
				const here = $from.node(at)
				const above = $from.node(at - 1)
				const unit =
					above.childCount === 1 ||
					here.type.name === 'tableCell' ||
					here.type.name === 'tableHeaderCell'
				if (!unit || !idOf(above) || layerOf(above) !== layer) break
				at--
			}
			return { pos: $from.before(at), node: $from.node(at), layer }
		}
		own ??= { pos: $from.before(depth), node, layer: null }
	}
	return own
}

/** Whether the section is laid over core at all (its body carries layers). */
export function isLayered(doc: PmNode): boolean {
	let found = false
	doc.descendants((n) => {
		if (found) return false
		if (layerOf(n) !== null) found = true
		return !found
	})
	return found
}

/** A block, and every block inside it, given a layer (`null`: the pathway's own). */
function relayered(tr: Transaction, pos: number, top: Layer | null, inside: Layer | null): void {
	const node = tr.doc.nodeAt(pos)
	if (!node) return
	tr.setNodeMarkup(pos, undefined, { ...node.attrs, layer: top })
	node.descendants((child, offset) => {
		if (idOf(child) && layerOf(child) !== inside) {
			const at = pos + 1 + offset
			const current = tr.doc.nodeAt(at)
			if (current) tr.setNodeMarkup(at, undefined, { ...current.attrs, layer: inside })
		}
		return true
	})
}

/** Leave a core block out of this pathway (shown struck until restored). */
export function omit(state: EditorState, target: MoveTarget): Transaction | null {
	if (target.layer !== 'core') return null
	const tr = state.tr.setMeta(LAYERING_META, true)
	tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, layer: 'omitted' })
	return tr
}

/** Bring a block left out back. */
export function restore(state: EditorState, target: MoveTarget): Transaction | null {
	if (target.layer !== 'omitted') return null
	const tr = state.tr.setMeta(LAYERING_META, true)
	tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, layer: 'core' })
	return tr
}

/** Take an own copy of a core block (decision 162): its words become the pathway's to
 *  change, everything in it with them. */
export function takeCopy(state: EditorState, target: MoveTarget): Transaction | null {
	if (target.layer !== 'core') return null
	const tr = state.tr.setMeta(LAYERING_META, true)
	relayered(tr, target.pos, 'copy', null)
	return tr
}

/** Take an own copy of the derived snapshot (Q-5; decision 169): in its place, a table of its
 *  rows as they stand (`table`, made from the document's timeframes), the pathway's to reword
 *  and add rows to, under the snapshot's identity; Return to core puts the derived one back. */
export function takeSnapshotCopy(
	state: EditorState,
	target: MoveTarget,
	table: JsonNode,
): Transaction | null {
	if (target.layer !== 'core' || target.node.type.name !== 'timeframeSnapshot') return null
	const node = state.schema.nodeFromJSON({
		...table,
		attrs: { ...table.attrs, blockId: idOf(target.node), layer: 'copy' },
	})
	const tr = state.tr.setMeta(LAYERING_META, true)
	tr.replaceWith(target.pos, target.pos + target.node.nodeSize, node)
	return tr
}

/** The pathway's copy of the snapshot brought up to date with the step timeframes as they
 *  stand (`fingerprint`): its rows checked against them, it is no longer marked (Q-5). */
export function markSnapshotCurrent(
	state: EditorState,
	target: MoveTarget,
	fingerprint: string,
): Transaction | null {
	if (target.node.type.name !== 'table' || typeof target.node.attrs.snapshot !== 'string')
		return null
	if (target.node.attrs.snapshot === fingerprint) return null
	return state.tr
		.setMeta(LAYERING_META, true)
		.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, snapshot: fingerprint })
}

/** Back to core's words: the copy or fill is replaced by core's block as it is now. */
export function returnToCore(
	state: EditorState,
	target: MoveTarget,
	coreBlock: (id: string) => JsonNode | null,
	schema: Schema,
): Transaction | null {
	if (target.layer !== 'copy' && target.layer !== 'fill') return null
	const id = idOf(target.node)
	const json = id ? coreBlock(id) : null
	if (!json) return null
	const node = schema.nodeFromJSON(json)
	const tr = state.tr.setMeta(LAYERING_META, true)
	tr.replaceWith(target.pos, target.pos + target.node.nodeSize, node)
	return tr
}

/** A block of the pathway's own after this one, of a kind its container takes: a
 *  paragraph where one may stand, else an empty block of the same kind (a row after a row,
 *  an item after an item). */
export function addAfter(state: EditorState, target: MoveTarget): Transaction | null {
	const $pos = state.doc.resolve(target.pos)
	const parent = $pos.parent
	const index = $pos.index()
	const paragraph = state.schema.nodes.paragraph
	const fresh =
		paragraph && parent.canReplaceWith(index + 1, index + 1, paragraph)
			? paragraph.create()
			: target.node.type.createAndFill({ ...stripped(target.node.attrs) })
	if (!fresh) return null
	const at = target.pos + target.node.nodeSize
	const tr = state.tr.insert(at, fresh)
	// The caret goes into the new block, where the drafter writes next.
	return tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)))
}

/** Attributes for a new block made after another: none of its identity or layer. */
function stripped(attrs: Record<string, unknown>): Record<string, unknown> {
	const { blockId: _id, source: _source, layer: _layer, ...rest } = attrs
	return rest
}
