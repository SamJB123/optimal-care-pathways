/**
 * Block layering (decisions 161–164, 179). A pathway's section is core's section with the
 * pathway's LAYERS laid over it, block by block, by the blocks' durable ids (175). No core
 * text is stored in a pathway: the layers hold only what the pathway did.
 *   - OMITTED: core blocks this pathway leaves out (shown struck while drafting).
 *   - COPIES: the pathway's own copy of a core block (162), or its fill of a block that
 *     holds a slot (179). A copy keeps core's block id, and remembers core's block as it was
 *     when copied, so a later core change to it can be shown (164).
 *   - INSERTS: blocks the pathway adds, each run placed after a core block, or at the start
 *     of a core container, by their ids (163). An insert remembers the block it followed.
 *
 * Every core block the layers do not name is a reference: core's current words, so a core
 * change reaches every pathway without anyone touching it.
 *
 * Two directions:
 *   - `overlay(core, layers, mode)`: the section as it reads ('read': what renders and
 *     publishes) or as it is edited ('edit': every block marked with its layer, omitted
 *     blocks kept and marked, so the editor can lock core and offer the moves).
 *   - `layersOf(live, core, previous)`: an edited body back into layers, read from the
 *     layer each block carries. `layersFromFull(full, core, subject)` does the same for a
 *     body made outside the editor (a migration), comparing each block with core's.
 *
 * Every node that holds blocks has an id (schema.ts IDENTIFIED_BLOCKS), the document
 * aside, so a place is always nameable: after a block, or at the start of a container.
 */

import { Fragment } from '@prosekit/pm/model'
import { walkNodes } from './derived.ts'
import { holdsSlot, subjectFiller } from './publish.ts'
import { contentSchema, type JsonNode, type Layer, normalNode, withoutIdentity } from './schema.ts'

/** Where a pathway block sits: after a core block, or at the start of a core container
 *  (`after` null; `parent` null is the section's own top level). */
export interface LayerPlace {
	parent: string | null
	after: string | null
}

export interface LayerCopy extends LayerPlace {
	/** The core block this stands in for: the copy keeps its id. */
	of: string
	/** A fill of a slot (179), or an own copy of core's words (162). */
	kind: 'copy' | 'fill'
	/** The pathway's block. */
	node: JsonNode
	/** Core's block as it was when the pathway took it: what a core change is shown
	 *  against (164). Null when core no longer had it. */
	base: JsonNode | null
}

export interface LayerInsert extends LayerPlace {
	/** The pathway's blocks, in order. */
	nodes: JsonNode[]
	/** The block the run followed when it was written, and that block as it was then
	 *  (164): a later change to it, or its removal, is shown. */
	base: { after: string | null; node: JsonNode | null }
}

export interface Layers {
	omitted: string[]
	copies: LayerCopy[]
	inserts: LayerInsert[]
	/**
	 * Where the pathway's Word file lays a core container out in other rows than the
	 * template's (a box whose instruction row its drafters replaced with five rows of their
	 * own, a table they added rows to): the container's Word ids (`source`) as that file has
	 * them, by the container's block id. Provenance, not content (175): the container stays
	 * core's, its blocks referenced, copied or added one by one, and a reader sees the same
	 * blocks; the export writes the rows the pathway's file has, each block in its own.
	 */
	sources?: Record<string, string>
	/**
	 * Core containers the pathway removed, keeping what they held: in each one's place, its
	 * blocks (laid over as ever). A redraft that deleted a developer box's frame, its pen row
	 * and instruction, and kept the table it held where the box stood: the table reads where
	 * the box was, the frame is gone, as its drafters left it.
	 */
	unwrapped?: string[]
	/**
	 * The pathway's words to readers on a core block it left out or took its own copy of
	 * (P-3), by the core block's id: why it is not relevant, or how it differs, for its group.
	 * The layered reading shows them on that block. What readers see, not what the pathway
	 * prints: its own reading has the block out, or its copy, as ever.
	 */
	forReaders?: Record<string, string>
}

export const noLayers = (): Layers => ({ omitted: [], copies: [], inserts: [] })

