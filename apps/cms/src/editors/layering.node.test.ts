/**
 * The editor's side of block layering (L-2): core's words locked, a pathway's own blocks
 * allowed among them, a slot filled by typing, and the moves. Over a real ProseMirror state
 * with the content schema, as the editor holds a pathway's shared section.
 */

import { EditorState, TextSelection, type Transaction } from '@prosekit/pm/state'
import { describe, expect, it } from 'vitest'
import { layersOf, noLayers, overlay } from '#/content/layers.ts'
import { contentSchema, type JsonNode, jsonOf } from '#/content/schema.ts'
import { addAfter, coreLockPlugin, moveTarget, omit, restore, takeCopy } from './layering.ts'

const text = (t: string, marks?: JsonNode['marks']): JsonNode =>
	marks ? { type: 'text', text: t, marks } : { type: 'text', text: t }
const p = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content,
})
const core: JsonNode = {
	type: 'doc',
	content: [
		p('blk_lead', text('Everyone should be offered screening.')),
		p(
			'blk_rate',
			text('x%', [{ type: 'placeholder', attrs: { label: 'x%' } }]),
			text(' of cases present as an emergency.'),
		),
	],
}

/** The section as the editor opens it: core with no layers, every block locked. */
const opened = (): EditorState =>
	EditorState.create({
		doc: contentSchema.nodeFromJSON(overlay(core, noLayers(), 'edit').body),
		plugins: [coreLockPlugin()],
	})

/** The position just inside the block with this id. */
const inside = (state: EditorState, id: string): number => {
	let at = -1
	state.doc.descendants((node, pos) => {
		if (at < 0 && node.attrs.blockId === id) at = pos + 1
		return at < 0
	})
	return at
}
const caretIn = (state: EditorState, id: string): EditorState =>
	state.apply(state.tr.setSelection(TextSelection.create(state.doc, inside(state, id) + 2)))
const words = (state: EditorState): string[] =>
	(jsonOf(state.doc).content ?? []).map(
		(n) => `${n.attrs?.layer ?? 'own'}:${(n.content ?? []).map((t) => t.text).join('')}`,
	)
const apply = (state: EditorState, tr: Transaction | null): EditorState =>
	tr ? state.apply(tr) : state

describe('the lock', () => {
	it('refuses typing over core’s words, and deleting a core block', () => {
		const state = opened()
		const typed = state.apply(state.tr.insertText('ZZZ', inside(state, 'blk_lead') + 3))
		expect(words(typed)).toEqual(words(state))
		const lead = state.doc.child(0)
		const deleted = state.apply(state.tr.delete(0, lead.nodeSize))
		expect(words(deleted)).toEqual(words(state))
	})

	it('takes a block of the pathway’s own between core’s blocks', () => {
		const state = opened()
		const lead = state.doc.child(0)
		const own = contentSchema.nodes.paragraph?.create(null, contentSchema.text('Our own line.'))
		if (!own) throw new Error('no paragraph')
		const next = state.apply(state.tr.insert(lead.nodeSize, own))
		expect(words(next)).toEqual([
			'core:Everyone should be offered screening.',
			'own:Our own line.',
			'core:x% of cases present as an emergency.',
		])
		// And it folds into an insert after the block it follows.
		const layers = layersOf(jsonOf(next.doc), core, noLayers())
		expect(layers.inserts.map((i) => [i.after, i.nodes.length])).toEqual([['blk_lead', 1]])
	})

	it('lets a slot be written in, and makes its block the pathway’s fill', () => {
		const state = opened()
		const from = inside(state, 'blk_rate')
		const next = state.apply(state.tr.insertText('20%', from, from + 2))
		expect(words(next)[1]).toBe('fill:20% of cases present as an emergency.')
		const layers = layersOf(jsonOf(next.doc), core, noLayers())
		expect(layers.copies.map((c) => [c.of, c.kind])).toEqual([['blk_rate', 'fill']])
	})

	it('in a section the template hands the pathway (decision 186), every core block takes its words', () => {
		const state = EditorState.create({
			doc: contentSchema.nodeFromJSON(overlay(core, noLayers(), 'edit').body),
			plugins: [coreLockPlugin({ scaffold: true })],
		})
		const next = state.apply(state.tr.insertText('For bowel cancer, ', inside(state, 'blk_lead')))
		expect(words(next)[0]).toBe('fill:For bowel cancer, Everyone should be offered screening.')
		const layers = layersOf(jsonOf(next.doc), core, noLayers())
		expect(layers.copies.map((c) => [c.of, c.kind])).toEqual([['blk_lead', 'fill']])
		// Leaving a block out is still a move, never a deletion.
		const lead = state.doc.child(0)
		expect(words(state.apply(state.tr.delete(0, lead.nodeSize)))).toEqual(words(state))
	})

	it('never refuses a change that arrives from the shared document', () => {
		const state = opened()
		const tr = state.tr.insertText('Remote ', inside(state, 'blk_lead')).setMeta('y-sync$', {})
		expect(words(state.apply(tr))[0]).toBe('core:Remote Everyone should be offered screening.')
	})
})

describe('the moves', () => {
	it('leaves a core block out and brings it back', () => {
		let state = caretIn(opened(), 'blk_lead')
		const target = moveTarget(state)
		expect(target?.layer).toBe('core')
		state = apply(state, target ? omit(state, target) : null)
		expect(words(state)[0]).toBe('omitted:Everyone should be offered screening.')
		expect(layersOf(jsonOf(state.doc), core, noLayers()).omitted).toEqual(['blk_lead'])
		state = caretIn(state, 'blk_lead')
		const again = moveTarget(state)
		state = apply(state, again ? restore(state, again) : null)
		expect(words(state)[0]).toBe('core:Everyone should be offered screening.')
	})

	it('takes an own copy, whose words can then be changed', () => {
		let state = caretIn(opened(), 'blk_lead')
		const target = moveTarget(state)
		state = apply(state, target ? takeCopy(state, target) : null)
		state = state.apply(state.tr.insertText('Adapted: ', inside(state, 'blk_lead')))
		expect(words(state)[0]).toBe('copy:Adapted: Everyone should be offered screening.')
		const layers = layersOf(jsonOf(state.doc), core, noLayers())
		expect(layers.copies.map((c) => [c.of, c.kind])).toEqual([['blk_lead', 'copy']])
	})

	it('adds a block of the pathway’s own after a core block, the caret in it', () => {
		let state = caretIn(opened(), 'blk_lead')
		const target = moveTarget(state)
		state = apply(state, target ? addAfter(state, target) : null)
		state = state.apply(state.tr.insertText('Written here.'))
		expect(words(state)).toEqual([
			'core:Everyone should be offered screening.',
			'own:Written here.',
			'core:x% of cases present as an emergency.',
		])
	})
})
