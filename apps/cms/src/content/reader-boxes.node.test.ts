import { describe, expect, it } from 'vitest'
import { inlineText } from './derived.ts'
import { blockingPlaceholders, publishBody } from './publish.ts'
import { indexBoxes, readerBoxes, type TemplateBoxes } from './reader-boxes.ts'
import { emptyBody, type JsonNode, parseBody } from './schema.ts'

const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const text = (text: string): JsonNode => ({ type: 'text', text })
const p = (blockId: string, ...content: JsonNode[]): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: `blk_${blockId}` },
	content,
})
const pen = (...content: JsonNode[]): JsonNode => ({
	type: 'box',
	attrs: { kind: 'developer', icon: 'pen', blockId: 'blk_box' },
	content,
})
const blank: JsonNode = {
	type: 'text',
	text: '[population group]',
	marks: [{ type: 'placeholder', attrs: { label: '[population group]' } }],
}
const lead = p('prompt', text('Points to consider for '), blank, text(':'))
const subject = 'this group'
const core = doc(pen(lead))
function sources(template: JsonNode, anchor = 'prompt') {
	const boxes: TemplateBoxes = new Map()
	indexBoxes(boxes, template, [
		{
			id: 'note',
			anchor: `blk_${anchor}`,
			at: 'after',
			content: [p('note', text('List the points to consider'))],
		},
	])
	return boxes
}

describe('pathway author boxes on a reading page', () => {
	it('omits an untouched request for a list, even when the subject has been filled', () => {
		const own = p('answer', text('The pathway’s answer'))
		const draft = doc(own, pen(lead))
		const frozen = publishBody(draft, subject)
		const original = JSON.stringify(frozen)
		expect(readerBoxes(frozen, subject, sources(core))).toEqual(doc(own))
		expect(readerBoxes(publishBody(core, subject), subject, sources(core))).toEqual(emptyBody())
		expect(JSON.stringify(frozen)).toBe(original)
		expect(publishBody(draft, subject, 'template')).toBe(draft)
	})
	it('recognises a list request after a subject field without a colon, keeping complete sentences and answers', () => {
		const request = p('prompt', text('Support for '), blank, text(' may require'))
		const template = doc(pen(request))
		const apply = (original: JsonNode, body = original) =>
			readerBoxes(publishBody(body, subject), subject, sources(original))
		expect(apply(template)).toEqual(emptyBody())
		const sentence = doc(pen(p('prompt', text('Support for '), blank, text(' varies.'))))
		expect(inlineText(apply(sentence) ?? emptyBody())).toBe('Support for this group varies.')
		const heading = doc(pen(p('prompt', text('Available support'))))
		expect(inlineText(apply(heading) ?? emptyBody())).toBe('Available support')
		const filled = doc(
			pen(request, {
				type: 'list',
				attrs: { kind: 'bullet' },
				content: [p('item', text('An answer'))],
			}),
		)
		expect(apply(template, filled)?.content?.[0]?.content?.map(inlineText)).toEqual([
			'Support for this group may require',
			'An answer',
		])
	})
	it('keeps all the words when the pathway has filled the box, and retains the original ids', () => {
		const filled = publishBody(doc(pen(lead, p('answer', text('Already filled')))), subject)
		const result = readerBoxes(filled, subject, sources(core))
		expect(result?.content?.[0]?.attrs).toMatchObject({
			blockId: 'blk_box',
			kind: 'plain',
			icon: '',
		})
		expect(result?.content?.[0]?.content).toEqual(filled?.content?.[0]?.content)
		expect(() => parseBody(result)).not.toThrow()
	})
	it('does not assume a colon is a prompt without the matching template box and note', () => {
		const frozen = publishBody(core, subject)
		for (const boxes of [
			new Map(),
			sources(core, 'unrelated'),
			sources(doc(pen(p('prompt', text('Other:'))))),
		])
			expect(readerBoxes(frozen, subject, boxes)?.content?.[0]?.content).toEqual(
				frozen?.content?.[0]?.content,
			)
	})
	it('keeps drawn timeframes, ordinary text and lists still inside the template box', () => {
		const answer = p('item', text('A complete statement.'))
		const timeframe: JsonNode = {
			type: 'timeframe',
			content: [{ type: 'carePoint', content: [text('Care point')] }, answer],
		}
		const list: JsonNode = { type: 'list', attrs: { kind: 'bullet' }, content: [answer] }
		for (const item of [timeframe, list]) {
			const document = doc(pen(lead, item))
			const frozen = publishBody(document, subject)
			expect(readerBoxes(frozen, subject, sources(document))?.content?.[0]?.content).toEqual(
				frozen?.content?.[0]?.content,
			)
		}
		const mixed = doc(pen(lead, answer))
		expect(
			inlineText(readerBoxes(publishBody(mixed, subject), subject, sources(mixed)) ?? emptyBody()),
		).toContain('A complete statement.')
	})
	it('keeps unresolved fields visible to publication checks even when omitted from the reading', () => {
		const field: JsonNode = {
			type: 'text',
			text: '[supply detail]',
			marks: [{ type: 'placeholder', attrs: { label: '[supply detail]' } }],
		}
		const template = doc(pen(p('prompt', field)))
		const source = publishBody(template, subject)
		expect(readerBoxes(source, subject, sources(template))).toEqual(emptyBody())
		expect(blockingPlaceholders(source)).toBe(1)
	})
})