export const hasLayers = (layers: Layers | null | undefined): boolean =>
	!!layers &&
	layers.omitted.length +
		layers.copies.length +
		layers.inserts.length +
		Object.keys(layers.sources ?? {}).length +
		(layers.unwrapped?.length ?? 0) +
		Object.keys(layers.forReaders ?? {}).length >
		0

/** Layers as stored (`sections.layers_json`), checked; anything else is none. */
export function parseLayers(value: unknown): Layers {
	if (!value || typeof value !== 'object') return noLayers()
	const v = value as Partial<Layers>
	const sources =
		v.sources && typeof v.sources === 'object'
			? Object.fromEntries(
					Object.entries(v.sources).filter(
						(e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
					),
				)
			: {}
	const unwrapped = Array.isArray(v.unwrapped)
		? v.unwrapped.filter((id) => typeof id === 'string')
		: []
	const forReaders =
		v.forReaders && typeof v.forReaders === 'object'
			? Object.fromEntries(
					Object.entries(v.forReaders).filter(
						(e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== '',
					),
				)
			: {}
	return {
		omitted: Array.isArray(v.omitted) ? v.omitted.filter((id) => typeof id === 'string') : [],
		copies: Array.isArray(v.copies) ? v.copies.filter((c) => c && typeof c.of === 'string') : [],
		inserts: Array.isArray(v.inserts) ? v.inserts.filter((i) => i && Array.isArray(i.nodes)) : [],
		...(Object.keys(sources).length > 0 ? { sources } : {}),
		...(unwrapped.length > 0 ? { unwrapped } : {}),
		...(Object.keys(forReaders).length > 0 ? { forReaders } : {}),
	}
}

/** A core node with its source as the pathway's Word file has it, where that differs. */
function sourced(node: JsonNode, sources: Readonly<Record<string, string>> | undefined): JsonNode {
	const id = idOf(node)
	const source = id ? sources?.[id] : undefined
	return source ? { ...node, attrs: { ...node.attrs, source } } : node
}

/** A shared section as it reads: core's body with the pathway's layers (as stored) laid
 *  over it, or core's body itself when the pathway has none. */
export function layeredBody(core: JsonNode | null, stored: unknown): JsonNode | null {
	if (!core) return null
	const layers = parseLayers(stored)
	return hasLayers(layers) ? overlay(core, layers, 'read').body : core
}

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

const isTextblock = (node: JsonNode): boolean => !!contentSchema.nodes[node.type]?.isTextblock

/** A node's blocks by id. */
function byId(body: JsonNode): Map<string, JsonNode> {
	const out = new Map<string, JsonNode>()
	walkNodes(body, (n) => {
		const id = idOf(n)
		if (id) out.set(id, n)
	})
	return out
}

/** A node with its layer set (the top node only), or without one at every depth. */
function withLayer(node: JsonNode, layer: Layer | null): JsonNode {
	const { layer: _old, ...attrs } = node.attrs ?? {}
	if (layer === null) return Object.keys(attrs).length > 0 ? { ...node, attrs } : withoutAttrs(node)
	return { ...node, attrs: { ...attrs, layer } }
}
function withoutAttrs(node: JsonNode): JsonNode {
	const { attrs: _attrs, ...rest } = node
	return rest
}

/** A node and everything in it without any layer: what the layers store. */
export function unlayered(node: JsonNode): JsonNode {
	const out = withLayer(node, null)
	return node.content ? { ...out, content: node.content.map(unlayered) } : out
}

/** Core's block of this id, marked for editing (core's, locked): what "Return to core"
 *  puts back in place of a copy or fill. Null when core no longer has it. */
export function coreBlockFor(core: JsonNode | null, id: string): JsonNode | null {
	const node = core ? byId(core).get(id) : undefined
	return node ? lockedTree(node, 'core') : null
}

/** A core subtree marked for editing: its top node `layer`, every block inside it core. */
function lockedTree(node: JsonNode, layer: Layer): JsonNode {
	const marked = idOf(node) ? withLayer(node, layer) : node
	if (!node.content || isTextblock(node)) return marked
	return { ...marked, content: node.content.map((c) => lockedTree(c, 'core')) }
}

/** Containers that exist to hold what was left out: gone with it when emptied. */
const DROPPED_WHEN_EMPTY = new Set([
	'box',
	'variants',
	'variant',
	'columns',
	'column',
	'figureRow',
	'resourceList',
	'resource',
	'list',
	'blockquote',
])

/** A container whose content omissions left invalid: dropped if it only held what went,
 *  else filled so the structure stands (as publishing repairs a stripped body). */
function repaired(node: JsonNode, content: JsonNode[]): JsonNode[] {
	const type = contentSchema.nodes[node.type]
	if (!type) return [{ ...node, content }]
	const fragment = Fragment.fromJSON(contentSchema, content)
	if (type.validContent(fragment)) return [{ ...node, content }]
	if (content.length === 0 && DROPPED_WHEN_EMPTY.has(node.type)) return []
	const filled = type.createAndFill(node.attrs ?? null, fragment)
	return filled ? [filled.toJSON() as JsonNode] : []
}

export interface Overlaid {
	body: JsonNode
	/** Layer entries that could not be placed (their place is gone from core and they
	 *  cannot stand at the section's top level): kept in the layers, shown as drift. */
	unplaced: Layers
}

/**
 * Core's section with the pathway's layers laid over it.
 *   - 'read': omitted blocks gone (their containers repaired), copies and inserts in
 *     place, no layer marks: what a reader sees and what publishes. An alternatives group
 *     left with one alternative is that alternative's content (the pathway chose it).
 *   - 'edit': every block marked with its layer; omitted blocks kept, marked.
 * A copy or insert whose place core no longer has is placed at the end of its container,
 * or of the section; failing that, returned unplaced.
 */
export function overlay(core: JsonNode, layers: Layers, mode: 'read' | 'edit'): Overlaid {
	const omitted = new Set(layers.omitted)
	const unwrapped = new Set(layers.unwrapped ?? [])
	const coreIds = byId(core)
	const copies = new Map(layers.copies.map((c) => [c.of, c]))
	const pending = new Map<string, JsonNode[]>()
	const sources = new Map<string, (LayerInsert | LayerCopy)[]>()
	const startKey = (parent: string | null) => `start:${parent ?? ''}`
	const afterKey = (after: string) => `after:${after}`
	const keyOf = (p: LayerPlace): string =>
		p.after !== null && coreIds.has(p.after)
			? afterKey(p.after)
			: p.parent === null || coreIds.has(p.parent)
				? // Its anchor is gone: the end of its container, which `endKey` places.
					p.after === null
					? startKey(p.parent)
					: `end:${p.parent ?? ''}`
				: 'end:'
	const add = (p: LayerPlace, nodes: JsonNode[], source: LayerInsert | LayerCopy) => {
		const key = keyOf(p)
		pending.set(key, [...(pending.get(key) ?? []), ...nodes])
		sources.set(key, [...(sources.get(key) ?? []), source])
	}
	const pathway = (node: JsonNode, layer: Layer | null): JsonNode =>
		mode === 'edit' ? withLayer(unlayered(node), layer) : unlayered(node)
	for (const insert of layers.inserts)
		add(
			insert,
			insert.nodes.map((n) => pathway(n, null)),
			insert,
		)
	for (const copy of layers.copies)
		if (!coreIds.has(copy.of)) add(copy, [pathway(copy.node, copy.kind)], copy)

	const used = new Set<string>()
	const take = (key: string): JsonNode[] => {
		const nodes = pending.get(key)
		if (!nodes) return []
		used.add(key)
		return nodes
	}

	/** The places inside a core subtree that something else stands for (an omission when
	 *  reading, a copy always): what was placed there goes with it. */
	const consume = (node: JsonNode) =>
		walkNodes(node, (n) => {
			const id = idOf(n)
			if (!id) return
			for (const key of [startKey(id), afterKey(id), `end:${id}`])
				if (pending.has(key)) used.add(key)
		})

	/** One core node, laid over. `omittedAbove`: inside a block the pathway left out, so
	 *  shown struck while editing (its own inserts with it) and gone when reading. */
	const visit = (node: JsonNode, omittedAbove = false): JsonNode[] => {
		const id = idOf(node)
		const leftOut = omittedAbove || (id !== null && omitted.has(id))
		if (leftOut && mode === 'read') {
			consume(node)
			return []
		}
		const copy = id && !leftOut ? copies.get(id) : undefined
		if (copy) {
			consume(node)
			return [pathway(copy.node, copy.kind)]
		}
		const layer: Layer = id !== null && omitted.has(id) ? 'omitted' : 'core'
		// Laid out as the pathway's Word file has it, where that differs (`sources`).
		const own = sourced(node, layers.sources)
		const marked = id && mode === 'edit' ? withLayer(own, layer) : own
		if (!node.content || isTextblock(node)) return [marked]
		const parent = node.type === 'doc' ? null : id
		const content: JsonNode[] = [...take(startKey(parent))]
		for (const child of node.content) {
			content.push(...visit(child, leftOut))
			const childId = idOf(child)
			if (childId) content.push(...take(afterKey(childId)))
		}
		content.push(...take(`end:${parent ?? ''}`))
		// A container the pathway removed, keeping what it held: what it held, in its place.
		if (id && unwrapped.has(id)) return content
		if (mode === 'read' && node.type === 'variants' && content.length === 1 && content[0])
			return content[0].content ?? []
		return mode === 'read' ? repaired(marked, content) : [{ ...marked, content }]
	}

	const [visited] = visit(core)
	const body = visited ?? { type: 'doc', content: [] }
	// Anything left: its container is gone too. At the section's end, where it can stand.
	const unplaced = noLayers()
	const leftover: JsonNode[] = []
	for (const [key, nodes] of pending) {
		if (used.has(key)) continue
		const fits = contentSchema.nodes.doc?.validContent(
			Fragment.fromJSON(contentSchema, [...(body.content ?? []), ...leftover, ...nodes]),
		)
		if (fits) leftover.push(...nodes)
		else
			for (const source of sources.get(key) ?? [])
				if ('of' in source) unplaced.copies.push(source)
				else unplaced.inserts.push(source)
	}
	return {
		body: leftover.length > 0 ? { ...body, content: [...(body.content ?? []), ...leftover] } : body,
		unplaced,
	}
}

/**
 * An edited section back into layers, read from the layer each block carries (the
 * editor keeps core blocks locked, so a core block's words are core's). A core block the
 * edited body no longer has is not an omission (omitting is explicit): it stays a
 * reference. `previous` keeps each copy's and insert's record of what core said when it was
 * made, and the entries that could not be placed.
 */
export function layersOf(live: JsonNode, core: JsonNode, previous: Layers): Layers {
	const coreById = byId(core)
	const prevCopy = new Map(previous.copies.map((c) => [c.of, c]))
	const prevInsert = new Map(
		previous.inserts.flatMap((i) => {
			const first = idOf(i.nodes[0])
			return first ? [[first, i] as const] : []
		}),
	)
	const out = noLayers()
	const walk = (container: JsonNode, parent: string | null) => {
		let after: string | null = null
		let run: JsonNode[] = []
		const flush = () => {
			if (run.length === 0) return
			const first = idOf(run[0])
			const was = first ? prevInsert.get(first) : undefined
			out.inserts.push({
				parent,
				after,
				nodes: run,
				base: was?.base ?? { after, node: after ? (coreById.get(after) ?? null) : null },
			})
			run = []
		}
		for (const child of container.content ?? []) {
			const id = idOf(child)
			const layer = child.attrs?.layer
			if (id && layer === 'omitted' && coreById.has(id)) {
				// Left out, with whatever the pathway had put inside it: restoring it brings
				// that back too.
				flush()
				out.omitted.push(id)
				if (child.content && !isTextblock(child)) walk(child, id)
				after = id
			} else if (id && (layer === 'copy' || layer === 'fill')) {
				flush()
				out.copies.push({
					of: id,
					kind: layer,
					node: unlayered(child),
					base: prevCopy.get(id)?.base ?? coreById.get(id) ?? null,
					parent,
					after,
				})
				after = id
			} else if (id && (layer === 'core' || layer === 'omitted')) {
				// A core block (or an omitted one core has since removed: nothing to record), laid
				// out where the pathway's Word file has it, where that is not core's (`sources`).
				flush()
				const source = child.attrs?.source
				const coreSource = coreById.get(id)?.attrs?.source ?? null
				if (
					layer === 'core' &&
					typeof source === 'string' &&
					source !== '' &&
					source !== coreSource
				)
					out.sources = { ...out.sources, [id]: source }
				if (layer === 'core' && child.content && !isTextblock(child)) walk(child, id)
				after = id
			} else run.push(unlayered(child))
		}
		flush()
	}
	walk(live, null)
	// What could not be shown (its place and its container gone from core) was never in the
	// edited body: kept as it was.
	const { unplaced } = overlay(core, previous, 'edit')
	const copied = new Set(out.copies.map((c) => c.of))
	out.copies.push(...unplaced.copies.filter((c) => !copied.has(c.of)))
	out.inserts.push(...unplaced.inserts)
	// The containers the pathway removed are not in the edited body (`unwrapped`): kept.
	const liveIds = new Set<string>()
	walkNodes(live, (n) => {
		const id = idOf(n)
		if (id) liveIds.add(id)
	})
	const unwrapped = (previous.unwrapped ?? []).filter((id) => coreById.has(id) && !liveIds.has(id))
	if (unwrapped.length > 0) out.unwrapped = unwrapped
	// The words to readers (P-3) stay with the blocks still left out or copied.
	const qualified = new Set([...out.omitted, ...out.copies.map((c) => c.of)])
	const forReaders = Object.fromEntries(
		Object.entries(previous.forReaders ?? {}).filter(([id]) => qualified.has(id)),
	)
	if (Object.keys(forReaders).length > 0) out.forReaders = forReaders
	return out
}

/** Text nodes next to each other with the same marks, as one: how two bodies holding the
 *  same words compare equal however the words were split. */
function mergedText(content: JsonNode[]): JsonNode[] {
	const out: JsonNode[] = []
	for (const node of content) {
		const last = out.at(-1)
		if (
			node.type === 'text' &&
			last?.type === 'text' &&
			JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])
		)
			out[out.length - 1] = { ...last, text: `${last.text ?? ''}${node.text ?? ''}` }
		else out.push(node)
	}
	return out
}

