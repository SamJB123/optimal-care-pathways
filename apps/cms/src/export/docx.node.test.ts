/**
 * The draft as a Word file, built from bodies that hold every block and mark of the
 * content schema, written onto the October cancer template (decision 173) and read back
 * out of the zip: the template's own style sheet and numbering in the package, headings in
 * its heading styles, a band in White bold header, guidance in the instruction style, a
 * care point in Body, header cells in Table col head, lists in its list styles, citations
 * as Word endnotes in its endnote styles, footnotes, boxes as tables with their icons drawn
 * as the template draws them, embedded images, and the draft header. A block read from the
 * template keeps its paragraph's properties and Word id (round-trip.node.test.ts holds the
 * whole template to that).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { citationNumbers, citedBody, type DerivedView, timeframeRows } from '#/content/derived.ts'
import { publishBody } from '#/content/publish.ts'
import { type JsonMark, type JsonNode, parseBody } from '#/content/schema.ts'
import { REFERENCES_PARTS } from '#/template/references-part.ts'
import { mediaUrl, TEMPLATE_ISSUE, templateByKey } from '#/template/templates.ts'
import { type DocxSection, draftDocx, pictureOf } from './docx.ts'
import { openTemplate, type TemplateBase } from './template-base.ts'

/** A 1×1 PNG. */
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64',
)
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')

const TEMPLATE = 'cancer-template'
const templateFile = join(
	import.meta.dirname,
	'..',
	'..',
	'template',
	TEMPLATE_ISSUE,
	'source',
	templateByKey(TEMPLATE).sourceFile,
)

let template: TemplateBase
beforeAll(async () => {
	template = await openTemplate(new Uint8Array(readFileSync(templateFile)))
}, 60_000)

/** The zip's entries by name (stored or deflated). */
function unzip(data: Uint8Array): Map<string, Buffer> {
	const zip = Buffer.from(data)
	const files = new Map<string, Buffer>()
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
	let at = zip.readUInt32LE(end + 16)
	for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
		const method = zip.readUInt16LE(at + 10)
		const size = zip.readUInt32LE(at + 20)
		const nameLength = zip.readUInt16LE(at + 28)
		const skip = nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
		const offset = zip.readUInt32LE(at + 42)
		const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
		const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
		const raw = zip.subarray(start, start + size)
		files.set(name, method === 8 ? inflateRawSync(raw) : raw)
		at += 46 + skip
	}
	return files
}

const text = (value: string, marks: JsonMark[] = []): JsonNode =>
	marks.length > 0 ? { type: 'text', text: value, marks } : { type: 'text', text: value }
const p = (...content: JsonNode[]): JsonNode => ({ type: 'paragraph', content })
const item = (
	kind: string,
	content: JsonNode[],
	attrs: Record<string, string | number | boolean | null> = {},
): JsonNode => ({
	type: 'list',
	attrs: { kind, ...attrs },
	content,
})
const cell = (
	type: 'tableCell' | 'tableHeaderCell',
	value: string,
	attrs: Record<string, string | number | boolean | null> = {},
): JsonNode => ({
	type,
	attrs,
	content: [p(text(value))],
})

