/**
 * Block layering (decisions 161–164, 179): a pathway section is core with the pathway's
 * layers laid over it, by block id, and an edited section folds back into layers.
 */

import { describe, expect, it } from 'vitest'
import {
	acknowledged,
	asksPathway,
	driftOf,
	type Layers,
	layerCounts,
	layerReportOf,
	layersFromFull,
	layersOf,
	noLayers,
	overlay,
	wholeCopy,
} from './layers.ts'
import { type JsonNode, parseBody } from './schema.ts'

const text = (t: string, marks?: JsonNode['marks']): JsonNode =>
	marks ? { type: 'text', text: t, marks } : { type: 'text', text: t }
const p = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content,
})
const item = (id: string, words: string): JsonNode => ({
	type: 'list',
	attrs: { blockId: id, kind: 'bullet' },
	content: [p(`${id}_p`, text(words))],
})
const box = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'box',
	attrs: { blockId: id, kind: 'info', icon: '', family: '', variant: 'soft' },
	content,
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const slot = (t: string): JsonNode => text(t, [{ type: 'placeholder', attrs: { label: t } }])

/** The words of a body, block by block, with each block's layer when it has one. */
const shape = (n: JsonNode): unknown => {
	if (n.type === 'text') return n.text
	const inner = (n.content ?? []).map(shape)
	const layer = n.attrs?.layer
	if (n.type === 'paragraph') return `${layer ? `${layer}:` : ''}${inner.join('')}`
	return [layer ? `${n.type}/${layer}` : n.type, ...inner]
}

const core = doc(
	p('blk_intro', text('The following should be investigated:')),
	box(
		'blk_box',
		item('blk_a', 'positive iFOBT'),
		item('blk_b', 'unexplained anaemia'),
		item('blk_c', 'weight loss'),
	),
	p(
		'blk_rate',
		slot('x%'),
		text(' of cases of '),
		slot('[cancer type]'),
		text(' present as an emergency.'),
	),
)

/** The edited body folded and laid over again: the layers survive the editor. */
const roundTrip = (layers: Layers): Layers =>
	layersOf(overlay(core, layers, 'edit').body, core, layers)

describe('a pathway’s words to readers on core blocks (P-3)', () => {
	it('survive the editor while the block stays left out, and go when it returns', () => {
		const layers: Layers = {
			...noLayers(),
			omitted: ['blk_rate'],
			forReaders: { blk_rate: 'Not measured for this group.', blk_gone: 'Stale.' },
		}
		expect(roundTrip(layers).forReaders).toEqual({ blk_rate: 'Not measured for this group.' })
		// Restored to core, the block carries no note.
		expect(roundTrip({ ...layers, omitted: [] }).forReaders).toBeUndefined()
		// What a reader of the pathway sees is unchanged by a note.
		expect(overlay(core, layers, 'read').body).toEqual(
			overlay(core, { ...layers, forReaders: undefined }, 'read').body,
		)
	})
})