/** A block as a reader of this pathway sees its words: the subject filled, identity,
 *  provenance and layer aside, its text runs joined. */
function readable(node: JsonNode, fill: (n: JsonNode) => JsonNode[]): JsonNode {
	const visit = (n: JsonNode): JsonNode[] => {
		if (n.type === 'text') return fill(n)
		if (!n.content) return [n]
		return [{ ...n, content: mergedText(n.content.flatMap(visit)) }]
	}
	const [out] = visit(withoutIdentity(node))
	return out ?? node
}

/** A block in the schema's normal form (every attribute's default written), so two copies of
 *  one block compare equal however each was stored; as it is when the schema refuses it. */
function normal(node: JsonNode): JsonNode {
	try {
		return normalNode(node)
	} catch {
		return node
	}
}

/** Whether two blocks say the same to a reader of a pathway on `subject`. */
export function sameWords(a: JsonNode | null, b: JsonNode | null, subject: string): boolean {
	if (!a || !b) return a === b
	const fill = subjectFiller(subject)
	return JSON.stringify(readable(normal(a), fill)) === JSON.stringify(readable(normal(b), fill))
}

/** A node's own attributes and type, without its children: a container that differs only
 *  inside is still core's container. */
function sameShell(a: JsonNode, b: JsonNode): boolean {
	if (a.type !== b.type) return false
	const own = (n: JsonNode) => withoutIdentity({ ...n, content: undefined })
	return JSON.stringify(own(a)) === JSON.stringify(own(b))
}

