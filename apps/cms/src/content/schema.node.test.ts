/**
 * `jsonOf` writes a node as ProseMirror's own `toJSON` does, key for key and in the same
 * order, so a body's stored JSON and its hash do not move; the one difference is a null
 * block id, which it leaves out (F-1). (Every seeded body is checked the same way through
 * the yjs round trip, yjs.node.test.ts.)
 */

import { describe, expect, it } from 'vitest'
import { type JsonNode, jsonOf, parseBody } from './schema.ts'

const body: JsonNode = {
	type: 'doc',
	content: [
		{ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Staging' }] },
		{
			type: 'paragraph',
			content: [
				{ type: 'text', text: 'Use ' },
				{
					type: 'text',
					text: 'the scale',
					marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.org' } }],
				},
				{
					type: 'text',
					text: '[insert scale]',
					marks: [{ type: 'placeholder', attrs: { label: '[insert scale]' } }],
				},
				{ type: 'citation', attrs: { referenceId: 'ref-1' } },
			],
		},
		{
			type: 'table',
			content: [
				{
					type: 'tableRow',
					content: [
						{
							type: 'tableCell',
							attrs: { colspan: 1, rowspan: 1, colwidth: [120] },
							content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Surgery' }] }],
						},
					],
				},
			],
		},
	],
}

describe('jsonOf', () => {
	it('writes what ProseMirror writes, key for key, a list-valued attribute included', () => {
		const node = parseBody(body)
		// ProseMirror writes every attribute; a block's id, source and layer, a note's Word-set
		// words and a citation's typed words or raised letter still null are the ones left out
		// (and with them an attrs object they were alone in).
		const LEFT_OUT = new Set(['blockId', 'source', 'layer', 'content', 'authorDate', 'letter'])
		// (An entry's `urlSlot` false and `afterTitle` empty, and a cell's `textDirection` empty,
		// are left out too.)
		const withoutNullIds = (json: Record<string, unknown>): Record<string, unknown> => {
			const out: Record<string, unknown> = {}
			for (const [k, v] of Object.entries(json)) {
				if (k === 'attrs' && v && typeof v === 'object') {
					const attrs = Object.fromEntries(
						Object.entries(v).filter(
							([a, x]) => !(LEFT_OUT.has(a) && x === null) && !(a === 'textDirection' && x === ''),
						),
					)
					if (Object.keys(attrs).length > 0) out.attrs = attrs
				} else if (k === 'content' && Array.isArray(v)) out.content = v.map(withoutNullIds)
				else out[k] = v
			}
			return out
		}
		const theirs = JSON.stringify(withoutNullIds(node.toJSON()))
		expect(JSON.stringify(jsonOf(node))).toBe(theirs)
		expect(JSON.stringify(jsonOf(node))).toContain('"colwidth":[120]')
	})

	it('writes a block id that is set, and refuses one that is not a block id (F-1)', () => {
		const withId = parseBody({
			type: 'doc',
			content: [{ type: 'paragraph', attrs: { blockId: 'blk_0A1B2C3D' } }],
		})
		expect(jsonOf(withId).content?.[0]?.attrs?.blockId).toBe('blk_0A1B2C3D')
		expect(() =>
			parseBody({ type: 'doc', content: [{ type: 'paragraph', attrs: { blockId: 'not an id' } }] }),
		).toThrow(/not a block id/)
	})
})
