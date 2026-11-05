/**
 * Stage one for Word against the real October 2026 template drafts (decision 159; about a
 * second for all three). Each test pins one thing the reader must get right for the
 * mapper to read the template as Cancer Australia wrote it: the heading spine, the Word
 * habits it undoes (a soft return in a heading, numbering switched off, symbol-font list
 * glyphs, headings inside tables), table spans and header cells, the icons the boxes are
 * named by, notes numbered as printed, and internal links landing on a bookmark.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { readOptionsFor } from './leftovers.ts'
import type {
	Block,
	ExtractedDocument,
	Figure,
	ListItem,
	Paragraph,
	Section,
	TextRun,
} from './model.ts'
import { plainText } from './model.ts'
import { readDocx } from './read-docx.ts'

const sourceDir = join(import.meta.dirname, '..', '..', '..', 'template', '2026-10', 'source')
const read = (key: string) =>
	readDocx(
		new Uint8Array(readFileSync(join(sourceDir, `${key}.docx`))),
		`${key}.docx`,
		readOptionsFor(key),
	)

let cancer: ExtractedDocument
let population: ExtractedDocument
let principles: ExtractedDocument

beforeAll(() => {
	cancer = read('cancer-template').model
	population = read('population-template').model
	principles = read('principles').model
}, 60_000)

const allSections = (sections: Section[]): Section[] =>
	sections.flatMap((s) => [s, ...allSections(s.children)])
const flatBlocks = (blocks: Block[]): Block[] =>
	blocks.flatMap((b) => {
		if (b.kind === 'list') return [b, ...b.items.flatMap((i) => flatBlocks(i.blocks))]
		if (b.kind === 'table')
			return [b, ...b.rows.flatMap((r) => r.cells.flatMap((c) => flatBlocks(c.blocks)))]
		return [b]
	})
const blocksOf = (m: ExtractedDocument): Block[] => [
	...flatBlocks(m.front),
	...allSections(m.sections).flatMap((s) => flatBlocks(s.blocks)),
]
const paragraphsOf = (m: ExtractedDocument): Paragraph[] =>
	blocksOf(m).filter((b): b is Paragraph => b.kind === 'paragraph')
const runsOf = (m: ExtractedDocument): TextRun[] => [
	...paragraphsOf(m).flatMap((p) => p.runs),
	...allSections(m.sections).flatMap((s) => s.heading),
]
const itemsOf = (m: ExtractedDocument): ListItem[] =>
	blocksOf(m).flatMap((b) => (b.kind === 'list' ? b.items : []))
const figuresOf = (m: ExtractedDocument): Figure[] =>
	blocksOf(m).filter((b): b is Figure => b.kind === 'figure')
const byNumber = (m: ExtractedDocument, number: string) =>
	allSections(m.sections).find((s) => s.number === number)

describe('the heading spine', () => {
	it('reads the October numbering: Key definitions, the research sections, the retitles', () => {
		for (const m of [cancer, population]) {
			expect(byNumber(m, '6.1')?.headingText).toBe('6.1 Key definitions')
			expect(byNumber(m, '6.10')?.headingText).toBe('6.10 Research and clinical trials')
			for (const n of ['1.3', '2.4', '3.7', '4.9', '5.5', '7.4'])
				expect(byNumber(m, n)?.headingText).toMatch(/Research and clinical trials$/)
			expect(byNumber(m, '2.2')?.headingText).toBe(
				'2.2 Assessment by the primary healthcare provider',
			)
			for (let step = 1; step <= 7; step++) expect(byNumber(m, `Step ${step}`)).toBeDefined()
		}
		expect(byNumber(population, '4.8')?.headingText).toMatch(/^4\.8 Health service characteristics/)
		expect(byNumber(population, '3.1.1')).toBeUndefined()
	})

	it('nests numbered sections under their step', () => {
		const step6 = byNumber(cancer, 'Step 6')
		expect(step6?.children.map((s) => s.number).filter(Boolean)).toEqual([
			'6.1',
			'6.2',
			'6.3',
			'6.4',
			'6.5',
			'6.6',
			'6.7',
			'6.8',
			'6.9',
			'6.10',
		])
	})

	it('keeps a title broken by a soft return whole, and splits off body text set smaller', () => {
		expect(cancer.title).toBe('Optimal Care Pathway for people with [insert cancer type]')
		expect(population.title).toBe('Optimal care pathway for [insert population group] with cancer')
		const s323 = byNumber(cancer, '3.2.3')
		expect(s323?.headingText).toBe('3.2.3 Pharmacogenetics')
		const first = s323?.blocks[0]
		expect(first?.kind === 'paragraph' && plainText(first.runs)).toMatch(
			/^Pharmacogenetics can influence/,
		)
	})

	it('drops empty heading paragraphs and records each heading paragraph id', () => {
		for (const m of [cancer, population, principles])
			for (const s of allSections(m.sections)) {
				expect(s.headingText).not.toBe('')
				expect(s.paraId).toMatch(/^[0-9A-F]{8}$/)
			}
	})
})

describe('lists', () => {
	it('reads markers from the numbering definitions, symbol-font glyphs translated', () => {
		const items = itemsOf(cancer)
		const markers = new Set(items.map((i) => i.marker))
		expect(markers).toEqual(new Set(['bullet', 'check', 'dash']))
		expect(items.filter((i) => i.marker === 'check').length).toBeGreaterThan(200)
		expect(items.every((i) => !/[-]/.test(i.label))).toBe(true)
		expect(items.find((i) => i.marker === 'check')?.label).toBe('✓')
	})

	it('nests a deeper level in the item before it', () => {
		const nested = itemsOf(cancer).filter((i) =>
			i.blocks.some((b) => b.kind === 'list' && b.items.every((x) => x.marker === 'dash')),
		)
		expect(nested.length).toBeGreaterThan(20)
	})

	it('reads a listed style with its numbering switched off as a paragraph', () => {
		// "Bullet 1" paragraphs with numId 0 show no marker in Word.
		expect(itemsOf(cancer).every((i) => i.label.trim() !== '')).toBe(true)
	})
})

describe('tables', () => {
	it('carries spans and header cells as Word states them', () => {
		const tables = blocksOf(cancer).filter((b) => b.kind === 'table')
		const cells = tables.flatMap((t) => t.rows.flatMap((r) => r.cells))
		expect(cells.some((c) => c.colSpan > 1)).toBe(true)
		expect(cells.some((c) => c.rowSpan > 1)).toBe(true)
		expect(cells.filter((c) => c.header).length).toBeGreaterThan(cells.length / 2)
	})

	it('puts a shaded cell’s fill behind its paragraphs, and highlights behind their runs', () => {
		const shaded = paragraphsOf(cancer).filter((p) => p.background === '#c6d9f1')
		expect(shaded.length).toBeGreaterThan(100)
		const yellow = runsOf(cancer).filter((r) => r.background === '#ffff00')
		expect(yellow.some((r) => /cancer type/i.test(r.text))).toBe(true)
	})
})

describe('figures', () => {
	it('reads the band icons by their alt text, small, from their SVG', () => {
		const pens = figuresOf(cancer).filter((f) => /Calligraphy Pen/.test(f.alt))
		expect(pens.length).toBeGreaterThan(60)
		for (const pen of pens) {
			expect(pen.bbox?.[2]).toBeLessThanOrEqual(40)
			expect(pen.media).toMatch(/^word\/media\/.+\.svg$/)
		}
	})

	it('keeps the steps schematic as a figure of the section its heading opens', () => {
		const steps = allSections(cancer.sections).find(
			(s) => s.headingText === 'Steps of the Optimal Care Pathway',
		)
		const schematic = steps?.blocks.find((b): b is Figure => b.kind === 'figure')
		expect(schematic?.media).toMatch(/\.png$/)
		expect(schematic?.bbox?.[2]).toBeGreaterThan(300)
	})

	it('opens up a principle’s title row: the heading starts the section, the icon is its icon', () => {
		const withIcons = allSections(principles.sections).filter((s) => s.icon)
		expect(withIcons.map((s) => s.headingText)).toEqual([
			'Person-centred care',
			'Equity',
			'Safe and quality care',
			'Multidisciplinary care',
			'Supportive care',
			'Navigation and care coordination',
			'Communication',
			'Research and clinical trials',
		])
		for (const s of withIcons) expect(s.icon?.media).toMatch(/\.svg$/)
	})
})

describe('notes and links', () => {
	it('numbers endnotes as printed, in the order they are first cited', () => {
		expect(cancer.endnotes.map((e) => e.number)).toEqual(
			Array.from({ length: cancer.endnotes.length }, (_, i) => i + 1),
		)
		expect(cancer.endnotes.length).toBe(114)
		expect(cancer.endnotes.every((e) => plainText(e.runs).trim().length > 10)).toBe(true)
		const firstCited = runsOf(cancer).find((r) => r.endnote !== null)
		expect(firstCited?.endnote).toBe(1)
	})

	it('labels footnotes in the document’s own format', () => {
		expect(cancer.footnotes.map((f) => f.label)).toEqual(['a', 'b', 'c'])
		expect(cancer.footnotes.every((f) => f.blocks.length > 0)).toBe(true)
	})

	it('lands every internal link on a bookmark a section holds', () => {
		for (const m of [cancer, population, principles]) {
			const anchors = new Set(allSections(m.sections).flatMap((s) => s.anchors ?? []))
			const targets = runsOf(m).flatMap((r) =>
				r.link && 'anchor' in r.link ? [r.link.anchor] : [],
			)
			expect(targets.length).toBeGreaterThan(50)
			expect(targets.filter((t) => !anchors.has(t))).toEqual([])
		}
	})
})

describe('the population template', () => {
	it('reads a section per principle under the population considerations', () => {
		const parent = allSections(population.sections).find((s) =>
			s.headingText.startsWith('Population-based considerations for the Principles'),
		)
		expect(
			parent?.children.map((s) => s.headingText.replace(/\s*<hyperlink to be added>$/, '')),
		).toEqual([
			'Person-centred care',
			'Equity',
			'Safe and quality care',
			'Multidisciplinary care',
			'Supportive care',
			'Navigation and care coordination',
			'Communication',
			'Research and clinical trials',
		])
	})
})
