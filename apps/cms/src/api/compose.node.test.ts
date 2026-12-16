/** Published contributions under the same numbered or unnumbered heading (P-1, P-3, A-2). */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyDerived, inlineText } from '#/content/derived.ts'
import { bodyToMarkdown } from '#/content/markdown.ts'
import { renderBodyHtml } from '#/content/render-html.tsx'
import type { JsonNode } from '#/content/schema.ts'
import { parseBody } from '#/content/schema.ts'
import { readingHref } from '#/content/typed-links.ts'
import { composeReading, type ReadingInput, type ReadingSection } from './compose.ts'
import {
	displayRows,
	labelledBody,
	sectionRuns,
	sourceLabel,
	subtreeAddresses,
} from './compose-display.ts'
import { figureIdentity, referenceAliases } from './compose-match.ts'

const p = (id: string, text: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content: [{ type: 'text', text }],
})
const section = (
	address: string,
	blocks: JsonNode[],
	more: Partial<ReadingSection> = {},
): ReadingSection => ({
	address,
	key: null,
	title: `Section ${address}`,
	printedNumber: address,
	parentAddress: null,
	body: { type: 'doc', content: blocks },
	owned: false,
	own: new Set(),
	leftOut: [],
	copies: new Map(),
	...more,
})
const words = (s: { blocks: { node: JsonNode }[] }) =>
	s.blocks.map((b) => b.node.content?.[0]?.text)

const cancer: ReadingInput = {
	slug: 'colorectal-cancer',
	subject: 'colorectal cancer',
	sections: [
		section('2.1', [p('c1', 'Refer within two weeks.'), p('k1', 'Colorectal words.')], {
			own: new Set(['k1']),
		}),
		section('3.1', [p('c2', 'Discuss family history.')]),
	],
}
const older: ReadingInput = {
	slug: 'older-people',
	subject: 'older people',
	sections: [
		section(
			'2.1',
			[
				p('pc1', 'Refer within two weeks.'),
				p('o1', 'Consider a geriatric assessment.'),
				p('copy', 'Refer within one week for frail people.'),
			],
			{
				own: new Set(['o1', 'copy']),
				copies: new Map([['copy', p('pc1', 'Refer within two weeks.')]]),
			},
		),
		section('3.1', [], {
			leftOut: [
				{ node: p('pc2', 'Discuss family history.'), note: 'Covered by the carer’s history.' },
			],
		}),
		section('9', [p('o9', 'Further considerations for older people.')], { own: new Set(['o9']) }),
	],
}
const aboriginal: ReadingInput = {
	slug: 'aboriginal-people',
	subject: 'Aboriginal and Torres Strait Islander people',
	sections: [
		section('2.1', [p('a1', 'Consider a geriatric assessment.')], { own: new Set(['a1']) }),
	],
}

describe('the layered reading', () => {
	const reading = composeReading(cancer, [older, aboriginal])
	const s21 = reading.find((s) => s.section.address === '2.1')
	const s31 = reading.find((s) => s.section.address === '3.1')

	it('shows a block both pathways hold once, marked as in both', () => {
		const shared = s21?.blocks.find((b) => b.node.content?.[0]?.text === 'Refer within two weeks.')
		expect(shared).toMatchObject({
			source: 'core',
			from: 'colorectal-cancer',
			alsoIn: ['older-people'],
		})
		expect(
			words(s21 ?? { blocks: [] }).filter((w) => w === 'Refer within two weeks.'),
		).toHaveLength(1)
	})

	it('keeps a copy beside its base, then the cancer and population contributions in order', () => {
		expect(words(s21 ?? { blocks: [] })).toEqual([
			'Refer within two weeks.',
			'Refer within one week for frail people.',
			'Colorectal words.',
			'Consider a geriatric assessment.',
		])
		expect(s21?.blocks[1]).toMatchObject({ source: 'pathway', from: 'older-people' })
		expect(s21?.blocks[0]?.notes).toEqual([{ from: 'older-people', kind: 'differs', text: null }])
		// A second population pathway with the same words is the same block.
		expect(s21?.blocks[3]?.alsoIn).toEqual(['aboriginal-people'])
	})

	it('notes a core block a population pathway left out on that block', () => {
		expect(s31?.blocks[0]?.notes).toEqual([
			{ from: 'older-people', kind: 'not-relevant', text: 'Covered by the carer’s history.' },
		])
	})

	it('reads a population section with no counterpart after the spine, as its own', () => {
		expect(reading.at(-1)).toMatchObject({
			from: 'older-people',
			source: 'population',
			section: { address: '9' },
		})
	})
})