describe('laying a pathway over core', () => {
	it('with no layers, reads as core and edits as core, every block locked', () => {
		expect(overlay(core, noLayers(), 'read').body).toEqual(core)
		const edit = overlay(core, noLayers(), 'edit').body
		expect(shape(edit)).toEqual([
			'doc',
			'core:The following should be investigated:',
			[
				'box/core',
				['list/core', 'core:positive iFOBT'],
				['list/core', 'core:unexplained anaemia'],
				['list/core', 'core:weight loss'],
			],
			'core:x% of cases of [cancer type] present as an emergency.',
		])
		expect(roundTrip(noLayers())).toEqual(noLayers())
	})

	it('leaves out an omitted block when read, and shows it struck while editing', () => {
		const layers: Layers = { ...noLayers(), omitted: ['blk_b'] }
		expect(shape(overlay(core, layers, 'read').body)).toEqual([
			'doc',
			'The following should be investigated:',
			['box', ['list', 'positive iFOBT'], ['list', 'weight loss']],
			'x% of cases of [cancer type] present as an emergency.',
		])
		const edit = overlay(core, layers, 'edit').body
		expect(JSON.stringify(shape(edit))).toContain('"list/omitted","core:unexplained anaemia"')
		expect(roundTrip(layers)).toEqual(layers)
	})

	it('places the pathway’s blocks after a core block and at the start of a container', () => {
		const layers: Layers = {
			...noLayers(),
			// In reading order, as folding records them.
			inserts: [
				{
					parent: 'blk_box',
					after: null,
					nodes: [p('blk_lead', text('For colorectal cancer:'))],
					base: { after: null, node: null },
				},
				{
					parent: 'blk_box',
					after: 'blk_a',
					nodes: [item('blk_new', 'rectal bleeding')],
					base: { after: 'blk_a', node: item('blk_a', 'positive iFOBT') },
				},
			],
		}
		expect(shape(overlay(core, layers, 'read').body)).toEqual([
			'doc',
			'The following should be investigated:',
			[
				'box',
				'For colorectal cancer:',
				['list', 'positive iFOBT'],
				['list', 'rectal bleeding'],
				['list', 'unexplained anaemia'],
				['list', 'weight loss'],
			],
			'x% of cases of [cancer type] present as an emergency.',
		])
		const edit = shape(overlay(core, layers, 'edit').body)
		// The pathway's own blocks carry no layer: they are its to edit.
		expect(JSON.stringify(edit)).toContain('["list","rectal bleeding"]')
		expect(roundTrip(layers)).toEqual(layers)
	})

	it('a fill stands in for the slot’s block, keeping its id and what core said', () => {
		const filled = p(
			'blk_rate',
			text('20% of cases of '),
			slot('[cancer type]'),
			text(' present as an emergency.'),
		)
		const coreRate = core.content?.[2] ?? null
		const layers: Layers = {
			...noLayers(),
			copies: [
				{
					of: 'blk_rate',
					kind: 'fill',
					node: filled,
					base: coreRate,
					parent: null,
					after: 'blk_box',
				},
			],
		}
		const edit = overlay(core, layers, 'edit').body
		expect(shape(edit)).toContain('fill:20% of cases of [cancer type] present as an emergency.')
		expect(roundTrip(layers)).toEqual(layers)
		expect(driftOf(core, layers, 'colorectal cancer')).toEqual([])
	})

	it('a core change reaches the pathway, and one under its copy is shown until seen', () => {
		const own = p('blk_intro', text('These should be investigated promptly:'))
		const layers: Layers = {
			...noLayers(),
			copies: [
				{
					of: 'blk_intro',
					kind: 'copy',
					node: own,
					base: core.content?.[0] ?? null,
					parent: null,
					after: null,
				},
			],
		}
		const changed = doc(
			p('blk_intro', text('The following signs should be investigated:')),
			box('blk_box', item('blk_a', 'positive iFOBT'), item('blk_d', 'new core item')),
			core.content?.[2] ?? p('blk_x'),
		)
		const read = shape(overlay(changed, layers, 'read').body)
		expect(JSON.stringify(read)).toContain('new core item')
		expect(JSON.stringify(read)).toContain('These should be investigated promptly:')
		const drift = driftOf(changed, layers, 'colorectal cancer')
		expect(drift.map((d) => [d.kind, d.blockId])).toEqual([['copy', 'blk_intro']])
		expect(
			driftOf(changed, acknowledged(changed, layers, 'blk_intro'), 'colorectal cancer'),
		).toEqual([])
	})

	it('an insert whose block core removed moves to the end of its container, and is shown', () => {
		const layers: Layers = {
			...noLayers(),
			inserts: [
				{
					parent: 'blk_box',
					after: 'blk_b',
					nodes: [item('blk_new', 'rectal bleeding')],
					base: { after: 'blk_b', node: item('blk_b', 'unexplained anaemia') },
				},
			],
		}
		const without = doc(
			core.content?.[0] ?? p('x'),
			box('blk_box', item('blk_a', 'positive iFOBT')),
		)
		expect(shape(overlay(without, layers, 'read').body)).toEqual([
			'doc',
			'The following should be investigated:',
			['box', ['list', 'positive iFOBT'], ['list', 'rectal bleeding']],
		])
		expect(driftOf(without, layers, 's').map((d) => [d.kind, d.blockId, d.now])).toEqual([
			['insert', 'blk_new', null],
		])
		// Folded again, it stays shown until it is seen.
		const again = layersOf(overlay(without, layers, 'edit').body, without, layers)
		expect(driftOf(without, again, 's')).toHaveLength(1)
	})

	it('what the pathway put inside a block it then left out goes and comes back with it', () => {
		const layers: Layers = {
			omitted: ['blk_box'],
			copies: [],
			inserts: [
				{
					parent: 'blk_box',
					after: 'blk_c',
					nodes: [item('blk_new', 'rectal bleeding')],
					base: { after: 'blk_c', node: item('blk_c', 'weight loss') },
				},
			],
		}
		expect(JSON.stringify(shape(overlay(core, layers, 'read').body))).not.toContain(
			'rectal bleeding',
		)
		expect(JSON.stringify(shape(overlay(core, layers, 'edit').body))).toContain('rectal bleeding')
		expect(roundTrip(layers)).toEqual(layers)
	})

	it('a group of alternatives left with one reads as that alternative', () => {
		const variant = (id: string, words: string): JsonNode => ({
			type: 'variant',
			attrs: { blockId: id },
			content: [p(`${id}_p`, text(words))],
		})
		const withChoice = doc({
			type: 'variants',
			attrs: { blockId: 'blk_vs' },
			content: [variant('blk_v1', 'promptly triaged'), variant('blk_v2', 'immediately assessed')],
		})
		const layers: Layers = { ...noLayers(), omitted: ['blk_v2'] }
		expect(shape(overlay(withChoice, layers, 'read').body)).toEqual(['doc', 'promptly triaged'])
	})

	it('a row added to a core table is the pathway’s row, not a copy of the table', () => {
		const cell = (id: string, words: string): JsonNode => ({
			type: 'tableCell',
			attrs: { blockId: id },
			content: [p(`${id}_p`, text(words))],
		})
		const row = (id: string, words: string): JsonNode => ({
			type: 'tableRow',
			attrs: { blockId: id },
			content: [cell(`${id}_c`, words)],
		})
		const table = doc({
			type: 'table',
			attrs: { blockId: 'blk_t' },
			content: [row('blk_r1', 'Surgery')],
		})
		const edited = overlay(table, noLayers(), 'edit').body
		const tableNode = edited.content?.[0]
		const withRow: JsonNode = {
			...edited,
			content: [
				{
					...(tableNode as JsonNode),
					content: [...(tableNode?.content ?? []), row('blk_r2', 'Radiation therapy')],
				},
			],
		}
		const layers = layersOf(withRow, table, noLayers())
		expect(layers.copies).toEqual([])
		expect(layers.inserts.map((i) => [i.parent, i.after])).toEqual([['blk_t', 'blk_r1']])
		expect(() => parseBody(overlay(table, layers, 'read').body)).not.toThrow()
	})
})