/** The ids of the blocks inside a core box the template hands to the pathway (a developer
 *  box): what the pathway writes there is a fill, not a departure from core. */
function developerBlocks(core: JsonNode): Set<string> {
	const out = new Set<string>()
	walkNodes(core, (n) => {
		if (n.type === 'box' && n.attrs?.kind === 'developer')
			walkNodes(n, (inner) => {
				const id = idOf(inner)
				if (id && inner !== n) out.add(id)
			})
	})
	return out
}

/**
 * Whether the template hands a section to each pathway to write (decision 186): it holds the
 * template's notes to the pathway's developers (177), a slot that is not the subject's (179), a
 * resource whose address the pathway supplies (178), or a developer box. Word's metadata as the
 * mapper read it (176), never colour or position. Every other section is shared core content.
 */
export function asksPathway(body: JsonNode | null | undefined, notes: readonly unknown[]): boolean {
	if (notes.length > 0) return true
	if (!body) return false
	let found = false
	walkNodes(body, (n) => {
		if (n.type === 'box' && n.attrs?.kind === 'developer') found = true
		if (n.type === 'resource' && n.attrs?.urlSlot === true) found = true
	})
	return found || holdsSlot(body)
}

/** A subtree without the blocks the pathway left out of it, its containers repaired. */
function withoutOmitted(node: JsonNode): JsonNode[] {
	if (node.attrs?.layer === 'omitted') return []
	if (!node.content || isTextblock(node)) return [node]
	return repaired(node, node.content.flatMap(withoutOmitted))
}

