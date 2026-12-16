/**
 * The published outputs (decision 97) over the real renderer: the HTML is the Solid
 * body renderer run to a string (citations numbered, marks as their elements), and the
 * Markdown writer gives the partner site the same content as text.
 */

import { describe, expect, it } from 'vitest'
import { type DerivedView, emptyDerived, sectionLabels, sectionRefText } from './derived.ts'
import { bodyToMarkdown } from './markdown.ts'
import { renderBodyHtml } from './render-html.tsx'
import type { JsonNode } from './schema.ts'

const body: JsonNode = {
	type: 'doc',
	content: [
		{ type: 'banner', content: [{ type: 'text', text: 'Signs and symptoms' }] },
		{
			type: 'paragraph',
			content: [
				{ type: 'text', text: 'Refer people with ' },
				{ type: 'text', text: 'breast cancer', marks: [{ type: 'bold' }] },
				{ type: 'text', text: ' promptly.' },
				{ type: 'citation', attrs: { referenceId: 'ref-a' } },
			],
		},
		{
			type: 'list',
			attrs: { kind: 'check' },
			content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Screen for distress' }] }],
		},
		{
			type: 'resourceList',
			content: [
				{
					type: 'resource',
					attrs: { title: 'eviQ', url: 'https://www.eviq.org.au' },
					content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Protocols.' }] }],
				},
			],
		},
	],
}

const derived: DerivedView = {
	referenceNumbers: { 'ref-a': 1 },
	timeframes: [],
	map: null,
	sections: { byKey: {}, byAddress: {} },
}

describe('cross-references (decision 174)', () => {
	// "6.9 Advance Care Planning" as the October draft printed it, written as a reference to
	// the section's key; and "Step 6: End-of-life care", to Step 7's.
	const refs: JsonNode = {
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: [
					{ type: 'text', text: 'See ' },
					{ type: 'sectionRef', attrs: { key: 'ACP00001', address: '6.8', form: 'label' } },
					{ type: 'text', text: ' (Pathway step) and ' },
					{ type: 'sectionRef', attrs: { key: 'EOL00001', address: '7', form: 'label' } },
					{ type: 'text', text: ', or section ' },
					{ type: 'sectionRef', attrs: { key: 'ACP00001', address: '6.8', form: 'number' } },
					{ type: 'text', text: '.' },
				],
			},
		],
	}
	const labelled = (rows: { key: string; address: string; number: string; title: string }[]) => ({
		...derived,
		sections: sectionLabels(rows.map((r) => ({ ...r, printedNumber: r.number, title: r.title }))),
	})
	const october = labelled([
		{ key: 'ACP00001', address: '6.8', number: '6.8', title: 'Advance care planning' },
		{ key: 'EOL00001', address: '7', number: 'Step 7', title: 'End-of-life care' },
	])

	it('prints each target’s number and title as the document stands', () => {
		const html = renderBodyHtml(refs, october)
		expect(html).toMatch(
			/<a[^>]*data-ocp="section-ref"[^>]*href="#6\.8"[^>]*>6\.8 Advance care planning<\/a>/,
		)
		expect(html).toMatch(/>Step 7: End-of-life care<\/a>/)
		expect(bodyToMarkdown(refs, october)).toBe(
			'See 6.8 Advance care planning (Pathway step) and Step 7: End-of-life care, or section 6.8.',
		)
	})

	it('follows a renumbering: the key finds the section wherever its number went', () => {
		const renumbered = labelled([
			{ key: 'ACP00001', address: '6.9', number: '6.9', title: 'Advance care planning' },
			{ key: 'NEW00001', address: '6.8', number: '6.8', title: 'Something new' },
			{ key: 'EOL00001', address: '8', number: 'Step 8', title: 'End-of-life care' },
		])
		expect(bodyToMarkdown(refs, renumbered)).toBe(
			'See 6.9 Advance care planning (Pathway step) and Step 8: End-of-life care, or section 6.9.',
		)
		expect(renderBodyHtml(refs, renumbered)).toMatch(
			/href="#6\.9"[^>]*>6\.9 Advance care planning</,
		)
	})

	it('without a section carrying the key, finds it by the address it was written with', () => {
		const md = bodyToMarkdown(
			refs,
			labelled([
				{ key: '', address: '6.8', number: '6.8', title: 'Advance care planning' },
				{ key: '', address: '7', number: 'Step 7', title: 'End-of-life care' },
			]),
		)
		expect(md).toContain('See 6.8 Advance care planning')
		expect(
			sectionRefText(emptyDerived().sections, { key: 'X', address: '6.8', form: 'label' }),
		).toEqual({
			address: '6.8',
			text: '6.8',
			found: false,
		})
	})
})

