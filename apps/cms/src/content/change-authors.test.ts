/**
 * Who changed what in a pathway's section shared with core (L-4): the pathway's changes read
 * from its layers then and now, core's from core's words then and now where the pathway reads
 * them as core's; before a first edition, core's blocks are core's and the layers the
 * pathway's. And the review diff carries each change's author on its marks.
 */

import { describe, expect, it } from 'vitest'
import { changeAuthors } from './change-authors.ts'
import { annotateChanges } from './diff.ts'
import { type Layers, layeredBody, noLayers } from './layers.ts'
import type { JsonNode } from './schema.ts'

const p = (id: string, text: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content: [{ type: 'text', text }],
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })

const coreThen = doc(
	p('blk_a', 'Refer within two weeks.'),
	p('blk_b', 'Discuss family history.'),
	p('blk_c', 'Offer screening.'),
	p('blk_d', 'Record the stage.'),
)
// Core since: a changed its words, d is gone, e is new.
const coreNow = doc(
	p('blk_a', 'Refer within four weeks.'),
	p('blk_b', 'Discuss family history.'),
	p('blk_c', 'Offer screening.'),
	p('blk_e', 'Check performance status.'),
)

const layersThen: Layers = {
	omitted: ['blk_c'],
	copies: [],
	inserts: [
		{
			parent: null,
			after: 'blk_b',
			nodes: [p('blk_own1', 'Our first line.')],
			base: { after: 'blk_b', node: null },
		},
	],
}
// The pathway since: restored c, took its own copy of b, changed its own line, added another.
const layersNow: Layers = {
	omitted: [],
	copies: [
		{
			of: 'blk_b',
			kind: 'copy',
			node: p('blk_b', 'Discuss family history over three generations.'),
			base: p('blk_b', 'Discuss family history.'),
			parent: null,
			after: 'blk_a',
		},
	],
	inserts: [
		{
			parent: null,
			after: 'blk_b',
			nodes: [p('blk_own1', 'Our first line, revised.'), p('blk_own2', 'Our second line.')],
			base: { after: 'blk_b', node: null },
		},
	],
}

const marked = (body: JsonNode, mark: string): { text: string; by: unknown }[] => {
	const out: { text: string; by: unknown }[] = []
	const walk = (n: JsonNode) => {
		const m = n.marks?.find((k) => k.type === mark)
		if (n.type === 'text' && m) out.push({ text: n.text ?? '', by: m.attrs?.by ?? null })
		for (const c of n.content ?? []) walk(c)
	}
	walk(body)
	return out
}

describe('who changed what (L-4)', () => {
	it('tells core’s changes from the pathway’s since its last edition', () => {
		const { changes, byBlock } = changeAuthors({
			published: { core: coreThen, layers: layersThen },
			now: { core: coreNow, layers: layersNow },
			subject: 'colorectal cancer',
		})
		const said = changes.map((c) => `${c.by} ${c.kind} ${c.blockId}`).sort()
		expect(said).toEqual(
			[
				'core added blk_e',
				'core changed blk_a',
				'core removed blk_d',
				'pathway added blk_own2',
				'pathway changed blk_own1',
				'pathway own copy blk_b',
				'pathway restored blk_c',
			].sort(),
		)
		expect(byBlock).toMatchObject({
			blk_a: 'core',
			blk_d: 'core',
			blk_e: 'core',
			blk_b: 'pathway',
			blk_c: 'pathway',
			blk_own1: 'pathway',
			blk_own2: 'pathway',
		})
		const copy = changes.find((c) => c.kind === 'own copy')
		expect(copy).toMatchObject({
			was: 'Discuss family history.',
			now: 'Discuss family history over three generations.',
		})
	})

	it('before a first edition: core’s blocks are core’s, the layers the pathway’s', () => {
		const { changes, byBlock } = changeAuthors({
			published: null,
			now: { core: coreNow, layers: layersNow },
			subject: 'colorectal cancer',
		})
		expect(changes.every((c) => c.by === 'pathway')).toBe(true)
		expect(changes.map((c) => c.kind).sort()).toEqual(['added', 'added', 'own copy'])
		expect(byBlock).toMatchObject({
			blk_a: 'core',
			blk_c: 'core',
			blk_e: 'core',
			blk_b: 'pathway',
			blk_own1: 'pathway',
			blk_own2: 'pathway',
		})
	})

	it('reads nothing as changed where nothing changed', () => {
		const same = changeAuthors({
			published: { core: coreNow, layers: layersNow },
			now: { core: coreNow, layers: layersNow },
			subject: 'colorectal cancer',
		})
		expect(same.changes).toEqual([])
	})

	it('carries each change’s author on the review diff’s marks', () => {
		const before = layeredBody(coreThen, layersThen)
		const after = layeredBody(coreNow, layersNow)
		const { byBlock } = changeAuthors({
			published: { core: coreThen, layers: layersThen },
			now: { core: coreNow, layers: layersNow },
			subject: 'colorectal cancer',
		})
		const { body, changed } = annotateChanges(before, after, (id) => byBlock[id] ?? null)
		expect(changed).toBe(true)
		const inserted = marked(body, 'insertion')
		const deleted = marked(body, 'deletion')
		// Core changed "two" to "four" and added a block; the pathway added and changed its own.
		expect(inserted.find((m) => m.text.includes('four'))?.by).toBe('core')
		expect(inserted.find((m) => m.text.includes('performance'))?.by).toBe('core')
		expect(inserted.find((m) => m.text.includes('second'))?.by).toBe('pathway')
		expect(inserted.find((m) => m.text.includes('three generations'))?.by).toBe('pathway')
		expect(deleted.find((m) => m.text.includes('two'))?.by).toBe('core')
		expect(deleted.find((m) => m.text.includes('Record the stage'))?.by).toBe('core')
		// Unattributed elsewhere: the default is unknown, never a guess.
		const plain = annotateChanges(before, after)
		expect(marked(plain.body, 'insertion').every((m) => m.by === null)).toBe(true)
	})

	it('reads a section the pathway held as its own copy then, core’s again now, as the pathway’s act', () => {
		const { changes, byBlock } = changeAuthors({
			published: 'own',
			now: { core: coreNow, layers: noLayers() },
			subject: 'colorectal cancer',
		})
		expect(changes).toEqual([
			{ by: 'pathway', kind: 'back to core', blockId: null, was: '', now: '' },
		])
		expect(Object.values(byBlock).every((by) => by === 'pathway')).toBe(true)
	})
})