/**
 * The whole section as this pathway's own copy (decision 186: Diverge at the size of a
 * section). Each top-level block it reads as core's becomes its own copy, holding what the
 * pathway already did inside it and remembering core's block as it is now (164). What it left
 * out stays left out, its fills and copies stay, and its own blocks between core's stay where
 * they are: the section reads exactly as before, and every block of it is now the pathway's.
 */
export function wholeCopy(core: JsonNode, layers: Layers): Layers {
	const edit = overlay(core, layers, 'edit').body
	const content = (edit.content ?? []).flatMap((child): JsonNode[] => {
		if (child.attrs?.layer !== 'core') return [child]
		const [kept] = withoutOmitted(child)
		return [kept ? withLayer(unlayered(kept), 'copy') : withLayer(child, 'omitted')]
	})
	return layersOf({ ...edit, content }, core, layers)
}

export interface FullLayers {
	layers: Layers
	/** Blocks of `full` that kept a core block's id inside a block of the pathway's own:
	 *  their words are the pathway's there, and they take a new id (`blk_…_moved`). */
	moved: number
}

/**
 * A body made outside the editor (a migration from the published edition) as layers over
 * core: each block compared with core's block of the same id. The same words (the subject
 * filled) are a reference; a container whose own attributes match is core's, with its
 * contents compared in turn; any other difference is the pathway's fill (of a block holding
 * a slot, or inside a developer box) or own copy. A block with no core id is an insert.
 * A core block `full` does not have is omitted. In a section the template hands the pathway
 * to write (`scaffold`, decision 186) every changed block is the pathway's fill, never a
 * departure from shared content.
 */
