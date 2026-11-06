/**
 * The guide's drawn pieces (Q-2) are true to the seeds: each guide timeframe box is an empty
 * box of the guide's, its source the full template's one timeframe of the same step and
 * heading; the Key definitions pair is the guide's and 6.1. And a pathway's guide reads as
 * the pathway: its own timeframes in the boxes it has not written, its own 6.1.
 */

import { describe, expect, it } from 'vitest'
import { walkNodes } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { seededCores } from '#/ingest/redrafts.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { drawGuide, GUIDE_DRAWN, guideSources } from './guide-drawn.ts'
import { inQrgPart } from './templates.ts'

const words = (node: JsonNode | null | undefined): string =>
	!node ? '' : node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(words).join('')

describe('the guide drawn from the pathway (Q-2)', () => {
	const { cores } = seededCores(deterministicId)

	for (const kind of ['cancer', 'population'] as const) {
		const core = cores.get(kind)
		if (!core) throw new Error(`no ${kind} core`)
		const timeframes = new Map<string, { node: JsonNode; guide: boolean; step: number | null }>()
		for (const s of core.sections)
			walkNodes(s.bodyJson, (n) => {
				if (n.type === 'timeframe' && typeof n.attrs?.blockId === 'string')
					timeframes.set(n.attrs.blockId, {
						node: n,
						guide: inQrgPart(s.address),
						step: s.stepNumber,
					})
			})
		const heading = (n: JsonNode) => words(n.content?.[0]).trim()

		it(`pairs each of the ${kind} guide's empty timeframe boxes with its step's one timeframe of that heading`, () => {
			for (const pair of GUIDE_DRAWN[kind].timeframes) {
				const guide = timeframes.get(pair.guide)
				const from = timeframes.get(pair.from)
				expect(guide?.guide, pair.guide).toBe(true)
				expect(from?.guide, pair.from).toBe(false)
				if (!guide || !from) continue
				expect(words({ type: 'doc', content: guide.node.content?.slice(1) }).trim()).toBe('')
				expect(from.step).toBe(guide.step)
				expect(heading(from.node)).toBe(heading(guide.node))
				const same = [...timeframes.values()].filter(
					(t) => !t.guide && t.step === guide.step && heading(t.node) === heading(guide.node),
				)
				expect(same).toHaveLength(1)
			}
		})

		it(`pairs the ${kind} guide's drawn sections with sections of the same words`, () => {
			const blocks = new Map<string, { node: JsonNode; guide: boolean }>()
			for (const s of core.sections)
				walkNodes(s.bodyJson, (n) => {
					if (typeof n.attrs?.blockId === 'string')
						blocks.set(n.attrs.blockId, { node: n, guide: inQrgPart(s.address) })
				})
			for (const pair of GUIDE_DRAWN[kind].blocks) {
				const guide = blocks.get(pair.guide)
				const from = blocks.get(pair.from)
				expect(guide?.guide, pair.guide).toBe(true)
				expect(from?.guide, pair.from).toBe(false)
				expect(words(guide?.node)).toBe(words(from?.node))
			}
		})
	}

	it('reads a pathway’s guide as the pathway: its timeframes, its 6.1, its own words where it wrote', () => {
		const core = cores.get('cancer')
		if (!core) throw new Error('no cancer core')
		const [consultation, investigations] = GUIDE_DRAWN.cancer.timeframes
		if (!consultation || !investigations) throw new Error('registry')
		// The pathway's 2.1 timeframe, filled; its 6.1 reworded; one guide box written in.
		const fill = (node: JsonNode): JsonNode => {
			if (node.attrs?.blockId === consultation.from)
				return {
					...node,
					content: [
						...(node.content ?? []).slice(0, 1),
						{ type: 'paragraph', content: [{ type: 'text', text: 'Within 2 weeks.' }] },
					],
				}
			if (node.attrs?.blockId === investigations.guide)
				return {
					...node,
					content: [
						...(node.content ?? []).slice(0, 1),
						{ type: 'paragraph', content: [{ type: 'text', text: 'The guide’s own words.' }] },
					],
				}
			return node.content ? { ...node, content: node.content.map(fill) } : node
		}
		// The pathway's own wording of 6.1's first definition, and its own copy of the guide's
		// second (the pathway's: kept).
		const [first, second] = GUIDE_DRAWN.cancer.blocks
		if (!first || !second) throw new Error('registry')
		const own = (node: JsonNode): JsonNode => {
			if (node.attrs?.blockId === first.from)
				return {
					type: 'list',
					attrs: { blockId: first.from, kind: 'bullet' },
					content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Our definition.' }] }],
				}
			if (node.attrs?.blockId === second.guide)
				return { ...node, attrs: { ...node.attrs, layer: 'copy' } }
			return node.content ? { ...node, content: node.content.map(own) } : node
		}
		const sections = core.sections.map((s) => ({
			address: s.address,
			body: own(fill(s.bodyJson)),
		}))
		const drawn = drawGuide('cancer', sections)
		const find = (id: string) => {
			let out: JsonNode | undefined
			for (const body of drawn)
				if (body)
					walkNodes(body, (n) => {
						if (n.attrs?.blockId === id) out = n
					})
			return out
		}
		expect(words(find(consultation.guide))).toContain('Within 2 weeks.')
		expect(words(find(investigations.guide))).toContain('The guide’s own words.')
		expect(words(find(first.guide))).toBe('Our definition.')
		expect(find(second.guide)?.attrs?.layer).toBe('copy')
		// No block id stands twice.
		const ids: string[] = []
		for (const body of drawn)
			if (body)
				walkNodes(body, (n) => {
					if (typeof n.attrs?.blockId === 'string') ids.push(n.attrs.blockId)
				})
		expect(new Set(ids).size).toBe(ids.length)
		// The workspace says where each box draws from.
		expect(
			guideSources(
				'cancer',
				core.sections.map((s) => ({ address: s.address, title: s.title, body: s.bodyJson })),
			)[consultation.guide],
		).toEqual({ address: '2.1', title: 'Signs and symptoms' })
	})
})
