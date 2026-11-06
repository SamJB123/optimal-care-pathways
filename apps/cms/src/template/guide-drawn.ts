/**
 * What a pathway's quick reference guide draws from the pathway itself (Q-2; decision 168:
 * "timeframes and key definitions drawn from the full pathway"), nothing retyped.
 *
 * TIMEFRAMES. Each guide template leaves a step's timeframe boxes empty under their headings,
 * with the note "Insert timeframe content from full OCP". Each is paired here, by block id,
 * with the full template's timeframe of the same step and heading (the cancer guide's five,
 * the population guide's five: each pair the only one of its step and heading). A pathway's
 * guide box it has not written in reads as the pathway's own timeframe, as resolved (its
 * fills, its own copy); one it has written in is its own. The cancer guide's Step 5 and Step
 * 7 boxes, which the template words itself, are the template's.
 *
 * KEY DEFINITIONS. The cancer guide's Step 6 Key definitions repeats 6.1's four definitions
 * word for word (not 6.1's closing paragraph). Each is paired with its 6.1 definition; in a
 * pathway, one it has not taken a copy of reads as the pathway's own.
 *
 * Reviewed and committed, as a section map is; the ids are the seeds' own, tested against
 * them. Applied where a pathway's draft is resolved, so frozen at publish: the template's own
 * guide, and its Word file, keep the boxes as the template has them.
 */

import { walkNodes } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { inQrgPart } from './templates.ts'

export interface GuideDrawn {
	/** A guide timeframe box by block id, and the full pathway's timeframe it reads as. */
	timeframes: readonly { guide: string; from: string }[]
	/** A guide block by id, and the full pathway's block it reads as, whole. */
	blocks: readonly { guide: string; from: string }[]
}

export const GUIDE_DRAWN: Readonly<Record<'cancer' | 'population', GuideDrawn>> = {
	cancer: {
		timeframes: [
			// Step 2: consultation with a primary healthcare provider ← 2.1
			{
				guide: 'blk_697c1a0654c255c3af0e6a169f01198b',
				from: 'blk_7b0c03be3f4858b38fc7dc0c2c4ce9c6',
			},
			// Step 2: completing investigations ← 2.2
			{
				guide: 'blk_69bc03204d1b5fcbacfcc8f15da982b8',
				from: 'blk_c0cd17c1c84e5b2c979037bd2c17804c',
			},
			// Step 3: completing investigations ← 3.1.2
			{
				guide: 'blk_b3625a0bc5b655baa343a1082f63b4b9',
				from: 'blk_81448c73dddf50c5b5a240e530472c9a',
			},
			// Step 3: multidisciplinary review ← 3.5.1
			{
				guide: 'blk_363f536cf579573593974401a3646794',
				from: 'blk_2edccc68bee757779717cbe2926076c7',
			},
			// Step 4: treatment ← 4.3.1 (its first; the second is a treatment modality's)
			{
				guide: 'blk_6466329ea34553a9a117002607217d0c',
				from: 'blk_9ad0fbad92fe547ead471c46b678c0f4',
			},
		],
		blocks: [
			// Step 6 Key definitions ← 6.1 Key definitions, definition by definition
			{
				guide: 'blk_3dd8f9b09a4f5ed7aead3b4028a97fa5',
				from: 'blk_6d6e5645b8e55e909d5fe4d2d37507cc',
			},
			{
				guide: 'blk_49d636e195a2536a832de4023d7b97e9',
				from: 'blk_3d33dc36fdc65ebcaa4fd17d61ada8f2',
			},
			{
				guide: 'blk_15efc0d96d7a5e5daa6d5a9baf2738f0',
				from: 'blk_a9ab0ec1f0c755ecbb63af09f64add9d',
			},
			{
				guide: 'blk_9a77de10e1085744ab54a8f8eedff5c7',
				from: 'blk_8b28f40b386255cf8ddf57130af81d89',
			},
		],
	},
	population: {
		timeframes: [
			// Step 2: factors influencing the timeframe for consultation ← 2.1
			{
				guide: 'blk_8368732f238451e696c90b2b00e76c34',
				from: 'blk_b4f81467c0345ce2b6d81b017e6ba318',
			},
			// Step 2: factors influencing the timeframe for completing investigations ← 2.2
			{
				guide: 'blk_ab5edc9c685d556ba61e378045749096',
				from: 'blk_bd0234bc82c45b32a558f4672ca53325',
			},
			// Step 3: factors influencing completion of investigations ← 3.1
			{
				guide: 'blk_6bb2277958c156ecb5bc91d0363fea1b',
				from: 'blk_72eb8cfef3565cc99fd1d2393f25d8a0',
			},
			// Step 3: factors influencing the timeframe for multidisciplinary treatment planning ← 3.5.1
			{
				guide: 'blk_bf019baa94f458c789baccfc280db0d6',
				from: 'blk_4ad38d3865bd5d87be685ff0a83e6ed9',
			},
			// Step 4: factors influencing the timeframe for treatment ← 4.3.1
			{
				guide: 'blk_c4c330c3917352ac918ad4af782153b0',
				from: 'blk_bb0fb7f2a42b548782288bb9a95ed03d',
			},
		],
		blocks: [],
	},
}

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

