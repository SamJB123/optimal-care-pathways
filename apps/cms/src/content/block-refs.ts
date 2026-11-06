/**
 * A pathway's block shown by reference in several of its own sections (L-8), as a core block
 * is shown in every pathway: written once, read wherever it is referenced. Older people
 * repeats "Geriatric domains – in Supportive care (Principle)" twelve times and My Aged Care
 * seven; each can be one block and its references.
 *
 * A reference (`blockRef`) names its block by id. A reader, the API and Word get the block's
 * words in its place (`withBlockRefs`, applied where a draft is resolved and so frozen at
 * publish); the workspace shows the block through its derived view (`blocks`). The block
 * shown is one the document holds of its own (an owned section's block, a shared section's
 * own copy or insert), never a reference itself; a reference whose block is gone stays a
 * reference, and the publish gate lists it.
 */

import { walkNodes } from './derived.ts'
import type { JsonNode } from './schema.ts'

/** A block a reference shows, and where the document holds it. */
export interface BlockTarget {
	node: JsonNode
	address: string
	title: string | null
}

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

/** The blocks a body's references name. */
export function refsIn(body: JsonNode | null | undefined): string[] {
	const out: string[] = []
	if (body)
		walkNodes(body, (n) => {
			if (n.type === 'blockRef' && typeof n.attrs?.ref === 'string' && n.attrs.ref)
				out.push(n.attrs.ref)
		})
	return out
}

/** The references' own ids in a body (a reference has an identity of its own, as any block). */
export function refIdsIn(body: JsonNode | null | undefined): Set<string> {
	const out = new Set<string>()
	if (body)
		walkNodes(body, (n) => {
			const id = idOf(n)
			if (n.type === 'blockRef' && id) out.add(id)
		})
	return out
}

/** The blocks `wanted` names, from the sections' own blocks (top-level, never a reference). */
export function blockTargets(
	sections: readonly { address: string; title: string | null; own: readonly JsonNode[] }[],
	wanted: ReadonlySet<string>,
): Record<string, BlockTarget> {
	const out: Record<string, BlockTarget> = {}
	if (wanted.size === 0) return out
	for (const s of sections)
		for (const node of s.own) {
			const id = idOf(node)
			if (id && wanted.has(id) && node.type !== 'blockRef')
				out[id] = { node, address: s.address, title: s.title }
		}
	return out
}

/** A node without identity or provenance at every depth: the block's words, shown again. */
function anonymous(node: JsonNode): JsonNode {
	const { blockId: _id, source: _source, layer: _layer, ...attrs } = node.attrs ?? {}
	const out: JsonNode = { ...node }
	if (node.attrs) {
		if (Object.keys(attrs).length > 0) out.attrs = attrs
		else delete out.attrs
	}
	if (node.content) out.content = node.content.map(anonymous)
	return out
}

/**
 * A body with each reference shown as its block: the block's words in the reference's place,
 * under the reference's own identity (the block's inner ids and Word ids aside, so no id
 * appears twice in a document, nor a Word paragraph twice in its file). A reference whose
 * block `targets` lacks stays as it is.
 */
export function withBlockRefs(
	body: JsonNode | null,
	targets: Readonly<Record<string, BlockTarget>>,
): JsonNode | null {
	if (!body || Object.keys(targets).length === 0) return body
	const visit = (node: JsonNode): JsonNode => {
		if (node.type === 'blockRef') {
			const target = typeof node.attrs?.ref === 'string' ? targets[node.attrs.ref] : undefined
			if (!target) return node
			const shown = anonymous(target.node)
			const id = idOf(node)
			return id ? { ...shown, attrs: { ...shown.attrs, blockId: id } } : shown
		}
		return node.content ? { ...node, content: node.content.map(visit) } : node
	}
	return visit(body)
}
