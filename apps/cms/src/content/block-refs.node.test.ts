/**
 * A block shown by reference (L-8): resolved, a reference reads as its block, under its own
 * identity, with no id or Word id of the block's twice in the document; a reference whose
 * block is gone stays a reference; a reference is never itself a block another shows.
 */

import { describe, expect, it } from 'vitest'
import { blockTargets, refIdsIn, refsIn, withBlockRefs } from './block-refs.ts'
import { type JsonNode, parseBody } from './schema.ts'

const p = (id: string, text: string, source?: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id, ...(source ? { source } : {}) },
	content: [{ type: 'text', text }],
})
const ref = (id: string, to: string): JsonNode => ({
	type: 'blockRef',
	attrs: { blockId: id, ref: to },
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })

const geriatric: JsonNode = {
	type: 'box',
	attrs: {
		blockId: 'blk_box',
		kind: 'info',
		icon: '',
		family: '',
		variant: 'soft',
		source: '0A0A0A0A',
	},
	content: [p('blk_inner', 'Geriatric domains – in Supportive care (Principle)', '0B0B0B0B')],
}

describe('a block shown by reference (L-8)', () => {
	const targets = blockTargets(
		[
			{ address: '2.4', title: 'Supportive care', own: [geriatric] },
			{ address: '3.6', title: 'Supportive care', own: [ref('blk_r0', 'blk_box')] },
		],
		new Set(['blk_box', 'blk_r0']),
	)

	it('finds the blocks the references name, never a reference', () => {
		expect(Object.keys(targets)).toEqual(['blk_box'])
		expect(targets.blk_box).toMatchObject({ address: '2.4', title: 'Supportive care' })
	})

	it('reads as its block, under its own identity, with no id or Word id twice', () => {
		const body = doc(p('blk_a', 'Before.'), ref('blk_r1', 'blk_box'))
		expect(refsIn(body)).toEqual(['blk_box'])
		expect(refIdsIn(body)).toEqual(new Set(['blk_r1']))
		const shown = withBlockRefs(body, targets)
		const box = shown?.content?.[1]
		expect(box?.type).toBe('box')
		expect(box?.attrs?.blockId).toBe('blk_r1')
		expect(box?.attrs?.source).toBeUndefined()
		expect(box?.content?.[0]?.attrs?.blockId).toBeUndefined()
		expect(box?.content?.[0]?.attrs?.source).toBeUndefined()
		expect(JSON.stringify(shown)).toContain('Geriatric domains – in Supportive care (Principle)')
		expect(() => parseBody(shown ?? doc())).not.toThrow()
	})

	it('stays a reference where its block is gone', () => {
		const body = doc(ref('blk_r2', 'blk_gone'))
		expect(withBlockRefs(body, targets)).toEqual(body)
		expect(refsIn(withBlockRefs(body, targets))).toEqual(['blk_gone'])
	})
})