const path = (slug: string, ...sections: ReadingSection[]): ReadingInput => ({
	slug,
	subject: slug,
	sections,
})
const reading = (...sets: JsonNode[][]) => {
	const inputs = sets.map((set, i) => path(String(i), section('1.1', set)))
	const first = inputs[0]
	if (!first) throw new Error('Need one set of blocks')
	const [result] = composeReading(first, inputs.slice(1))
	if (!result) throw new Error('Section missing')
	return result
}
const names = new Map([
	['0', 'First pathway'],
	['1', 'Second pathway'],
])
const blank = (): JsonNode => ({ type: 'paragraph' })
const plain = (text: string): JsonNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const banner = (text: string): JsonNode => ({ type: 'banner', content: [{ type: 'text', text }] })
const bullet = (text: string, kind = 'bullet'): JsonNode => ({
	type: 'list',
	attrs: { kind },
	content: [plain(text)],
})
const checklist = (...rows: JsonNode[]): JsonNode => ({
	type: 'box',
	attrs: { kind: 'callout' },
	content: [banner('Checklist'), ...rows],
})
const check = (text: string): JsonNode => bullet(text, 'check')
const considerations = (...rows: JsonNode[]): JsonNode => ({
	type: 'box',
	attrs: { kind: 'considerations', icon: 'care' },
	content: [banner('Supportive care when investigating symptoms'), ...rows],
})
const row = (a: string, b: string, head = false): JsonNode => ({
	type: 'tableRow',
	content: [a, b].map((word) => ({
		type: head ? 'tableHeaderCell' : 'tableCell',
		content: [plain(word)],
	})),
})
const table = (...rows: JsonNode[]): JsonNode => ({
	type: 'table',
	content: [row('Point', 'Details', true), ...rows],
})