describe('a body made outside the editor, as layers over core', () => {
	it('reads the subject filled as core’s, a slot filled as a fill, other words as a copy', () => {
		const migrated = doc(
			p('blk_intro', text('These should be investigated promptly:')),
			box(
				'blk_box',
				item('blk_a', 'positive iFOBT'),
				item('blk_new', 'rectal bleeding'),
				item('blk_c', 'weight loss'),
			),
			p('blk_rate', text('20% of cases of colorectal cancer present as an emergency.')),
		)
		const { layers, moved } = layersFromFull(migrated, core, 'colorectal cancer')
		expect(moved).toBe(0)
		expect(layers.omitted).toEqual(['blk_b'])
		expect(layers.copies.map((c) => [c.of, c.kind])).toEqual([
			['blk_intro', 'copy'],
			['blk_rate', 'fill'],
		])
		expect(layers.inserts.map((i) => [i.parent, i.after, i.nodes.length])).toEqual([
			['blk_box', 'blk_a', 1],
		])
		// Laid back over core, it reads as the migration did.
		expect(shape(overlay(core, layers, 'read').body)).toEqual(shape(migrated))
	})

	it('the subject filled where core has its placeholder is still core’s block', () => {
		const migrated = doc(
			core.content?.[0] ?? p('x'),
			core.content?.[1] ?? p('x'),
			p('blk_rate', slot('x%'), text(' of cases of colorectal cancer present as an emergency.')),
		)
		expect(layersFromFull(migrated, core, 'colorectal cancer').layers).toEqual(noLayers())
	})

	it('a core block moved inside a block of the pathway’s own is the pathway’s there', () => {
		const migrated = doc(
			box('blk_mine', p('blk_intro', text('The following should be investigated:'))),
			core.content?.[1] ?? p('x'),
			core.content?.[2] ?? p('x'),
		)
		const { layers, moved } = layersFromFull(migrated, core, 'colorectal cancer')
		expect(moved).toBe(1)
		expect(layers.omitted).toEqual(['blk_intro'])
		expect(JSON.stringify(layers.inserts[0]?.nodes)).toContain('blk_intro_moved')
	})
})