export function layersFromFull(
	full: JsonNode,
	core: JsonNode,
	subject: string,
	options: { scaffold?: boolean } = {},
): FullLayers {
	const coreById = byId(core)
	const developer = developerBlocks(core)
	// Each core block's container (null at the top), and every id the body holds.
	const coreParent = new Map<string, string | null>()
	const parents = (node: JsonNode, parent: string | null) => {
		for (const child of node.content ?? []) {
			const id = idOf(child)
			if (id) coreParent.set(id, parent)
			parents(child, id ?? parent)
		}
	}
	parents(core, null)
	const fullIds = new Set<string>()
	walkNodes(full, (n) => {
		const id = idOf(n)
		if (id) fullIds.add(id)
	})
	const seen = new Set<string>()
	const unwrapped = new Set<string>()
	let moved = 0
	const pathwayOwn = (node: JsonNode): JsonNode => {
		const id = idOf(node)
		let renamed = node
		if (id && coreById.has(id)) {
			moved++
			renamed = { ...node, attrs: { ...node.attrs, blockId: `${id}_moved` } }
		}
		return renamed.content && !isTextblock(renamed)
			? { ...renamed, content: renamed.content.map(pathwayOwn) }
			: renamed
	}
	const present = new Set<string>()
	/** `parent`: the core container the node stands in (null at the top). */
	const mark = (node: JsonNode, parent: string | null): JsonNode => {
		const id = idOf(node)
		const coreNode = id ? coreById.get(id) : undefined
		if (!id || !coreNode) {
			if (node.type === 'doc')
				return { ...node, content: (node.content ?? []).map((c) => mark(c, null)) }
			return pathwayOwn(node)
		}
		// A core block stands for core's only in core's place. Found under another container,
		// or a second time, it is the pathway's own there, where the body has it; never
		// dropped. One exception is still core's place: its container (and any around it) is
		// gone from the body and the block stands where that container stood, as a developer
		// box whose frame a redraft deleted, its table kept where the box was. The pathway
		// removed the container and kept what it held (`unwrapped`): the frame does not return.
		const home = coreParent.get(id) ?? null
		if (seen.has(id)) return pathwayOwn(node)
		if (home !== parent) {
			const removed: string[] = []
			let at = home
			while (at !== null && at !== parent && !fullIds.has(at)) {
				removed.push(at)
				at = coreParent.get(at) ?? null
			}
			if (at !== parent) return pathwayOwn(node)
			for (const container of removed) unwrapped.add(container)
		}
		seen.add(id)
		present.add(id)
		const holdsAll = () =>
			walkNodes(node, (n) => {
				const inner = idOf(n)
				if (inner) seen.add(inner)
			})
		if (sameWords(node, coreNode, subject)) {
			holdsAll()
			// It reads as core's block, word for word: nothing inside core's is left out,
			// whatever ids the body gave what it holds (a resource's description, split from
			// its title's own Word paragraph, has no Word id of its own).
			for (const tree of [node, coreNode])
				walkNodes(tree, (n) => {
					const inner = idOf(n)
					if (inner) present.add(inner)
				})
			return lockedTree(node, 'core')
		}
		if (node.content && !isTextblock(node) && sameShell(node, coreNode))
			return { ...withLayer(node, 'core'), content: node.content.map((c) => mark(c, id)) }
		holdsAll()
		const kind = options.scaffold || holdsSlot(coreNode) || developer.has(id) ? 'fill' : 'copy'
		return withLayer(node, kind)
	}
	const layers = layersOf(mark(full, null), core, noLayers())
	if (unwrapped.size > 0) layers.unwrapped = [...unwrapped]
	// What core has that the body does not is left out, where core's block would still
	// stand as core's: not inside a block the pathway copied (its copy holds what it kept),
	// nor under a block already left out. A container the body kept anything of is not left
	// out, however it lost its own id (a redraft that deleted a developer box's prompt but
	// filled the table inside it): only what it holds that the body does not have is.
	const copied = new Set(layers.copies.map((c) => c.of))
	const holdsPresent = (node: JsonNode): boolean => {
		let found = false
		walkNodes(node, (n) => {
			const inner = idOf(n)
			if (inner && present.has(inner)) found = true
		})
		return found
	}
	const walkCore = (node: JsonNode) => {
		for (const child of node.content ?? []) {
			const id = idOf(child)
			if (!id || copied.has(id)) continue
			if (!present.has(id) && !holdsPresent(child)) layers.omitted.push(id)
			else if (child.content && !isTextblock(child)) walkCore(child)
		}
	}
	walkCore(core)
	return { layers, moved }
}