describe('grouping under headings', () => {
	it('follows parent links for a focused reading and keeps cross-references usable', () => {
		const sections = [
			{ address: '1.1', parentAddress: '1' },
			{ address: '1.1.1', parentAddress: '1.1' },
			{ address: 'other', parentAddress: '1.1.1' },
			{ address: '1.10', parentAddress: '1' },
		]
		const visible = [...subtreeAddresses(sections, '1.1')]
		expect(visible).toEqual(['1.1', '1.1.1', 'other'])
		const view = { partial: { visible, complete: '?' } }
		expect(readingHref('#other', view)).toBe('#other')
		expect(readingHref('#1.10', view)).toBe('?#1.10')
		expect(readingHref('/p/principles#1', view)).toBe('/p/principles#1')
		expect(readingHref('#1.10', {})).toBe('#1.10')
	})

	it('prints shared text once and names only the pathways carrying each distinct run', () => {
		const text = (...texts: string[]) => texts.map((word, i) => p(String(i), word))
		const s = reading(
			text('Shared', 'A', 'B', 'Same ending'),
			text('Shared', 'C', 'D', 'Same ending'),
			text('Shared', 'C', 'D', 'E', 'Same ending'),
		)
		expect(words(s)).toEqual(['Shared', 'A', 'B', 'C', 'D', 'E', 'Same ending'])
		expect(s.groups).toEqual([
			{ start: 0, count: 1, pathways: ['0', '1', '2'] },
			{ start: 1, count: 2, pathways: ['0'] },
			{ start: 3, count: 2, pathways: ['1', '2'] },
			{ start: 5, count: 1, pathways: ['2'] },
			{ start: 6, count: 1, pathways: ['0', '1', '2'] },
		])
		const runs = sectionRuns(s)
		expect(runs.filter((g) => g.heading)).toHaveLength(1)
		expect(runs.map((g) => sourceLabel(g.pathways, new Map([...names, ['2', 'Third']])))).toEqual([
			'',
			'First pathway',
			'Second pathway · Third',
			'Third',
			'',
		])
	})

	it('keeps repeated occurrences, even under a second heading, and never reverses gaps', () => {
		const a = p('a', 'Recurring')
		const sections = composeReading(path('a', section('1', [a, a]), section('2', [a])), [
			path('b', section('1', [a]), section('2', [a, p('b', 'One'), p('c', 'Two')])),
		])
		expect(sections.map(words)).toEqual([
			['Recurring', 'Recurring'],
			['Recurring', 'One', 'Two'],
		])
		expect(sections[0]?.blocks.map((b) => b.alsoIn)).toEqual([['b'], []])
	})

	it('keeps population-only subtrees in outline order and same-position additions in selection order', () => {
		const sub = (address: string, parentAddress: string | null = null) =>
			section(address, [blank()], { parentAddress })
		const roots = [sub('1'), sub('1.1', '1'), sub('1.2', '1'), sub('2')]
		const s = composeReading(
			path('a', ...roots),
			['b', 'c'].map((id) =>
				path(id, ...roots.slice(0, 2), sub(id, '1'), sub(`${id}1`, id), ...roots.slice(2)),
			),
		)
		expect(s.map((x) => x.section.address)).toEqual(['1', '1.1', 'b', 'b1', 'c', 'c1', '1.2', '2'])
		expect(s[0]?.headings.map((h) => h.from)).toEqual(['a', 'b', 'c'])
		expect(sectionRuns(s[0] ?? reading([]))).toMatchObject([
			{ pathways: ['a', 'b', 'c'], blocks: [] },
		])
	})

	it('recognises an implicit unnumbered sibling only when the entire sibling matches the tail', () => {
		const meta = { printedNumber: null, parentAddress: 'about' }
		const a = p('a', 'First'),
			b = p('b', 'Next'),
			c = p('c', 'Last')
		const primary = path(
			'a',
			section('about', []),
			section('types', [a], meta),
			section('using', [b, c], meta),
		)
		const run = (tail: JsonNode[]) =>
			composeReading(primary, [
				path('b', section('about', []), section('types', [a, ...tail], meta)),
			])
		expect(run([b, c]).map(words)).toEqual([[], ['First'], ['Next', 'Last']])
		expect(run([b]).map(words)).toEqual([[], ['First', 'Next'], ['Next', 'Last']])
	})

	it('puts the name before each distinct heading, preserves other titles and heading references', () => {
		const s = reading([p('a', 'A')], [p('b', 'B')])
		expect(sectionRuns(s).map((g) => g.heading?.from)).toEqual(['0', '1'])
		const h = s.headings[1]
		if (!h) throw new Error('Missing heading')
		h.title = 'Another title'
		h.titleCitations = ['second']
		expect(sectionRuns(s)[1]?.heading).toMatchObject({ title: h.title, titleCitations: ['second'] })
		expect(inlineText(labelledBody(s, names))).toContain('Second pathway1.1 Another titleB')
	})

	it('keeps each publication record together, even if one line in the middle is identical', () => {
		const lead = (slug: string) =>
			path(
				slug,
				section(
					'preface/publication-details',
					[p('year', slug), p('date', 'Same date'), p('end', `${slug} enquiries`)],
					{ printedNumber: null },
				),
			)
		const [s] = composeReading(lead('first'), [lead('second')])
		expect(s?.groups).toEqual([
			{ start: 0, count: 3, pathways: ['first'] },
			{ start: 3, count: 3, pathways: ['second'] },
		])
		expect(
			composeReading(lead('first'), [{ ...lead('first'), slug: 'also' }])[0]?.blocks,
		).toHaveLength(3)
	})

	it('keeps ordinary bullets with their lead-in, and shares the identical complete list', () => {
		const list = (name: string) => [p('lead', `${name}:`), bullet('Same'), bullet('End')]
		expect(reading(list('A'), list('B')).groups.map((g) => g.count)).toEqual([3, 3])
		expect(reading(list('A'), list('A')).groups.map((g) => g.count)).toEqual([3])
	})

	it('does not call a reinserted identical passage an omission; keeps the reader’s words with actual changes', () => {
		const base = p('a', 'Original')
		const revised = (slug: string) =>
			path(
				slug,
				section('1', [p(slug, 'Replacement')], {
					own: new Set([slug]),
					copies: new Map([[slug, base]]),
					copyNotes: { [slug]: 'An explanation' },
				}),
			)
		const [s] = composeReading(path('a', section('1', [base])), [
			path('b', section('1', [p('other', 'Original')], { leftOut: [{ node: base, note: null }] })),
			revised('c'),
			revised('d'),
		])
		expect(s?.blocks).toHaveLength(2)
		expect(s?.blocks[0]?.notes).toEqual(
			['c', 'd'].map((from) => ({ from, kind: 'differs', text: 'An explanation' })),
		)
		expect(s?.blocks[1]?.alsoIn).toEqual(['d'])
	})
})

