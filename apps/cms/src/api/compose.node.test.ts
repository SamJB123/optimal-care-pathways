/**
 * The layered reading (P-1, P-3, A-2): the cancer pathway is the spine; a population block
 * the reading already has, word for word, is shown once and marked as in that pathway too;
 * any other stands after its anchor, labelled; a core block a population left out is noted
 * not relevant; its own copy stands beside core's, noted as different; any number of
 * population pathways.
 */

import { describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { composeReading, type ReadingInput, type ReadingSection } from './compose.ts'

const p = (id: string, text: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content: [{ type: 'text', text }],
})
const section = (
	address: string,
	blocks: JsonNode[],
	more: Partial<ReadingSection> = {},
): ReadingSection => ({
	address,
	key: null,
	title: `Section ${address}`,
	printedNumber: address,
	parentAddress: null,
	body: { type: 'doc', content: blocks },
	owned: false,
	own: new Set(),
	leftOut: [],
	copies: new Map(),
	...more,
})
const words = (s: { blocks: { node: JsonNode }[] }) =>
	s.blocks.map((b) => b.node.content?.[0]?.text)

const cancer: ReadingInput = {
	slug: 'colorectal-cancer',
	subject: 'colorectal cancer',
	sections: [
		section('2.1', [p('c1', 'Refer within two weeks.'), p('k1', 'Colorectal words.')], {
			own: new Set(['k1']),
		}),
		section('3.1', [p('c2', 'Discuss family history.')]),
	],
}
const older: ReadingInput = {
	slug: 'older-people',
	subject: 'older people',
	sections: [
		section(
			'2.1',
			[
				p('pc1', 'Refer within two weeks.'),
				p('o1', 'Consider a geriatric assessment.'),
				p('copy', 'Refer within one week for frail people.'),
			],
			{
				own: new Set(['o1', 'copy']),
				copies: new Map([['copy', p('pc1', 'Refer within two weeks.')]]),
			},
		),
		section('3.1', [], {
			leftOut: [
				{ node: p('pc2', 'Discuss family history.'), note: 'Covered by the carer’s history.' },
			],
		}),
		section('9', [p('o9', 'Further considerations for older people.')], { own: new Set(['o9']) }),
	],
}
const aboriginal: ReadingInput = {
	slug: 'aboriginal-people',
	subject: 'Aboriginal and Torres Strait Islander people',
	sections: [
		section('2.1', [p('a1', 'Consider a geriatric assessment.')], { own: new Set(['a1']) }),
	],
}

describe('the layered reading', () => {
	const reading = composeReading(cancer, [older, aboriginal])
	const s21 = reading.find((s) => s.section.address === '2.1')
	const s31 = reading.find((s) => s.section.address === '3.1')

	it('shows a block both pathways hold once, marked as in both', () => {
		const shared = s21?.blocks.find((b) => b.node.content?.[0]?.text === 'Refer within two weeks.')
		expect(shared).toMatchObject({
			source: 'core',
			from: 'colorectal-cancer',
			alsoIn: ['older-people'],
		})
		expect(
			words(s21 ?? { blocks: [] }).filter((w) => w === 'Refer within two weeks.'),
		).toHaveLength(1)
	})

	it('stands a population block after its anchor, labelled by its pathway; a copy beside core’s', () => {
		expect(words(s21 ?? { blocks: [] })).toEqual([
			'Refer within two weeks.',
			'Refer within one week for frail people.',
			'Consider a geriatric assessment.',
			'Colorectal words.',
		])
		expect(s21?.blocks[1]).toMatchObject({ source: 'pathway', from: 'older-people' })
		expect(s21?.blocks[0]?.notes).toEqual([{ from: 'older-people', kind: 'differs', text: null }])
		// A second population pathway with the same words is the same block.
		expect(s21?.blocks[2]?.alsoIn).toEqual(['aboriginal-people'])
	})

	it('notes a core block a population pathway left out on that block', () => {
		expect(s31?.blocks[0]?.notes).toEqual([
			{ from: 'older-people', kind: 'not-relevant', text: 'Covered by the carer’s history.' },
		])
	})

	it('reads a population section with no counterpart after the spine, as its own', () => {
		expect(reading.at(-1)).toMatchObject({
			from: 'older-people',
			source: 'population',
			section: { address: '9' },
		})
	})
})