/** One body with every block and mark the schema has. */
const everything: JsonNode = {
	type: 'doc',
	content: [
		{ type: 'heading', attrs: { level: 3 }, content: [text('A body heading')] },
		p(
			text('Bold', [{ type: 'bold' }]),
			text(' italic', [{ type: 'italic' }]),
			text(' underline', [{ type: 'underline' }]),
			text(' strike', [{ type: 'strike' }]),
			text(' up', [{ type: 'superscript' }]),
			text(' down', [{ type: 'subscript' }]),
			text(' a link', [{ type: 'link', attrs: { href: 'https://example.org/guide' } }]),
			text(' see section 1.1', [{ type: 'sectionLink', attrs: { address: '1.1' } }]),
			text(' [insert timeframe]', [
				{ type: 'placeholder', attrs: { label: '[insert timeframe]' } },
			]),
			text(' a note', [{ type: 'note' }]),
			text(' <an instruction>', [{ type: 'instruction' }]),
			text(' added', [{ type: 'insertion' }]),
			text(' removed', [{ type: 'deletion' }]),
			text(' cited'),
			{ type: 'citation', attrs: { referenceId: 'r1' } },
			{ type: 'citation', attrs: { referenceId: 'r2' } },
			{ type: 'footnote', attrs: { text: 'A note at the foot of the page.' } },
			{ type: 'hardBreak' },
			{ type: 'mention', attrs: { id: 'x', value: '@Section 2', kind: 'section' } },
		),
		{
			type: 'box',
			attrs: { kind: 'actions', icon: 'clipboard', family: '', variant: 'soft' },
			content: [
				{ type: 'banner', attrs: { tone: 'band' }, content: [text('Box title')] },
				p(text('Inside the box.')),
			],
		},
		{
			type: 'box',
			attrs: { kind: 'callout', icon: '', family: 'info', variant: 'soft' },
			content: [p(text('A callout.'))],
		},
		{ type: 'guidance', attrs: { done: false }, content: [p(text('Write the subject here.'))] },
		{
			type: 'timeframe',
			content: [
				{ type: 'carePoint', content: [text('Timeframe for referral')] },
				{
					type: 'variants',
					content: [
						{ type: 'variant', content: [p(text('Within two weeks.'))] },
						{ type: 'variant', content: [p(text('Within four weeks.'))] },
					],
				},
			],
		},
		{
			type: 'table',
			content: [
				{
					type: 'tableRow',
					content: [cell('tableHeaderCell', 'Header A'), cell('tableHeaderCell', 'Header B')],
				},
				{
					type: 'tableRow',
					content: [
						cell('tableCell', 'Shaded', { background: 'warning' }),
						cell('tableCell', 'Plain'),
					],
				},
				{ type: 'tableRow', content: [cell('tableCell', 'Spanning both', { colspan: 2 })] },
			],
		},
		item('bullet', [
			p(text('First bullet')),
			item('ordered', [p(text('Nested number'))], { order: 3 }),
		]),
		item('bullet', [p(text('Second bullet'))]),
		item('check', [p(text('Do this'))]),
		item('check', [p(text('Do not do that'))], { negated: true }),
		item('task', [p(text('A done task'))], { checked: true }),
		item('bullet', [p(text('An icon row'))], { icon: '/template-figures/icon.png' }),
		{
			type: 'columns',
			content: [
				{ type: 'column', content: [p(text('Left column'))] },
				{ type: 'column', content: [p(text('Right column'))] },
			],
		},
		{
			type: 'figureRow',
			content: [
				{ type: 'image', attrs: { src: '/files/images/doc/a.png', alt: 'Figure A' } },
				{ type: 'image', attrs: { src: '/files/images/doc/b.png', alt: 'Figure B' } },
			],
		},
		{ type: 'image', attrs: { src: '/files/images/doc/drawing.svg', alt: 'A drawing' } },
		{
			type: 'resourceList',
			content: [
				{
					type: 'resource',
					attrs: { title: 'Cancer Council', url: 'https://www.cancer.org.au' },
					content: [p(text('Information and support.'))],
				},
				{ type: 'resource', attrs: { title: 'Principle 4', url: '#4' }, content: [] },
			],
		},
		{ type: 'blockquote', content: [p(text('A quotation.'))] },
		{ type: 'horizontalRule' },
		{ type: 'pageBreak' },
		{ type: 'timeframeSnapshot' },
		{ type: 'pathwayMap' },
	],
}

const images: Record<string, Buffer> = {
	'/files/images/doc/a.png': PNG,
	'/files/images/doc/b.png': PNG,
	'/template-figures/icon.png': PNG,
	'/files/images/doc/drawing.svg': SVG,
}