describe('renderBodyHtml', () => {
	it('renders the body with the site’s components and numbered citations', () => {
		const html = renderBodyHtml(body, derived)
		expect(html).toContain('class="ocp-body ocp-body-static"')
		expect(html).toContain('<strong>breast cancer</strong>')
		expect(html).toContain('data-number="1"')
		expect(html).toContain('data-list-kind="check"')
		expect(html).toContain('Signs and symptoms')
	})

	it('marks a link whose words are its own address, scheme or not', () => {
		const link = (text: string, href: string): JsonNode => ({
			type: 'paragraph',
			content: [{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }],
		})
		const html = renderBodyHtml(
			{
				type: 'doc',
				content: [
					link('https://www.vics.org.au/pics', 'https://www.vics.org.au/pics'),
					link('www.allg.org.au', 'http://www.allg.org.au/'),
					link('the ALLG site', 'http://www.allg.org.au/'),
				],
			},
			derived,
		)
		expect(html.match(/data-url-text/g)?.length).toBe(2)
		expect(html).toMatch(/<a[^>]*href="http:\/\/www\.allg\.org\.au\/"[^>]*>the ALLG site<\/a>/)
		expect(html).not.toMatch(/<a[^>]*data-url-text[^>]*>the ALLG site/)
	})

	it('marks a link whose address the same run prints in words of its own', () => {
		const html = renderBodyHtml(
			{
				type: 'doc',
				content: [
					{
						type: 'paragraph',
						content: [
							{ type: 'text', text: 'Visit the ' },
							{
								type: 'text',
								text: 'Cancer Council website',
								marks: [{ type: 'link', attrs: { href: 'http://www.cancer.org.au/OCP' } }],
							},
							{ type: 'text', text: ' <' },
							{
								type: 'text',
								text: 'www.cancer.org.au/OCP',
								marks: [{ type: 'link', attrs: { href: 'http://www.cancer.org.au/OCP' } }],
							},
							{ type: 'text', text: '> to view the pathways.' },
						],
					},
				],
			},
			derived,
		)
		expect(html.match(/data-url-text/g)?.length).toBe(2)
	})

	it('marks a caption that precedes its figure, and no other paragraph', () => {
		const html = renderBodyHtml(
			{
				type: 'doc',
				content: [
					{ type: 'paragraph', content: [{ type: 'text', text: 'Young people face challenges.' }] },
					{
						type: 'paragraph',
						content: [{ type: 'text', text: 'Figure 2: The seven principles' }],
					},
					{ type: 'image', attrs: { src: '/a.png', alt: '' } },
				],
			},
			derived,
		)
		expect(html.match(/data-caption/g)?.length).toBe(1)
		expect(html).toMatch(/<p[^>]*data-caption[^>]*>Figure 2/)
	})

	it('keeps column widths and confines scrolling to each table, including inside a box', () => {
		const cell = (text: string, colwidth: number[] | null): JsonNode => ({
			type: 'tableCell',
			attrs: { colspan: 1, rowspan: 1, colwidth },
			content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
		})
		const table: JsonNode = {
			type: 'doc',
			content: [
				{
					type: 'table',
					content: [
						{ type: 'tableRow', content: [cell('Label', [160]), cell('Value', null)] },
						{ type: 'tableRow', content: [cell('A', null), cell('B', null)] },
					],
				},
			],
		}
		const html = renderBodyHtml(
			{
				type: 'doc',
				content: [
					...(table.content ?? []),
					{
						type: 'box',
						attrs: { kind: 'actions' },
						content: [
							{ type: 'banner', content: [{ type: 'text', text: 'Key actions' }] },
							...(table.content ?? []),
						],
					},
				],
			},
			derived,
		)
		expect(html.match(/class="ocp-table-scroll"[^>]*><table>/g)).toHaveLength(2)
		expect(html).not.toContain('Scroll sideways')
		expect(html).not.toContain('tabindex="0"')
		expect(html).toMatch(/<colgroup><col style="width:\s*160px"><col[^>]*><\/colgroup>/)
	})

	it('puts the generated snapshot in the same viewport and keeps its native caption', () => {
		const html = renderBodyHtml({ type: 'doc', content: [{ type: 'timeframeSnapshot' }] }, derived)
		expect(html).toMatch(/class="ocp-table-scroll"[^>]*><table class="ocp-snapshot"/)
		expect(html).toContain('<caption>')
		expect(html).toContain('<th>Timeframe</th>')
	})
})

describe('the reader’s pathway (decision 178)', () => {
	const linked: JsonNode = {
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: [
					{
						type: 'text',
						text: 'Supportive care',
						marks: [{ type: 'link', attrs: { href: '/p/principles#supportive-care' } }],
					},
					{ type: 'text', text: ' and ' },
					{
						type: 'text',
						text: 'Advance care planning (Pathway step 6)',
						marks: [{ type: 'pathwayLink', attrs: { address: '6.8', href: '/p/core-cancer#6.8' } }],
					},
				],
			},
		],
	}

	it('carries the pathway to another document, and points "the pathway" back into it', () => {
		const html = renderBodyHtml(linked, { ...emptyDerived(), pathway: 'colorectal' })
		expect(html).toContain('href="/p/principles?from=colorectal#supportive-care"')
		expect(html).toContain('href="/p/colorectal#6.8"')
	})

	it('read alone, goes where the template points', () => {
		const html = renderBodyHtml(linked, emptyDerived())
		expect(html).toContain('href="/p/principles#supportive-care"')
		expect(html).toContain('href="/p/core-cancer#6.8"')
	})
})

describe('bodyToMarkdown', () => {
	it('writes the nearest Markdown a reader would', () => {
		const md = bodyToMarkdown(body, derived)
		expect(md).toContain('**Signs and symptoms**')
		expect(md).toContain('Refer people with **breast cancer** promptly.[^1]')
		// An action row, not a task: never "[x]" (done) or "[ ]" (to do).
		expect(md).toContain('- ✓ Screen for distress')
		expect(md).not.toMatch(/- \[[ x]\]/)
		expect(md).toContain('[eviQ](https://www.eviq.org.au) — Protocols.')
	})
})
