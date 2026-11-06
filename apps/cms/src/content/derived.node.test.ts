/**
 * What a body holds open (content/derived.ts): a `variants` group (alternatives of which
 * the author keeps one) is a choice still to make, a kept alternative is not; drafting
 * guidance not ticked done is what the publish gate warns of.
 */

import { describe, expect, it } from 'vitest'
import { openChoicesIn, openGuidanceIn } from './derived.ts'
import type { JsonNode } from './schema.ts'

const text = (t: string, marks?: JsonNode['marks']): JsonNode => ({ type: 'text', text: t, marks })
const paragraph = (...content: JsonNode[]): JsonNode => ({ type: 'paragraph', content })
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const variants = (...alternatives: JsonNode[][]): JsonNode => ({
	type: 'variants',
	content: alternatives.map((content) => ({ type: 'variant', content })),
})

describe('open choices', () => {
	it('counts an unchosen alternatives group once, whatever stands around it', () => {
		const body = doc(
			{ type: 'guidance', attrs: { done: false }, content: [paragraph(text('Pick one.'))] },
			{ type: 'guidance', attrs: { done: true }, content: [paragraph(text('Done already.'))] },
			variants(
				[paragraph(text('Screening is offered from age 50.'))],
				[
					paragraph(
						text('Screening is not recommended for '),
						text('[cancer type]', [{ type: 'placeholder', attrs: { label: '[cancer type]' } }]),
					),
				],
			),
		)
		expect(openChoicesIn(body)).toBe(1)
	})

	it('a kept alternative leaves no choice open', () => {
		const body = doc(paragraph(text('Screening is not recommended.')))
		expect(openChoicesIn(body)).toBe(0)
		expect(openChoicesIn(null)).toBe(0)
	})

	it('a group nested in a box or a timeframe counts too', () => {
		const body = doc({
			type: 'box',
			attrs: { kind: 'developer', icon: 'pen', family: '', variant: 'soft' },
			content: [
				{ type: 'banner', attrs: { tone: 'band' }, content: [text('Population-based screening')] },
				variants([paragraph(text('A'))], [paragraph(text('B'))], [paragraph(text('C'))]),
			],
		})
		expect(openChoicesIn(body)).toBe(1)
	})
})

describe('open guidance', () => {
	it('counts the notes and guidance boxes not ticked done, and nothing else', () => {
		const body = doc(
			{ type: 'guidance', attrs: { done: false }, content: [paragraph(text('Pick one.'))] },
			{ type: 'guidance', attrs: { done: true }, content: [paragraph(text('Done already.'))] },
			// A slot and a choice are the gate's own items, not guidance.
			paragraph(text('[insert the lead clinician]', [{ type: 'placeholder', attrs: {} }])),
			variants([paragraph(text('A'))], [paragraph(text('B'))]),
		)
		const notes = [{}, { done: true }, { inline: true as const }]
		expect(openGuidanceIn(body, notes)).toBe(2)
		expect(openGuidanceIn(null, notes)).toBe(1)
		expect(openGuidanceIn(doc(paragraph(text('Written.'))), null)).toBe(0)
	})
})
