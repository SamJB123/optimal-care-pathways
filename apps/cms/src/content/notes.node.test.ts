/**
 * A section's notes (decision 177): the template's instructions leave the body, anchored
 * by block id to what they govern, and come back where they stood when the template is
 * printed as written.
 */

import { describe, expect, it } from 'vitest'
import { extractNotes, withNotes } from './notes.ts'
import type { JsonNode } from './schema.ts'

const text = (t: string, instruction = false): JsonNode =>
	instruction
		? { type: 'text', text: t, marks: [{ type: 'instruction' }] }
		: { type: 'text', text: t }
const p = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content,
})
const guidance = (words: string): JsonNode => ({
	type: 'guidance',
	attrs: { done: false },
	content: [{ type: 'paragraph', content: [text(words)] }],
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const box = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'box',
	attrs: { blockId: id, kind: 'developer', icon: 'pen', family: '', variant: 'soft' },
	content,
})
const ids = (i: number) => `note_${i}`
const words = (n: { content: JsonNode[] }): string =>
	JSON.stringify(n.content)
		.match(/"text":"([^"]*)"/g)
		?.map((m) => m.slice(8, -1))
		.join(' ') ?? ''

describe('extracting the notes', () => {
	it('anchors a note to the block after it, else before it, else its container, else the section', () => {
		const { body, notes } = extractNotes(
			doc(
				guidance('Before the first.'),
				p('blk_a', text('First.')),
				box('blk_box', p('blk_b', text('In the box.')), guidance('After, at the end of the box.')),
				box('blk_alone', guidance('Alone in its box.')),
			),
			ids,
		)
		expect(notes.map((n) => [words(n), n.anchor, n.at])).toEqual([
			['Before the first.', 'blk_a', 'before'],
			['After, at the end of the box.', 'blk_b', 'after'],
			// Its box leaves with it (nothing else was in it): the next block out, none, so
			// the box before it.
			['Alone in its box.', 'blk_box', 'after'],
		])
		// The body holds content only.
		expect(JSON.stringify(body)).not.toContain('guidance')
		expect(body.content?.map((n) => n.type)).toEqual(['paragraph', 'box'])
	})

	it('a section of nothing but instructions keeps one empty line, its note the section’s', () => {
		const { body, notes } = extractNotes(
			doc(guidance('List members of working group involved')),
			ids,
		)
		expect(notes[0]?.anchor).toBeNull()
		expect(body.content?.map((n) => n.type)).toEqual(['paragraph'])
	})

	it('a prompt in a sentence leaves the text and becomes its block’s inline note', () => {
		const { body, notes } = extractNotes(
			doc(p('blk_a', text('<Optional>', true), text(' Content migrated into new OCP template.'))),
			ids,
		)
		expect(notes).toEqual([
			{
				id: 'note_0',
				anchor: 'blk_a',
				at: 'in',
				inline: true,
				content: [{ type: 'paragraph', content: [{ type: 'text', text: '<Optional>' }] }],
				// Where it stood: at the start, with the space that left with it.
				stood: { offset: 0, content: [text('<Optional>', true), text(' ')] },
			},
		])
		// The sentence reads without it, the space after it gone with it.
		expect(JSON.stringify(body.content)).toBe(
			JSON.stringify([p('blk_a', text('Content migrated into new OCP template.'))]),
		)
	})

	it('a prompt inside a sentence knows where it stood, the spaces it took included', () => {
		const sentence = p(
			'blk_a',
			text('See the guide '),
			text('<insert name>', true),
			text(' and '),
			text('<insert link>', true),
			text('.'),
		)
		const { body, notes } = extractNotes(doc(sentence), ids)
		expect(JSON.stringify(body.content)).toBe(
			JSON.stringify([p('blk_a', text('See the guide'), text(' and'), text('.'))]),
		)
		expect(notes.map((n) => n.stood)).toEqual([
			{ offset: 13, content: [text(' '), text('<insert name>', true)] },
			{ offset: 17, content: [text(' '), text('<insert link>', true)] },
		])
	})

	it('a paragraph that was only a prompt leaves with its stop, and anchors as guidance does', () => {
		const { body, notes } = extractNotes(
			doc(
				p('blk_a', text('Surgery')),
				p('blk_b', text('<add categories if required>', true), text('.')),
			),
			ids,
		)
		expect(body.content?.map((n) => n.attrs?.blockId)).toEqual(['blk_a'])
		expect(notes[0]).toMatchObject({ anchor: 'blk_a', at: 'after' })
		expect(notes[0]?.inline).toBeUndefined()
	})

	it('guidance blocks side by side are one note', () => {
		const { notes } = extractNotes(
			doc(guidance('List the guidelines.'), guidance('Include hyperlinks.'), p('blk_a', text('x'))),
			ids,
		)
		expect(notes).toHaveLength(1)
		expect(words(notes[0] ?? { content: [] })).toBe('List the guidelines. Include hyperlinks.')
	})
})

describe('printing the template as written', () => {
	it('puts every note back where it stood', () => {
		const source = doc(
			guidance('Before the first.'),
			p('blk_a', text('First.')),
			box('blk_box', p('blk_b', text('In the box.')), guidance('After, at the end of the box.')),
		)
		const { body, notes } = extractNotes(source, ids)
		const back = withNotes(body, notes)
		const shape = (n: JsonNode): unknown =>
			n.type === 'text' ? n.text : [n.type, ...(n.content ?? []).map(shape)]
		expect(shape(back)).toEqual(shape(source))
	})

	it('puts every prompt back in its sentence, as it was', () => {
		const sentence = p(
			'blk_a',
			text('<Optional>', true),
			text(' See the guide '),
			text('<insert name>', true),
			text(' and '),
			text('<insert link>', true),
			text('.'),
		)
		const { body, notes } = extractNotes(doc(sentence), ids)
		const back = withNotes(body, notes)
		const words = (n: JsonNode): string =>
			(n.content ?? []).map((c) => (c.marks ? `{${c.text}}` : (c.text ?? ''))).join('')
		expect(back.content?.map(words)).toEqual([words(sentence)])
	})
})
