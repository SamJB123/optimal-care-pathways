/**
 * The review diff in the Workers runtime: an annotated body is a valid body, carries
 * the insertion and deletion marks where the text changed, and an unchanged body is
 * reported unchanged.
 */

import { describe, expect, it } from 'vitest'
import { annotateChanges, bodyHash } from './diff.ts'
import type { JsonNode } from './schema.ts'
import { parseBody } from './schema.ts'

const para = (text: string): JsonNode => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
})

const marksOf = (body: JsonNode, mark: string): string[] => {
	const out: string[] = []
	const walk = (n: JsonNode) => {
		if (n.type === 'text' && n.marks?.some((m) => m.type === mark)) out.push(n.text ?? '')
		for (const c of n.content ?? []) walk(c)
	}
	walk(body)
	return out
}

describe('annotateChanges', () => {
	it('reports an unchanged body unchanged', () => {
		const result = annotateChanges(para('Refer within two weeks.'), para('Refer within two weeks.'))
		expect(result.changed).toBe(false)
		expect(result.inserted).toBe(0)
	})

	it('marks a replaced word as a deletion beside an insertion, in one valid body', () => {
		const result = annotateChanges(
			para('Refer within two weeks of diagnosis.'),
			para('Refer within four weeks of diagnosis.'),
		)
		expect(result.changed).toBe(true)
		expect(marksOf(result.body, 'insertion').join('')).toContain('four')
		expect(marksOf(result.body, 'deletion').join('')).toContain('two')
		expect(() => parseBody(result.body)).not.toThrow()
	})

	it('treats a body never published as wholly inserted', () => {
		const result = annotateChanges(null, para('New section text.'))
		expect(marksOf(result.body, 'insertion')).toEqual(['New section text.'])
		expect(result.deleted).toBe(0)
	})

	it('puts a deleted paragraph back as a struck paragraph', () => {
		const before: JsonNode = {
			type: 'doc',
			content: [
				{ type: 'paragraph', content: [{ type: 'text', text: 'Kept.' }] },
				{ type: 'paragraph', content: [{ type: 'text', text: 'Removed entirely.' }] },
			],
		}
		const result = annotateChanges(before, para('Kept.'))
		expect(marksOf(result.body, 'deletion').join('')).toContain('Removed entirely.')
		expect(() => parseBody(result.body)).not.toThrow()
	})

	it('reads a small change to a long section as small: the blocks either side are unchanged', () => {
		// Past 2,500 characters the change set calls a whole range replaced; the blocks that
		// read the same at either end are never part of the diff.
		const long: JsonNode[] = Array.from({ length: 40 }, (_, i) => ({
			type: 'paragraph',
			content: [
				{
					type: 'text',
					text: `Paragraph ${i} of a long section, as the edition printed it word for word.`,
				},
			],
		}))
		const before: JsonNode = { type: 'doc', content: long }
		const after: JsonNode = {
			type: 'doc',
			content: [
				...long.slice(0, 20),
				{ type: 'paragraph', content: [{ type: 'text', text: 'A passage moved here.' }] },
				...long.slice(20, 39),
				{ type: 'paragraph', content: [{ type: 'text', text: 'Paragraph 39, reworded.' }] },
			],
		}
		const result = annotateChanges(before, after)
		expect(marksOf(result.body, 'insertion').join(' ')).toContain('A passage moved here.')
		expect(marksOf(result.body, 'insertion').join(' ')).not.toContain('Paragraph 5 ')
		expect(marksOf(result.body, 'deletion').join(' ')).not.toContain('Paragraph 5 ')
		expect(result.inserted).toBeLessThan(80)
		expect(() => parseBody(result.body)).not.toThrow()
	})
})

describe('bodyHash', () => {
	it('is stable for equal bodies and differs when text differs', async () => {
		expect(await bodyHash(para('a'))).toBe(await bodyHash(para('a')))
		expect(await bodyHash(para('a'))).not.toBe(await bodyHash(para('b')))
		expect(await bodyHash(null)).toBe(
			await bodyHash({ type: 'doc', content: [{ type: 'paragraph' }] }),
		)
	})

	it('reads block ids as identity, never content: the same hash, no change (F-1)', async () => {
		const withId = (id: string): JsonNode => ({
			type: 'doc',
			content: [
				{ type: 'paragraph', attrs: { blockId: id }, content: [{ type: 'text', text: 'Same' }] },
			],
		})
		expect(await bodyHash(withId('blk_one'))).toBe(await bodyHash(withId('blk_two')))
		expect(await bodyHash(withId('blk_one'))).toBe(await bodyHash(para('Same')))
		expect(annotateChanges(withId('blk_one'), withId('blk_two')).changed).toBe(false)
		expect(annotateChanges(para('Same'), withId('blk_two')).changed).toBe(false)
	})
})