async function build(sections: DocxSection[], style: Pick<DerivedView, 'citationStyle'> = {}) {
	const derived: DerivedView = {
		...style,
		sections: { byKey: {}, byAddress: {} },
		referenceNumbers: citationNumbers(sections.map((s) => citedBody(s.titleCitations, s.body))),
		timeframes: timeframeRows(
			sections.map((s) => ({
				stepNumber: 1,
				address: '1',
				printedNumber: s.printedNumber,
				title: s.title,
				body: s.body,
			})),
		),
		map: null,
	}
	const file = await draftDocx({
		title: 'Optimal care pathway for people with test cancer',
		editionNo: 3,
		exportedAt: Date.UTC(2026, 8, 24, 2),
		exportedBy: 'Ada Drafter',
		origin: 'https://cms.example',
		sections,
		derived,
		references: [
			{
				number: 1,
				citation: 'First reference, viewed 1 May 2020, <www.example.org/one>.',
				url: null,
			},
			{ number: 2, citation: 'Second reference.', url: 'https://example.org/two' },
		],
		loadImage: async (src) => images[src] ?? null,
		template,
		templateFigures: mediaUrl(TEMPLATE, ''),
	})
	const files = unzip(file)
	const read = (name: string) => files.get(name)?.toString('utf8') ?? ''
	return { files, read, document: read('word/document.xml') }
}

/** A paragraph's XML holding the words given (one `<w:p>` to its end). */
const paragraphWith = (document: string, words: string): string => {
	const at = document.indexOf(`>${words}</w:t>`)
	if (at < 0) return ''
	const start =
		document.lastIndexOf('<w:p>', at) > document.lastIndexOf('<w:p ', at)
			? document.lastIndexOf('<w:p>', at)
			: document.lastIndexOf('<w:p ', at)
	return document.slice(start, document.indexOf('</w:p>', at) + 6)
}

