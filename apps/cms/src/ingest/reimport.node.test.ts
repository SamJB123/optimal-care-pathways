/**
 * Re-importing a newer Word draft (I-1, I-2): rows nobody touched since the last import take
 * the newer draft, rows the team worked on keep the team's work and are named when the newer
 * draft changed them too, and the report says what moved, block by block.
 */

import { describe, expect, it } from 'vitest'
import type { Layers } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'
import { type ReimportSection, reimportPlan } from './reimport.ts'

const p = (id: string, text: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content: [{ type: 'text', text }],
})
const layers = (over: Partial<Layers>): Layers => ({
	omitted: [],
	copies: [],
	inserts: [],
	...over,
})
const insert = (...nodes: JsonNode[]) => ({
	parent: null,
	after: 'blk_core',
	nodes,
	base: { after: 'blk_core', node: null },
})
const IMPORTED = 1000
const section = (id: string, over: Partial<ReimportSection>): ReimportSection => ({
	id,
	address: id,
	title: id,
	hidden: false,
	layersJson: null,
	bodyJson: null,
	updatedAt: IMPORTED,
	...over,
})

describe('a re-import of a newer Word draft', () => {
	const current = [
		section('a', { layersJson: layers({ inserts: [insert(p('blk_1', 'Our line.'))] }) }),
		// The team has worked on b since the import.
		section('b', { layersJson: layers({ omitted: ['blk_x'] }), updatedAt: IMPORTED + 50 }),
		section('c', {}),
		section('gone', { layersJson: layers({ inserts: [insert(p('blk_g', 'Dropped.'))] }) }),
	]
	const next = [
		section('a', {
			layersJson: layers({
				omitted: ['blk_core2'],
				inserts: [insert(p('blk_1', 'Our line, revised.'), p('blk_2', 'A new line.'))],
			}),
			updatedAt: null,
		}),
		section('b', { layersJson: layers({ omitted: ['blk_y'] }), updatedAt: null }),
		section('c', { updatedAt: null }),
		section('new', { updatedAt: null }),
	]
	const plan = reimportPlan({
		current,
		next,
		importedAt: IMPORTED,
		subject: 'bowel cancer',
		comments: {
			current: [
				{ key: 'docx:x:1', resolved: false },
				{ key: 'docx:x:2', resolved: false },
			],
			next: [
				{ key: 'docx:x:1', resolved: true },
				{ key: 'docx:x:3', resolved: false },
			],
		},
		references: { current: ['r1'], next: ['r1', 'r2'] },
	})
	const of = (id: string) => plan.sections.find((s) => s.id === id)

	it('updates an untouched section and says what moved in it, block by block', () => {
		expect(of('a')?.action).toBe('updated')
		expect(
			of('a')
				?.blocks.map((b) => `${b.kind} ${b.blockId}`)
				.sort(),
		).toEqual(['left out blk_core2', 'changed blk_1', 'added blk_2'].sort())
	})

	it('keeps a section the team worked on, naming it where the newer draft changed it too', () => {
		expect(of('b')).toMatchObject({ action: 'kept', conflict: true })
	})

	it('adds what is new, hides what the draft no longer has, and leaves the rest', () => {
		expect(of('new')?.action).toBe('added')
		expect(of('gone')?.action).toBe('hidden')
		expect(of('c')).toBeUndefined()
		expect(plan.unchanged).toBe(1)
	})

	it('brings in new comments and references, and marks what was resolved since', () => {
		expect(plan.comments).toEqual({
			added: ['docx:x:3'],
			removed: ['docx:x:2'],
			resolved: ['docx:x:1'],
		})
		expect(plan.references).toEqual({ added: ['r2'], removed: [] })
	})
})