describe('what can safely appear once', () => {
	it('shares the four Step 2 considerations and labels the two complete final bullets', () => {
		const opening = bullet('Shared opening')
		opening.content?.push(bullet('First detail'), bullet('Second detail'))
		const shared = [opening, bullet('Two'), bullet('Three'), bullet('Four')]
		const cancer = bullet('Cancer-specific considerations')
		cancer.content?.push(bullet('One detail'))
		const population = bullet('Population-specific considerations')
		population.content?.push(bullet('Another detail'), bullet('Last detail'))
		const first = considerations(...shared, cancer)
		const other = considerations(...structuredClone(shared), population)
		const s = reading([first], [other])
		expect(s.blocks).toHaveLength(1)
		const b = s.blocks[0]
		expect(b?.rowGroups).toEqual([
			{ start: 0, count: 5, pathways: ['0', '1'] },
			{ start: 5, count: 1, pathways: ['0'] },
			{ start: 6, count: 1, pathways: ['1'] },
		])
		expect(displayRows(b?.node ?? blank(), b?.rowGroups, names, '0')).toEqual(first)
		expect(displayRows(b?.node ?? blank(), b?.rowGroups, names, '1')).toEqual(other)
		expect(sectionRuns(s)).toHaveLength(1)
		const rendered = labelledBody(s, names)
		expect(() => parseBody(rendered)).not.toThrow()
		for (const text of [
			renderBodyHtml(rendered, emptyDerived()),
			bodyToMarkdown(rendered, emptyDerived()),
		]) {
			for (const item of [
				'Supportive care when investigating symptoms',
				'Shared opening',
				'First detail',
				'Second detail',
				'Four',
			])
				expect(text.split(item)).toHaveLength(2)
			expect(text).toMatch(
				/Four[\s\S]+First pathway[\s\S]+Cancer-specific[\s\S]+One detail[\s\S]+Second pathway[\s\S]+Population-specific[\s\S]+Last detail/,
			)
		}
	})

	it('shares See also links by destination and keeps intervening links beside their source', () => {
		const link = (href: string): JsonNode => ({
			type: 'paragraph',
			content: [{ type: 'text', text: 'Topic', marks: [{ type: 'link', attrs: { href } }] }],
		})
		const links = (...items: JsonNode[]): JsonNode => ({
			type: 'box',
			attrs: { kind: 'seeAlso' },
			content: [banner('See also'), ...items],
		})
		const s = reading(
			[links(link('/a'), link('/different'), link('/b'))],
			[links(link('/a'), link('/b'), link('/extra'))],
		)
		expect(s.blocks).toHaveLength(1)
		const rendered = labelledBody(s, names)
		expect(() => parseBody(rendered)).not.toThrow()
		for (const text of [
			renderBodyHtml(rendered, emptyDerived()),
			bodyToMarkdown(rendered, emptyDerived()),
		]) {
			expect(text.match(/Topic/g)).toHaveLength(4)
			expect(text).toMatch(
				/\/a\b[\s\S]+First pathway[\s\S]+\/different[\s\S]+\/b\b[\s\S]+Second pathway[\s\S]+\/extra/,
			)
		}
		expect(reading([links(plain('One'))], [links(plain('Two'))]).blocks).toHaveLength(2)
	})

	it('shares complete resources including their descriptions, retaining each guide’s links in order', () => {
		const entry = (path: string, detail: string): JsonNode => ({
			type: 'resource',
			attrs: { title: 'Contact', url: `https://example.org/${path}` },
			content: [plain(detail)],
		})
		const resources = (...items: JsonNode[]): JsonNode => ({
			type: 'box',
			attrs: { kind: 'resources' },
			content: [banner('Find out more'), { type: 'resourceList', content: items }],
		})
		const opening = [entry('a', 'First line'), entry('b', 'Second line')]
		const first = resources(
			...opening,
			entry('c', 'Different'),
			entry('d', 'Last line'),
			entry('e', 'One'),
		)
		const other = resources(
			...opening,
			entry('c', 'Details'),
			entry('d', 'Last line'),
			entry('f', 'One'),
		)
		const original = structuredClone([first, other])
		const s = reading([first], [other], [structuredClone(first)])
		expect(s.blocks).toHaveLength(1)
		const b = s.blocks[0]
		expect(b?.rowGroups?.[0]).toEqual({ start: 0, count: 2, pathways: ['0', '1', '2'] })
		expect(b?.node.content?.[1]?.content).toEqual(opening)
		const all = new Map([...names, ['2', 'Third pathway'] as const])
		for (const [i, expected] of [first, other, first].entries()) {
			expect(displayRows(b?.node ?? blank(), b?.rowGroups, all, String(i))).toEqual(expected)
		}
		const rendered = labelledBody(s, all)
		expect(() => parseBody(rendered)).not.toThrow()
		expect(() => parseBody({ type: 'doc', content: [b?.node ?? blank()] })).not.toThrow()
		for (const text of [
			renderBodyHtml(rendered, emptyDerived()),
			bodyToMarkdown(rendered, emptyDerived()),
		]) {
			expect(text.match(/Find out more/g)).toHaveLength(1)
			// The HTML also carries the title in a data attribute.
			expect(text.match(/>Contact<|\[Contact\]/g)).toHaveLength(7)
			expect(text).toMatch(
				/First line[\s\S]+Second line[\s\S]+First pathway · Third pathway[\s\S]+Different[\s\S]+Second pathway[\s\S]+Details[\s\S]+Last line/,
			)
		}
		expect([first, other]).toEqual(original)
	})

	it('does not collapse separately authored lists or prose into a single list of resources', () => {
		const entry: JsonNode = { type: 'resource', attrs: { title: 'Book' } }
		const list: JsonNode = { type: 'resourceList', content: [entry] }
		const box = (...rows: JsonNode[]): JsonNode => ({
			type: 'box',
			attrs: { kind: 'resources' },
			content: [banner('Find out more'), ...rows],
		})
		for (const extra of [list, plain('A different topic'), banner('Second heading')])
			expect(reading([box(list)], [box(list, extra)]).blocks).toHaveLength(2)
	})

	it('keeps a paragraph and its following bullets together when a list gives way to prose', () => {
		const common = bullet('Opening')
		const first = considerations(common, bullet('One'), plain('First topic'), bullet('Same words'))
		const second = considerations(
			common,
			bullet('Two'),
			plain('Second topic'),
			bullet('Same words'),
		)
		const s = reading([first], [second])
		expect(s.blocks).toHaveLength(1)
		expect(s.blocks[0]?.rowGroups?.map((g) => g.count)).toEqual([2, 3, 3])
		expect(labelledBody(s, names).content?.[0]?.content?.slice(2).map(inlineText)).toEqual([
			'First pathway',
			'One',
			'First topic',
			'Same words',
			'Second pathway',
			'Two',
			'Second topic',
			'Same words',
		])
	})

	it('preserves extra referral subheadings after a common introduction and list', () => {
		const first = considerations(plain('In both cases'), check('Shared'))
		const extra = [banner('More information'), plain('Include:'), bullet('Item')]
		const other = considerations(plain('In both cases'), check('Shared'), ...extra)
		const s = reading([first], [other])
		expect(s.blocks).toHaveLength(1)
		expect(s.blocks[0]?.rowGroups?.map((g) => g.count)).toEqual([3, 3])
		expect(labelledBody(s, names).content?.[0]?.content?.slice(-4).map(inlineText)).toEqual([
			'Second pathway',
			'More information',
			'Include:',
			'Item',
		])
	})

	it('keeps the context of titled bullets and does not align unrelated or ordered lists', () => {
		const base = considerations(bullet('Shared'))
		for (const other of [
			considerations(check('Shared')),
			considerations(bullet('Shared', 'ordered')),
			considerations(plain('Another context'), bullet('Shared')),
			{ ...base, attrs: { kind: 'actions' } },
			{ ...base, content: [banner('Another title'), bullet('Shared')] },
			{ ...base, content: [bullet('Shared'), bullet('No title')] },
		])
			expect(reading([base], [other]).blocks).toHaveLength(2)
		const topic = (heading: string) =>
			considerations(bullet('First'), banner(heading), bullet('Same words'))
		const s = reading([topic('A')], [topic('B')])
		expect(inlineText(labelledBody(s, names)).match(/Same words/g)).toHaveLength(2)
	})

	it('compares nested content, citations and links as part of each bullet', () => {
		const list = (id: string) => {
			const nested = bullet('Same opening')
			nested.content?.push(bullet(id))
			const cite = bullet('Reference')
			cite.content?.[0]?.content?.push({ type: 'citation', attrs: { referenceId: id } })
			const link = bullet('Link')
			const item = link.content?.[0]?.content?.[0]
			if (item) item.marks = [{ type: 'link', attrs: { href: `https://example.org/${id}` } }]
			return considerations(bullet('Start'), nested, cite, link, bullet('Finish'))
		}
		const s = reading([list('a')], [list('b')], [list('a')])
		expect(s.blocks).toHaveLength(1)
		expect(s.blocks[0]?.rowGroups).toEqual([
			{ start: 0, count: 2, pathways: ['0', '1', '2'] },
			{ start: 2, count: 3, pathways: ['0', '2'] },
			{ start: 5, count: 3, pathways: ['1'] },
			{ start: 8, count: 1, pathways: ['0', '1', '2'] },
		])
	})

	it('shares a checklist, keeps the sublist with its item, and shows both names above the differing rows', () => {
		const nested = check('Specific')
		nested.content?.push(bullet('Detail'))
		const first = checklist(check('Shared'), nested)
		const other = checklist(check('Shared'), check('Different'))
		const original = structuredClone(first)
		const s = reading([first], [other])
		expect(first).toEqual(original)
		expect(s.blocks).toHaveLength(1)
		const b = s.blocks[0]
		expect(b?.rowGroups).toEqual([
			{ start: 0, count: 2, pathways: ['0', '1'] },
			{ start: 2, count: 1, pathways: ['0'] },
			{ start: 3, count: 1, pathways: ['1'] },
		])
		expect(b?.node.content?.[2]).toEqual(nested)
		expect(displayRows(b?.node ?? blank(), b?.rowGroups, names, '1')).toEqual(other)
		const rendered = labelledBody(s, names)
		expect(() => parseBody(rendered)).not.toThrow()
		const html = renderBodyHtml(rendered, emptyDerived())
		const markdown = bodyToMarkdown(rendered, emptyDerived())
		for (const text of [html, markdown]) {
			expect(text.match(/Shared/g)).toHaveLength(1)
			expect(text).toMatch(
				/Shared[\s\S]+First pathway[\s\S]+Specific[\s\S]+Detail[\s\S]+Second pathway[\s\S]+Different/,
			)
		}
	})

	it('ends the scope of a source at a differing middle row when shared rows resume', () => {
		const s = reading(
			[checklist(check('First'), check('A'), check('Last'))],
			[checklist(check('First'), check('B'), check('Last'))],
		)
		const body = labelledBody(s, names)
		expect(() => parseBody(body)).not.toThrow()
		const items = body.content?.[0]?.content ?? []
		expect(items.map(inlineText)).toEqual([
			'Checklist',
			'First',
			'First pathwayA',
			'Second pathwayB',
			'Last',
		])
		const grid = reading(
			[table(row('A', 'Only'), row('End', 'Shared'))],
			[table(row('B', 'Only'), row('End', 'Shared'))],
		)
		const formatted = labelledBody(grid, names)
		expect(() => parseBody(formatted)).not.toThrow()
		expect(formatted.content?.[0]?.content?.map(inlineText)).toEqual([
			'PointDetails',
			'First pathwayAOnly',
			'Second pathwayBOnly',
			'EndShared',
		])
	})

	it('does not match identical rows across checklist subheadings', () => {
		const a = checklist(check('Here'), banner('More'), check('Other'))
		const b = checklist(check('Different'), banner('More'), check('Here'))
		const s = reading([a], [b])
		const block = s.blocks[0]
		expect(block?.node.content?.map(inlineText)).toEqual([
			'Checklist',
			'Here',
			'Different',
			'More',
			'Other',
			'Here',
		])
		expect(block?.rowGroups?.filter((g) => g.pathways.length === 2).map((g) => g.count)).toEqual([
			1, 1,
		])
	})

	it('distinguishes the positive and negative forms of a check and tracks overlapping sources', () => {
		const yes = check('Item')
		const no = { ...yes, attrs: { ...yes.attrs, negated: true } }
		const s = reading([checklist(yes)], [checklist(no)], [checklist(yes)])
		expect(s.blocks[0]?.rowGroups?.map((g) => g.pathways)).toEqual([
			['0', '1', '2'],
			['0', '2'],
			['1'],
		])
		expect(s.groups[0]?.pathways).toEqual(['0', '1', '2'])
	})

	it('keeps one table and valid spanning source labels; never merges incompatible grids or rowspans', () => {
		const a = table(row('Same', 'Value'), row('A', 'First'))
		const b = table(row('Same', 'Value'), row('B', 'Second'))
		const s = reading([a], [b])
		expect(s.blocks).toHaveLength(1)
		expect(s.blocks[0]?.node.content).toHaveLength(4)
		const labelled = labelledBody(s, names)
		expect(() => parseBody(labelled)).not.toThrow()
		expect(labelled.content?.[0]?.content?.[2]?.content?.[0]?.attrs?.colspan).toBe(2)
		const html = renderBodyHtml(labelled, emptyDerived())
		expect(html.match(/<table\b/g)).toHaveLength(1)
		expect(html).toContain('colspan="2"')
		const different = table(row('Another', 'Value'))
		different.content?.unshift(row('Other', 'Header', true))
		expect(reading([a], [different]).blocks).toHaveLength(2)
		const cell = b.content?.[1]?.content?.[0]
		if (!cell) throw new Error('Missing cell')
		cell.attrs = { rowspan: 2 }
		expect(reading([a], [b]).blocks).toHaveLength(2)
		cell.attrs = { colspan: 2 }
		expect(reading([a], [b]).blocks).toHaveLength(2)
	})

	it('keeps whole tables with a row heading in the first column or a second header band', () => {
		const mixed = (text: string) => {
			const t = table(row(text, 'Value'))
			const cell = t.content?.[0]?.content?.[1]
			if (cell) cell.type = 'tableCell'
			return t
		}
		const bands = (text: string) => table(row('Group', 'Measure', true), row(text, 'Value'))
		expect(reading([mixed('A')], [mixed('B')]).blocks).toHaveLength(2)
		expect(reading([bands('A')], [bands('B')]).blocks).toHaveLength(2)
	})

	it('uses the citation’s publication, and keeps different link targets and resource URLs', () => {
		const cite = (id: string) =>
			path(
				id,
				section('1', [
					{
						type: 'paragraph',
						content: [
							{ type: 'text', text: 'Same words' },
							{ type: 'citation', attrs: { referenceId: id } },
						],
					},
				]),
			)
		expect(composeReading(cite('a'), [cite('b')])[0]?.blocks).toHaveLength(2)
		expect(
			composeReading(
				cite('a'),
				[cite('b')],
				new Map([
					['a', 'work'],
					['b', 'work'],
				]),
			)[0]?.blocks,
		).toHaveLength(1)
		const pointing = (href: string): JsonNode[] => [
			{
				type: 'paragraph',
				content: [{ type: 'text', text: 'Source', marks: [{ type: 'link', attrs: { href } }] }],
			},
			{
				type: 'resourceList',
				content: [{ type: 'resource', attrs: { title: 'Link', url: href } }],
			},
		]
		expect(reading(pointing('a'), pointing('b')).blocks).toHaveLength(4)
		expect(reading(pointing('a'), pointing('a')).blocks).toHaveLength(2)
	})

	it('uses one id in the combined heading and body for identical endnotes and leaves the original intact', () => {
		const ref = { citation: 'Same entry', url: null, label: null, content: null }
		const aliases = referenceAliases([
			{ ...ref, id: 'a' },
			{ ...ref, id: 'b' },
			{ ...ref, id: 'different', url: 'another' },
			{ ...ref, id: 'missing1', citation: '(reference missing)' },
			{ ...ref, id: 'missing2', citation: '(reference missing)' },
		])
		expect([...aliases]).toEqual([['b', 'a']])
		const original: JsonNode = {
			type: 'paragraph',
			content: [{ type: 'citation', attrs: { referenceId: 'b' } }],
		}
		const [s] = composeReading(
			path('a', section('1', [], { titleCitations: ['a'] })),
			[path('b', section('1', [original], { titleCitations: ['b'] }))],
			aliases,
		)
		expect(s?.headings[1]?.titleCitations).toEqual(['a'])
		expect(s?.blocks[0]?.node.content?.[0]?.attrs?.referenceId).toBe('a')
		expect(original.content?.[0]?.attrs?.referenceId).toBe('b')
	})

	it('keeps the position of a value in a table, including empty cells', () => {
		const s = reading([table(row('One', ''))], [table(row('', 'One'))])
		expect(s.blocks[0]?.rowGroups?.map((g) => g.pathways)).toEqual([['0', '1'], ['0'], ['1']])
	})

	it('keeps case, units, and the position of a citation when comparing passages', () => {
		expect(reading([plain('Pa')], [plain('pA')]).blocks).toHaveLength(2)
		expect(reading([plain('cm²')], [plain('cm2')]).blocks).toHaveLength(2)
		const a: JsonNode = { type: 'text', text: 'First sentence.' }
		const b: JsonNode = { type: 'text', text: ' Second sentence.' }
		const cite: JsonNode = { type: 'citation', attrs: { referenceId: 'x' } }
		const early: JsonNode = { type: 'paragraph', content: [a, cite, b] }
		const late: JsonNode = { type: 'paragraph', content: [a, b, cite] }
		expect(reading([early], [late]).blocks).toHaveLength(2)
		const formatted: JsonNode = {
			type: 'paragraph',
			content: [{ ...a, marks: [{ type: 'bold' }] }, b],
		}
		expect(reading([formatted], [plain('First sentence.  Second sentence.')]).blocks).toHaveLength(
			1,
		)
	})

	it('recognises a link on “Section 4.2 for details” and a linked number only at the same printed target', () => {
		const compare = (number: string, block?: string, target = '4.2', printedNumber = target) => {
			const linked: JsonNode = {
				type: 'paragraph',
				content: [
					{ type: 'text', text: 'See ' },
					{
						type: 'text',
						text: `Section ${number} for details`,
						marks: [
							{ type: 'sectionLink', attrs: { key: 'a', address: '4.2', block: block ?? null } },
						],
					},
					{ type: 'text', text: '.' },
				],
			}
			const typed: JsonNode = {
				type: 'paragraph',
				content: [
					{ type: 'text', text: 'See Section ' },
					{ type: 'sectionRef', attrs: { key: 'b', address: '4.2', form: 'number' } },
					{ type: 'text', text: ' for details.' },
				],
			}
			const a = path('a', section('3', [linked]), section(target, [], { key: 'a', printedNumber }))
			const b = path('b', section('3', [typed]), section('4.2', [], { key: 'b' }))
			return composeReading(a, [b])[0]?.blocks
		}
		expect(compare('4.2')).toMatchObject([{ alsoIn: ['b'] }])
		expect(compare('4.3')).toHaveLength(2)
		expect(compare('4.2', 'blk_detail')).toHaveLength(2)
		expect(compare('4.2', undefined, '4.3')).toHaveLength(2)
		expect(compare('4.2', undefined, '4.2', '4.1')).toHaveLength(2)
	})

	it('compares a typed link at its destination, even if the section moved after writing it', () => {
		const link = (key: string): JsonNode => ({
			type: 'paragraph',
			content: [
				{ type: 'sectionRef', attrs: { key, address: '1', form: 'label' } },
				{ type: 'text', text: ' here' },
			],
		})
		const a = path('a', section('1', [link('a1')], { key: 'a1' }))
		const b = path('b', section('1', [link('b1')], { key: 'b1' }))
		const c = path('c', section('1', [link('c2')]), section('2', [], { key: 'c2' }))
		const [combined] = composeReading(a, [b, c])
		expect(combined?.groups.map((g) => g.pathways)).toEqual([['a', 'b'], ['c']])
	})

	it('shares only matching illustrations and verifies the two Word packages’ figure aliases against actual bytes', () => {
		const root = join(import.meta.dirname, '../../public')
		for (const prefix of ['', 'qrg-']) {
			const dir = `/template-figures/${prefix}population-template`
			for (const name of readdirSync(join(root, dir))) {
				const src = `${dir}/${name}`
				const target = figureIdentity(src)
				if (target !== src)
					expect(readFileSync(join(root, src)).equals(readFileSync(join(root, target))), src).toBe(
						true,
					)
			}
		}
		const logo = (name: string): JsonNode => ({
			type: 'image',
			attrs: { src: `/template-figures/${name}-template/image1.jpg` },
		})
		expect(reading([logo('cancer')], [logo('population')]).blocks).toHaveLength(1)
		expect(reading([logo('cancer')], [logo('other')]).blocks).toHaveLength(2)
		expect(reading([blank()], [blank()]).blocks).toHaveLength(2)
	})
})
