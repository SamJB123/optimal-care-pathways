/**
 * Typed links (P-5): a link to a Principle and a cross-reference within the document find
 * their target by key as it stands now (a renamed or renumbered section keeps its links), a
 * cross-reference lands on its block, which the page anchors; the Markdown and the page print
 * them so; and publishing names every typed link whose target is gone.
 */

import { describe, expect, it } from 'vitest'
import { type DerivedView, emptyDerived } from './derived.ts'
import { bodyToMarkdown } from './markdown.ts'
import { renderBodyHtml } from './render-html.tsx'
import type { JsonNode } from './schema.ts'
import {
	brokenLinks,
	linkedBlocks,
	linkHref,
	resourceHref,
	sectionLinkTarget,
	typedLinksIn,
} from './typed-links.ts'

const text = (t: string, marks?: JsonNode['marks']): JsonNode =>
	marks ? { type: 'text', text: t, marks } : { type: 'text', text: t }

/** A See also box: a Principle (by key, written when it was "equity"), a section of this
 *  document (by key, written when it was 4.2), a block of another section, and an entry to
 *  this document's own considerations. */
const body: JsonNode = {
	type: 'doc',
	content: [
		{
			type: 'paragraph',
			content: [
				text('Equity (Principle)', [
					{ type: 'link', attrs: { href: '/p/principles#equity', key: 'P-EQUITY' } },
				]),
				text(' and '),
				text('Prehabilitation', [
					{ type: 'sectionLink', attrs: { address: '4.2', key: 'K-PREHAB' } },
				]),
				text(' and '),
				text('Elder abuse', [
					{
						type: 'sectionLink',
						attrs: { address: 'considerations/equity', key: 'K-EQUITY', block: 'blk_elder' },
					},
				]),
			],
		},
		{
			type: 'resourceList',
			content: [
				{
					type: 'resource',
					attrs: { title: 'Ageism', url: '#blk_ageism', key: 'K-EQUITY', block: 'blk_ageism' },
				},
			],
		},
	],
}

/** The Principles retitled Equity's section, and this document renumbered 4.2 as 4.3. */
const derived: DerivedView = {
	...emptyDerived(),
	sections: {
		byKey: { 'K-PREHAB': '4.3', 'K-EQUITY': 'considerations/equity' },
		byAddress: {},
	},
	principles: { slug: 'principles', byKey: { 'P-EQUITY': 'equity-for-all' } },
	anchors: linkedBlocks([body]),
}

describe('typed links (P-5)', () => {
	it('finds each target by key as it stands, else as written', () => {
		const [, , prehab, , elder] = body.content?.[0]?.content ?? []
		const principleMark = body.content?.[0]?.content?.[0]?.marks?.[0]
		if (!principleMark || !prehab?.marks?.[0] || !elder?.marks?.[0]) throw new Error('fixture')
		expect(linkHref(principleMark, derived.principles)).toBe('/p/principles#equity-for-all')
		expect(linkHref(principleMark, null)).toBe('/p/principles#equity')
		expect(sectionLinkTarget(prehab.marks[0], derived.sections)).toEqual({
			address: '4.3',
			href: '#4.3',
		})
		expect(sectionLinkTarget(prehab.marks[0], null)).toEqual({ address: '4.2', href: '#4.2' })
		expect(sectionLinkTarget(elder.marks[0], derived.sections).href).toBe('#blk_elder')
		const resource = body.content?.[1]?.content?.[0]
		expect(resourceHref(resource?.attrs, derived)).toBe('#blk_ageism')
		expect(
			resourceHref({ title: 'Equity', url: '/p/principles#equity', key: 'P-EQUITY' }, derived),
		).toBe('/p/principles#equity-for-all')
		expect(resourceHref({ title: 'eviQ', url: 'https://www.eviq.org.au' }, derived)).toBe(
			'https://www.eviq.org.au',
		)
	})

	it('reads every typed link, and the blocks they land on', () => {
		expect(typedLinksIn(body).map((l) => [l.kind, l.key, l.block])).toEqual([
			['principle', 'P-EQUITY', null],
			['section', 'K-PREHAB', null],
			['section', 'K-EQUITY', 'blk_elder'],
			['section', 'K-EQUITY', 'blk_ageism'],
		])
		expect(derived.anchors).toEqual(['blk_elder', 'blk_ageism'])
	})

	it('prints them where they go now, on the page and in Markdown, the blocks anchored', () => {
		const anchored: JsonNode = {
			type: 'doc',
			content: [
				...(body.content ?? []),
				{
					type: 'paragraph',
					attrs: { blockId: 'blk_elder' },
					content: [text('Elder abuse')],
				},
			],
		}
		const html = renderBodyHtml(anchored, derived)
		expect(html).toContain('href="/p/principles#equity-for-all"')
		expect(html).toContain('href="#4.3"')
		expect(html).toContain('href="#blk_elder"')
		expect(html).toContain('href="#blk_ageism"')
		expect(html).toMatch(/<span id="blk_elder" class="ocp-block-anchor"><\/span>/)
		const markdown = bodyToMarkdown(body, derived)
		expect(markdown).toContain('[Equity (Principle)](/p/principles#equity-for-all)')
		expect(markdown).toContain('[Prehabilitation](#4.3)')
		expect(markdown).toContain('[Elder abuse](#considerations/equity)')
	})

	it('names every typed link whose section, block or Principle is gone', () => {
		const targets = {
			sections: new Map([
				['K-PREHAB', new Set<string>()],
				['K-EQUITY', new Set(['blk_ageism'])],
			]),
			principles: new Set<string>(),
		}
		expect(brokenLinks(body, targets).map((l) => l.words)).toEqual([
			'Equity (Principle)',
			'Elder abuse',
		])
		// The Principles not in the system: their links are not checked.
		expect(brokenLinks(body, { ...targets, principles: null }).map((l) => l.words)).toEqual([
			'Elder abuse',
		])
	})
})