describe('shared core content and the pathway’s own (decision 186)', () => {
	it('a section is the pathway’s to write where the template asks it: notes, a slot, a developer box', () => {
		const plain = doc(p('blk_x', text('Every pathway reads this.')))
		expect(asksPathway(plain, [])).toBe(false)
		// The subject fills itself: it asks the pathway nothing.
		expect(asksPathway(doc(p('blk_y', slot('[cancer type]'))), [])).toBe(false)
		expect(asksPathway(doc(p('blk_z', slot('x%'))), [])).toBe(true)
		expect(asksPathway(plain, [{ id: 'note_1' }])).toBe(true)
		const developer: JsonNode = {
			type: 'box',
			attrs: { blockId: 'blk_d', kind: 'developer', icon: 'pen', family: '', variant: 'soft' },
			content: [p('blk_d1', text('Local services.'))],
		}
		expect(asksPathway(doc(developer), [])).toBe(true)
	})

	it('an own copy of the whole section copies every block, reading exactly as before', () => {
		const layers: Layers = {
			omitted: ['blk_b'],
			copies: [],
			inserts: [
				{
					parent: 'blk_box',
					after: 'blk_a',
					nodes: [item('blk_new', 'rectal bleeding')],
					base: { after: 'blk_a', node: item('blk_a', 'positive iFOBT') },
				},
				{
					parent: null,
					after: 'blk_intro',
					nodes: [p('blk_own', text('Our own line.'))],
					base: { after: 'blk_intro', node: core.content?.[0] ?? null },
				},
			],
		}
		const whole = wholeCopy(core, layers)
		expect(whole.copies.map((c) => [c.of, c.kind])).toEqual([
			['blk_intro', 'copy'],
			['blk_box', 'copy'],
			['blk_rate', 'copy'],
		])
		// What was inside the box (the left-out item, the added one) is the box's copy now.
		expect(whole.omitted).toEqual([])
		expect(whole.inserts.map((i) => [i.parent, i.after])).toEqual([[null, 'blk_intro']])
		expect(shape(overlay(core, whole, 'read').body)).toEqual(
			shape(overlay(core, layers, 'read').body),
		)
		// Each copy remembers core's block: a later core change under it is shown (164), as
		// under the line of its own that follows it.
		const changed = doc(
			p('blk_intro', text('Investigate the following:')),
			core.content?.[1] ?? p('x'),
			core.content?.[2] ?? p('x'),
		)
		expect(driftOf(changed, whole, 'colorectal cancer').map((d) => d.blockId)).toEqual([
			'blk_intro',
			'blk_own',
		])
	})

	it('in a section the pathway writes, a body made outside the editor fills, never copies', () => {
		const migrated = doc(
			p('blk_intro', text('These should be investigated promptly:')),
			core.content?.[1] ?? p('x'),
			core.content?.[2] ?? p('x'),
		)
		const shared = layersFromFull(migrated, core, 'colorectal cancer').layers
		expect(shared.copies.map((c) => c.kind)).toEqual(['copy'])
		const own = layersFromFull(migrated, core, 'colorectal cancer', { scaffold: true }).layers
		expect(own.copies.map((c) => c.kind)).toEqual(['fill'])
	})
})

describe('what a reviewer reads of a section’s layers', () => {
	it('lists what was left out, each copy against core, and flags additions outside the template’s places', () => {
		const layers: Layers = {
			omitted: ['blk_b'],
			copies: [
				{
					of: 'blk_intro',
					kind: 'copy',
					node: p('blk_intro', text('These should be investigated promptly:')),
					base: null,
					parent: null,
					after: null,
				},
			],
			inserts: [
				{
					parent: 'blk_box',
					after: 'blk_a',
					nodes: [item('blk_n', 'rectal bleeding')],
					base: { after: 'blk_a', node: null },
				},
				{
					parent: null,
					after: 'blk_rate',
					nodes: [p('blk_m', text('A closing remark.'))],
					base: { after: 'blk_rate', node: null },
				},
			],
		}
		// The template's note governs the box: an addition there is invited; one after the
		// last paragraph is not.
		const report = layerReportOf(core, layers, [{ anchor: 'blk_box' }])
		expect(report).toEqual({
			omitted: ['unexplained anaemia'],
			copies: [
				{
					kind: 'copy',
					words: 'These should be investigated promptly:',
					core: 'The following should be investigated:',
				},
			],
			inserts: [
				{ words: 'rectal bleeding', invited: true },
				{ words: 'A closing remark.', invited: false },
			],
		})
	})
})

describe('a section’s mark', () => {
	it('counts core blocks referenced, blocks written, own copies and omissions', () => {
		const layers: Layers = {
			omitted: ['blk_b'],
			copies: [
				{
					of: 'blk_rate',
					kind: 'fill',
					node: p('blk_rate', text('20%')),
					base: null,
					parent: null,
					after: null,
				},
				{
					of: 'blk_intro',
					kind: 'copy',
					node: p('blk_intro', text('x')),
					base: null,
					parent: null,
					after: null,
				},
			],
			inserts: [
				{
					parent: 'blk_box',
					after: 'blk_a',
					nodes: [item('blk_n1', 'a'), item('blk_n2', 'b')],
					base: { after: 'blk_a', node: null },
				},
			],
		}
		// Core's textblocks: intro, three items' paragraphs, rate. Intro and rate are the
		// pathway's; the omitted item's paragraph goes with it: two read as core's.
		expect(layerCounts(core, layers)).toEqual({ core: 2, written: 3, copies: 1, omitted: 1 })
	})
})
