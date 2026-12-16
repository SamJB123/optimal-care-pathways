import { renderToString } from '@solidjs/web'
import { describe, expect, it } from 'vitest'
import { ReadingDocument, type ReadingSection } from './ReadingDocument.tsx'

const cover: ReadingSection = {
	address: 'cover',
	title: 'The Pathway',
	titleCitations: [],
	printedNumber: null,
	ownership: 'shared',
	parentAddress: null,
	body: { type: 'doc', content: [{ type: 'paragraph', attrs: { blockId: 'intro' } }] },
}

const render = (first: Partial<ReadingSection> = {}, parentAddress: string | null = null) =>
	renderToString(() =>
		ReadingDocument({
			accent: null,
			document: {
				title: 'The pathway',
				kicker: 'Population pathway',
				editionLine: 'First edition',
				releaseNotes: null,
				sections: [
					{ ...cover, ...first },
					{ ...cover, address: 'preface', title: 'Preface', parentAddress },
				],
				references: [],
			},
		}),
	)

describe('the published title page', () => {
	it('keeps the address of an empty duplicate cover on the title, once', () => {
		const html = render()
		expect(html).toMatch(/<h1[^>]*id="cover"/)
		expect(html.match(/id="cover"/g)).toHaveLength(1)
		expect(html).not.toContain('href="#cover"')
		expect(html).toContain('href="#preface"')
	})

	it('retains a distinct, numbered, cited or populated heading and a parent chapter', () => {
		for (const html of [
			render({ title: 'Foreword' }),
			render({ printedNumber: '1' }),
			render({ titleCitations: ['ref'] }),
			render({ body: { type: 'doc', content: [{ type: 'horizontalRule' }] } }),
			render({}, 'cover'),
		]) {
			expect(html).toMatch(/<h2[^>]*id="cover"/)
			expect(html).toContain('href="#cover"')
		}
	})
})