/** A node shown again: its words and shape, no identity or provenance at any depth. */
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

const wordsOf = (node: JsonNode): string =>
	node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(wordsOf).join('')

/** Whether a timeframe box holds nothing past its heading: the guide's box left to fill. */
const unwritten = (timeframe: JsonNode): boolean =>
	(timeframe.content ?? []).slice(1).every((n) => wordsOf(n).trim() === '')

/** Whether a block is the pathway's own in its layered body: its copy or fill of core's. */
const pathwaysOwn = (node: JsonNode): boolean =>
	node.attrs?.layer === 'copy' || node.attrs?.layer === 'fill' || node.attrs?.layer === 'omitted'

const drawnOf = (kind: string): GuideDrawn | null =>
	kind === 'cancer' || kind === 'population' ? GUIDE_DRAWN[kind] : null

/** Where each guide timeframe box of a document draws from, by its block id, with the
 *  full pathway's section that holds it: what the workspace shows beside the empty box. */
export function guideSources(
	kind: string,
	sections: readonly { address: string; title: string | null; body: JsonNode | null }[],
): Record<string, { address: string; title: string | null }> {
	const drawn = drawnOf(kind)
	const out: Record<string, { address: string; title: string | null }> = {}
	if (!drawn) return out
	const wanted = new Map(drawn.timeframes.map((t) => [t.from, t.guide]))
	for (const s of sections) {
		if (inQrgPart(s.address) || !s.body) continue
		walkNodes(s.body, (n) => {
			const guide = wanted.get(idOf(n) ?? '')
			if (guide) out[guide] = { address: s.address, title: s.title }
		})
	}
	return out
}

/**
 * A pathway's bodies with its guide drawn from it: each guide timeframe box it has not
 * written in reads as its paired timeframe, and each paired guide block it has not made its
 * own reads as its source block, each keeping its own identity. `kind`: the template kind
 * the pathway follows; any other kind's bodies are returned as they are.
 */
export function drawGuide(
	kind: string,
	sections: readonly { address: string; body: JsonNode | null }[],
): (JsonNode | null)[] {
	const drawn = drawnOf(kind)
	if (!drawn) return sections.map((s) => s.body)
	const wanted = new Set([...drawn.timeframes, ...drawn.blocks].map((t) => t.from))
	const sources = new Map<string, JsonNode>()
	for (const s of sections) {
		if (inQrgPart(s.address) || !s.body) continue
		walkNodes(s.body, (n) => {
			const id = idOf(n)
			if (id && wanted.has(id)) sources.set(id, n)
		})
	}
	const timeframeFrom = new Map(drawn.timeframes.map((t) => [t.guide, t.from]))
	const blockFrom = new Map(drawn.blocks.map((t) => [t.guide, t.from]))
	const visit = (node: JsonNode): JsonNode => {
		const id = idOf(node) ?? ''
		const timeframe =
			node.type === 'timeframe' ? sources.get(timeframeFrom.get(id) ?? '') : undefined
		if (timeframe?.type === 'timeframe' && unwritten(node))
			return { ...node, content: (timeframe.content ?? []).map(anonymous) }
		const block = sources.get(blockFrom.get(id) ?? '')
		if (block && !pathwaysOwn(node)) {
			const shown = anonymous(block)
			return { ...shown, attrs: { ...shown.attrs, blockId: id } }
		}
		return node.content ? { ...node, content: node.content.map(visit) } : node
	}
	return sections.map((s) => (s.body && inQrgPart(s.address) ? visit(s.body) : s.body))
}