/** The pathway's own words in a shared section, as a body: its copies, fills and inserted
 *  blocks, in the order the layers hold them. What search indexes for the section, core's
 *  words being found through core's section. Null when it has none. */
export function ownWords(layers: Layers | null): JsonNode | null {
	if (!layers) return null
	const content = [...layers.copies.map((c) => c.node), ...layers.inserts.flatMap((i) => i.nodes)]
	return content.length > 0 ? { type: 'doc', content } : null
}

/** A block's words as one line. */
export function wordsOf(node: JsonNode | null): string {
	if (!node) return ''
	const out: string[] = []
	const walk = (n: JsonNode) => {
		if (n.type === 'text') out.push(n.text ?? '')
		else for (const c of n.content ?? []) walk(c)
		if (isTextblock(n)) out.push(' ')
	}
	walk(node)
	return out.join('').replace(/\s+/g, ' ').trim()
}

/** What a reviewer reads of a shared section's layers (L-4, decisions 162–163): the core
 *  words left out, each own copy or fill beside core's words, and each run of the
 *  pathway's own blocks, flagged when it stands outside the places the template asks the
 *  pathway to write (a place a template note governs, a developer box) — a likely template
 *  change for the central team. */
export interface LayerReport {
	omitted: string[]
	copies: { kind: 'copy' | 'fill'; words: string; core: string }[]
	inserts: { words: string; invited: boolean }[]
}