describe('the draft as a Word file, on the template', () => {
	it('the representative body is a valid body', () => {
		expect(() => parseBody(everything)).not.toThrow()
	})

	it('writes every block of a core template onto the template’s styles', async () => {
		const { files, read, document } = await build([
			{
				depth: 0,
				printedNumber: 'Step 1',
				title: 'Prevention',
				titleCitations: [],
				body: publishBody(everything, 'test cancer', 'template'),
			},
			{
				depth: 1,
				printedNumber: '1.1',
				title: 'Risk factors',
				titleCitations: ['r2'],
				body: { type: 'doc', content: [p(text('Short.'))] },
			},
		])
		// The template's own parts, as they are.
		expect(read('word/styles.xml')).toContain('w:styleId="Whiteboldheader"')
		expect(files.get('word/numbering.xml')?.length).toBeGreaterThan(0)
		expect(files.get('word/theme/theme1.xml')?.length).toBeGreaterThan(0)
		// Headings in the template's heading styles, the number as the page prints it.
		expect(document).toMatch(/<w:pStyle w:val="Heading1"\/>.*?<w:t[^>]*>Step 1: Prevention<\/w:t>/)
		expect(document).toMatch(/<w:pStyle w:val="Heading2"\/>.*?<w:t[^>]*>1\.1 Risk factors<\/w:t>/)
		expect(document).toMatch(/<w:pStyle w:val="Heading3"\/>.*?<w:t[^>]*>A body heading<\/w:t>/)
		// A paragraph the CMS made is Body; marks are run properties.
		expect(paragraphWith(document, 'Bold')).toContain('<w:pStyle w:val="Body"/>')
		expect(document).toMatch(/<w:b\/><\/w:rPr><w:t[^>]*>Bold<\/w:t>/)
		expect(document).toMatch(/<w:strike\/>.*?<w:t[^>]*> strike<\/w:t>/)
		expect(document).toMatch(/<w:vertAlign w:val="subscript"\/>.*?<w:t[^>]*> down<\/w:t>/)
		// A slot is Word's yellow highlight; a link a hyperlink in the template's style.
		expect(document).toMatch(
			/<w:highlight w:val="yellow"\/>.*?<w:t[^>]*> \[insert timeframe\]<\/w:t>/,
		)
		expect(document).toMatch(
			/<w:hyperlink r:id="rId\d+" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:t[^>]*> a link<\/w:t>/,
		)
		expect(read('word/_rels/document.xml.rels')).toContain('https://example.org/guide')
		// A cross-reference to a section not in the file reads as its words.
		expect(document).toContain('> see section 1.1</w:t>')
		expect(document).toContain('>@Section 2</w:t>')
		// Citations are the template's endnotes, numbered as the page numbers them: a joined
		// run "1,2", and a reference cited again (by the heading of 1.1) its number.
		expect(document).toMatch(
			/<w:endnoteReference w:id="1"\/><\/w:r><w:r><w:rPr><w:vertAlign w:val="superscript"\/><\/w:rPr><w:t[^>]*>,<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="EndnoteReference"\/><\/w:rPr><w:endnoteReference w:id="2"\/>/,
		)
		expect(document).toMatch(
			/>1\.1 Risk factors<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="EndnoteReference"\/><\/w:rPr><w:t[^>]*>2<\/w:t>/,
		)
		const endnotes = read('word/endnotes.xml')
		expect(endnotes).toContain('w:type="separator"')
		expect(endnotes).toMatch(
			/<w:endnote w:id="1">.*?<w:endnoteRef\/>.*?>First reference, viewed 1 May 2020, &lt;<\/w:t>.*?>www\.example\.org\/one<\/w:t>/,
		)
		expect(endnotes).toMatch(/<w:endnote w:id="2">.*?>Second reference\.<\/w:t>/)
		const endnoteRels = read('word/_rels/endnotes.xml.rels')
		expect(endnoteRels).toContain('https://www.example.org/one')
		expect(endnoteRels).toContain('https://example.org/two')
		// A footnote, numbered as the template numbers its notes.
		expect(document).toContain('<w:footnoteReference w:id="1"/>')
		expect(read('word/footnotes.xml')).toContain('A note at the foot of the page.')
		expect(document).toContain('<w:numFmt w:val="lowerLetter"/>')
		// A box the CMS made, as the template draws one: in its grid style, the band a row of
		// its own in White bold header on the template's band fill, the icon the template's
		// own drawing of it.
		expect(document).toMatch(
			/<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"\/>(?:(?!<\/w:tbl>).)*<w:shd [^>]*w:fill="0F1E64"[^>]*\/><\/w:tcPr><w:p><w:pPr><w:pStyle w:val="Whiteboldheader"\/><\/w:pPr><w:r><w:drawing>(?:(?!<\/w:tbl>).)*descr="Clipboard Checked with solid fill"(?:(?!<\/w:tbl>).)*>Box title<\/w:t><\/w:r><\/w:p><\/w:tc><\/w:tr><w:tr>(?:(?!<\/w:tbl>).)*>Inside the box\.<\/w:t>/,
		)
		// A callout the CMS made, in its family's paint.
		expect(document).toMatch(
			/<w:shd w:val="clear" w:color="auto" w:fill="E5EDF6"\/>(?:(?!<\/w:tc>).)*>A callout\.<\/w:t>/,
		)
		// Guidance (a core template's, the one kind that prints it) in the instruction style.
		expect(paragraphWith(document, 'Write the subject here.')).toContain(
			'<w:pStyle w:val="OCP-instructionforwriter"/>',
		)
		// The timeframe: its stopwatch, its care point in Body, its alternatives "Or" apart.
		expect(document).toMatch(
			/descr="Stopwatch with solid fill"(?:(?!<\/w:tbl>).)*>Timeframe for referral<\/w:t>/,
		)
		expect(paragraphWith(document, 'Timeframe for referral')).toContain('<w:pStyle w:val="Body"/>')
		expect(document).toMatch(
			/>Within two weeks\.<\/w:t>.*?>Or<\/w:t>.*?>Within four weeks\.<\/w:t>/,
		)
		// A table: header cells in Table col head, a shaded cell, a span.
		expect(paragraphWith(document, 'Header A')).toContain('<w:pStyle w:val="Tablecolhead"/>')
		expect(paragraphWith(document, 'Plain')).toContain('<w:pStyle w:val="Tabletext"/>')
		expect(document).toContain('<w:gridSpan w:val="2"/>')
		expect(document).toMatch(
			/<w:shd w:val="clear" w:color="auto" w:fill="FFF3CC"\/>(?:(?!<\/w:tc>).)*>Shaded<\/w:t>/,
		)
		// Lists in the template's own list styles and numbering.
		expect(paragraphWith(document, 'First bullet')).toContain('<w:pStyle w:val="Bullet1"/>')
		expect(paragraphWith(document, 'Nested number')).toMatch(
			/<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="\d+"\/><\/w:numPr>/,
		)
		expect(paragraphWith(document, 'Do this')).toContain('<w:pStyle w:val="Checklist"/>')
		expect(paragraphWith(document, 'A done task')).toContain('<w:pStyle w:val="Checklist"/>')
		// The cancer template draws no "Do not" row: its ticks' numbering, with a cross.
		const cross = paragraphWith(document, 'Do not do that')
		expect(cross).toContain('<w:pStyle w:val="Checklist"/>')
		const crossNum = /<w:numId w:val="(\d+)"\/>/.exec(cross)?.[1]
		const numbering = read('word/numbering.xml')
		const abstractId = new RegExp(
			`<w:num w:numId="${crossNum}"><w:abstractNumId w:val="(\\d+)"/>`,
		).exec(numbering)?.[1]
		expect(numbering).toMatch(
			new RegExp(
				`<w:abstractNum w:abstractNumId="${abstractId}"[^>]*>(?:(?!</w:abstractNum>).)*?<w:lvl w:ilvl="0"(?:(?!</w:lvl>).)*<w:lvlText w:val=""/>`,
			),
		)
		// An icon row: a row of [icon | text], not numbered.
		expect(document).toMatch(
			/<w:tr>(?:(?!<\/w:tr>).)*<pic:pic(?:(?!<\/w:tr>).)*>An icon row<\/w:t>/,
		)
		expect(paragraphWith(document, 'An icon row')).not.toContain('<w:numPr>')
		// Columns, the resources, a quotation.
		expect(document).toMatch(/>Left column<\/w:t>(?:(?!<\/w:tr>).)*>Right column<\/w:t>/)
		expect(document).toContain('>Cancer Council</w:t>')
		expect(read('word/_rels/document.xml.rels')).toContain('https://www.cancer.org.au')
		expect(document).toContain('>Principle 4</w:t>')
		expect(document).toContain('>A quotation.</w:t>')
		// Images: embedded where Word can take them, the alt text where it cannot.
		expect(
			[...files.keys()].filter((name) => name.startsWith('word/media/')).length,
		).toBeGreaterThan(0)
		expect(document).toContain('descr="Figure A"')
		expect(document).toContain('>[A drawing]</w:t>')
		// The snapshot, off the timeframe boxes.
		expect(document).toMatch(
			/>Pathway step<\/w:t>.*?>Timeframe for referral<\/w:t>.*?>Within two weeks\.<\/w:t>.*?> or <\/w:t>.*?>Within four weeks\.<\/w:t>/,
		)
		expect(document).toContain('<w:br w:type="page"/>')
		// Every page headed as a draft; the file named for the document.
		const headers = [...files.keys()]
			.filter((name) => /^word\/header\d+\.xml$/.test(name))
			.map(read)
			.join('')
		expect(headers).toContain(
			'DRAFT — edition 3, not published · exported 24 September 2026 by Ada Drafter',
		)
		expect(document).toMatch(/<w:headerReference w:type="default" r:id="rId\d+"\/>/)
		expect(read('docProps/core.xml')).toContain(
			'<dc:title>Optimal care pathway for people with test cancer</dc:title>',
		)
		expect(read('[Content_Types].xml')).toContain('PartName="/word/document.xml"')
	})

	it('writes a block read from the template with its paragraph’s properties and Word id', async () => {
		const { document } = await build([
			{
				depth: 0,
				printedNumber: '1.1.1',
				title: 'Risk factors',
				titleCitations: [],
				source: '7EF46560',
				body: {
					type: 'doc',
					content: [
						{
							type: 'list',
							attrs: { kind: 'bullet' },
							content: [
								{
									type: 'paragraph',
									attrs: { source: '694DC0F7' },
									content: [text('tobacco and nicotine use (including vaping)')],
								},
							],
						},
					],
				},
			},
		])
		expect(document).toMatch(
			/<w:p w14:paraId="7EF46560" w14:textId="77777777"><w:pPr><w:pStyle w:val="Heading3"\/><\/w:pPr>/,
		)
		expect(paragraphWith(document, 'tobacco and nicotine use (including vaping)')).toMatch(
			/^<w:p w14:paraId="694DC0F7" w14:textId="77777777"><w:pPr><w:pStyle w:val="Bullet1"\/>/,
		)
	})

	it('writes a pathway without its guidance or instructions, the subject filled', async () => {
		const body: JsonNode = {
			type: 'doc',
			content: [
				p(
					text('People with '),
					text('[cancer type]', [{ type: 'placeholder', attrs: { label: '[cancer type]' } }]),
					text(' should be seen.'),
					text(' <for this pathway only>', [{ type: 'instruction' }]),
				),
				{ type: 'guidance', attrs: { done: false }, content: [p(text('Write the subject here.'))] },
			],
		}
		const { document } = await build([
			{
				depth: 0,
				printedNumber: '2.1',
				title: 'Signs',
				titleCitations: [],
				body: publishBody(body, 'test cancer', 'pathway'),
			},
		])
		expect(document).toContain('>test cancer</w:t>')
		expect(document).not.toContain('Write the subject here.')
		expect(document).not.toContain('for this pathway only')
	})

	it('prints an author–date list under the template’s References heading, else after the text under its own', async () => {
		const part = (title: string, words: string | null, key: string | null = null): DocxSection => ({
			depth: 0,
			printedNumber: null,
			title,
			titleCitations: [],
			key,
			body: { type: 'doc', content: [words ? p(text(words)) : { type: 'paragraph' }] },
		})
		const headings = (document: string) => document.split('>References</w:t>').length - 1
		const underPart = (
			await build(
				[
					part('Find out more', 'Where to read further.'),
					part('References', null, REFERENCES_PARTS.cancer),
					part('Quick reference guide', 'The guide’s words.'),
				],
				{ citationStyle: 'author-date' },
			)
		).document
		expect(headings(underPart)).toBe(1)
		const heading = underPart.indexOf('>References</w:t>')
		const entry = underPart.indexOf('Second reference.')
		expect(entry).toBeGreaterThan(heading)
		expect(entry).toBeLessThan(underPart.indexOf('The guide’s words.'))
		// No References part: the list follows the text under a heading of its own.
		const atEnd = (
			await build([part('Find out more', 'Where to read further.')], {
				citationStyle: 'author-date',
			})
		).document
		expect(headings(atEnd)).toBe(1)
		expect(atEnd.indexOf('Second reference.')).toBeGreaterThan(atEnd.indexOf('>References</w:t>'))
		expect(atEnd.indexOf('>References</w:t>')).toBeGreaterThan(
			atEnd.indexOf('Where to read further.'),
		)
	})

	it('reads an image size off its bytes, and refuses what Word cannot embed', () => {
		expect(pictureOf(PNG)).toMatchObject({ type: 'png', width: 1, height: 1 })
		expect(pictureOf(SVG)).toBeNull()
	})
})