export function layerReportOf(
	core: JsonNode,
	layers: Layers,
	notes: readonly { anchor: string | null }[],
): LayerReport {
	const coreById = byId(core)
	const governed = new Set(notes.flatMap((n) => (n.anchor ? [n.anchor] : [])))
	const wholeSection = notes.some((n) => n.anchor === null)
	const developer = developerBlocks(core)
	const invited = (i: LayerInsert): boolean =>
		wholeSection ||
		(i.after !== null && governed.has(i.after)) ||
		(i.parent !== null && (governed.has(i.parent) || developer.has(i.parent))) ||
		(i.parent !== null &&
			coreById.get(i.parent)?.type === 'box' &&
			coreById.get(i.parent)?.attrs?.kind === 'developer')
	return {
		omitted: layers.omitted.map((id) => wordsOf(coreById.get(id) ?? null)).filter(Boolean),
		copies: layers.copies.map((c) => ({
			kind: c.kind,
			words: wordsOf(c.node),
			core: wordsOf(coreById.get(c.of) ?? null),
		})),
		inserts: layers.inserts.map((i) => ({
			words: i.nodes.map(wordsOf).filter(Boolean).join(' / '),
			invited: invited(i),
		})),
	}
}

/** What core changed under the pathway (164): a copy whose core block has changed or
 *  gone, an insert whose block it followed has changed or gone. */
export interface Drift {
	kind: 'copy' | 'fill' | 'insert'
	/** The pathway's block: the copy (core's id), or the insert's first block. */
	blockId: string
	/** Core's block as it was when the pathway made it. */
	was: JsonNode | null
	/** Core's block now; null when core has removed it. */
	now: JsonNode | null
}

export function driftOf(core: JsonNode, layers: Layers, subject: string): Drift[] {
	const coreById = byId(core)
	const out: Drift[] = []
	for (const copy of layers.copies) {
		const now = coreById.get(copy.of) ?? null
		if (!sameWords(copy.base, now, subject))
			out.push({ kind: copy.kind, blockId: copy.of, was: copy.base, now })
	}
	for (const insert of layers.inserts) {
		const first = idOf(insert.nodes[0])
		if (!first || insert.base.after === null) continue
		const now = coreById.get(insert.base.after) ?? null
		if (insert.base.after !== insert.after || !sameWords(insert.base.node, now, subject))
			out.push({ kind: 'insert', blockId: first, was: insert.base.node, now })
	}
	return out
}

/** The layers with core's change under one block taken as seen (164): its record of
 *  what core said becomes what core says now. */
export function acknowledged(core: JsonNode, layers: Layers, blockId: string): Layers {
	const coreById = byId(core)
	return {
		...layers,
		copies: layers.copies.map((c) =>
			c.of === blockId ? { ...c, base: coreById.get(c.of) ?? null } : c,
		),
		inserts: layers.inserts.map((i) =>
			idOf(i.nodes[0]) === blockId
				? {
						...i,
						base: { after: i.after, node: i.after ? (coreById.get(i.after) ?? null) : null },
					}
				: i,
		),
	}
}

/** A section's layers in counts, beside its mark (L-5, decision 186): core blocks
 *  referenced, ● blocks the pathway wrote (inserts and fills), ◐ own copies, ⊘ omissions. */
export interface LayerCounts {
	core: number
	written: number
	copies: number
	omitted: number
}

export function layerCounts(core: JsonNode | null, layers: Layers): LayerCounts {
	const topBlocks = (nodes: readonly JsonNode[]) => nodes.length
	// Core's textblocks the pathway reads as core's: not inside a block it left out or
	// copied.
	const touched = new Set([...layers.omitted, ...layers.copies.map((c) => c.of)])
	let coreBlocks = 0
	const count = (node: JsonNode) => {
		const id = idOf(node)
		if (id && touched.has(id)) return
		if (isTextblock(node)) {
			if (id) coreBlocks++
			return
		}
		for (const child of node.content ?? []) count(child)
	}
	if (core) count(core)
	return {
		core: coreBlocks,
		written:
			layers.inserts.reduce((n, i) => n + topBlocks(i.nodes), 0) +
			layers.copies.filter((c) => c.kind === 'fill').length,
		copies: layers.copies.filter((c) => c.kind === 'copy').length,
		omitted: layers.omitted.length,
	}
}
