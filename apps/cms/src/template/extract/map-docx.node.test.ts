/**
 * Stage two against the October 2026 Word drafts (decision 159): the mapper reading what
 * the Word reader gives it. Each test pins one thing the Word drafts do differently from
 * the July PDFs: the front matter Word's outline nests under the title and the contents
 * page, the renamed instructions, authors' notes in headings, an editorial highlight
 * beside the placeholder one, figures served as their own files, and no page numbers.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { TEMPLATE_ISSUE, templateByKey } from '../templates.ts'
import { type MappedTemplate, mapTemplate } from './map-to-content.ts'
import { readDocx } from './read-docx.ts'

const sourceDir = join(import.meta.dirname, '..', '..', '..', 'template', TEMPLATE_ISSUE, 'source')

const map = (key: string): MappedTemplate => {
	const template = templateByKey(key)
	const bytes = new Uint8Array(readFileSync(join(sourceDir, template.sourceFile)))
	return mapTemplate({
		model: readDocx(bytes, template.sourceFile).model,
		template,
		orgId: 'test-org',
		id: (kind, key) => `${kind}:${key}`,
	})
}

let cancer: MappedTemplate
let population: MappedTemplate
let principles: MappedTemplate

beforeAll(() => {
	cancer = map('cancer-template')
	population = map('population-template')
	principles = map('principles')
}, 60_000)

const at = (m: MappedTemplate, address: string) => {
	const row = m.sections.find((s) => s.address === address)
	if (!row) throw new Error(`no section at ${address}`)
	return row
}
const nodes = (m: MappedTemplate): JsonNode[] => {
	const out: JsonNode[] = []
	const walk = (n: JsonNode) => {
		out.push(n)
		for (const c of n.content ?? []) walk(c)
	}
	for (const s of m.sections) walk(s.bodyJson)
	return out
}
const placeholderTexts = (m: MappedTemplate): string[] =>
	nodes(m)
		.filter((n) => n.type === 'text' && n.marks?.some((k) => k.type === 'placeholder'))
		.map((n) => n.text ?? '')

describe('stage two from Word: the October drafts mapped to the content schema', () => {
	it('places the front matter at the top, whatever the title page and contents nest', () => {
		for (const m of [cancer, population]) {
			expect(at(m, 'x-edition').parentId).toBeNull()
			const preface = at(m, 'preface')
			expect(preface.parentId).toBeNull()
			expect(preface.apparatus).toBe(false)
			for (const child of ['statement-of-acknowledgement', 'endorsement', 'publication-details'])
				expect(at(m, `preface/${child}`).parentId).toBe(preface.id)
			expect(at(m, 'contents').apparatus).toBe(true)
			expect(m.sections.filter((s) => s.address.startsWith('contents/'))).toEqual([])
		}
		expect(at(principles, 'contents').apparatus).toBe(true)
	})

	it('reads either name of the developer instructions as the template’s own part', () => {
		for (const [m, address] of [
			[cancer, 'instructions-for-ocp-developers'],
			[population, 'instructions-for-developers'],
		] as const) {
			const part = m.sections.filter((s) => s.address.startsWith(address))
			expect(part.length).toBe(5)
			expect(part.every((s) => s.instructions && !s.apparatus)).toBe(true)
		}
	})

	it('keeps an author’s "<hyperlink to be added>" out of titles and addresses', () => {
		const parent = at(population, 'population-based-considerations-for-the-principles-for-optimal')
		const principlesUnder = population.sections.filter((s) => s.parentId === parent.id)
		expect(principlesUnder.map((s) => s.title)).toEqual([
			'Person-centred care',
			'Equity',
			'Safe and quality care',
			'Multidisciplinary care',
			'Supportive care',
			'Navigation and care coordination',
			'Communication',
			'Research and clinical trials',
		])
		expect(principlesUnder.every((s) => !/hyperlink/.test(s.address))).toBe(true)
	})

	it('marks the template’s own highlight as placeholders, and no editorial highlight', () => {
		// Yellow, per the template's legend; population also carries one cyan "See also",
		// Cancer Australia's mark of an addition, which is not a slot.
		expect(placeholderTexts(cancer)).toContain('[cancer type]')
		expect(placeholderTexts(population)).toContain('[population group]')
		expect(placeholderTexts(population)).not.toContain('See also')
	})

	it('serves each figure as its own file, and drops the metafile no browser shows', () => {
		for (const [m, key] of [
			[cancer, 'cancer-template'],
			[population, 'population-template'],
			[principles, 'principles'],
		] as const) {
			const srcs = nodes(m)
				.filter((n) => n.type === 'image')
				.map((n) => String(n.attrs?.src))
			expect(srcs.length).toBeGreaterThan(5)
			for (const src of srcs)
				expect(src).toMatch(new RegExp(`^/template-figures/${key}/image\\d+\\.(svg|png)$`))
		}
		const icons = principles.sections.filter((s) => s.icon)
		expect(icons.length).toBe(8)
		for (const s of icons) expect(s.icon).toMatch(/^\/template-figures\/principles\/image\d+\.svg$/)
	})

	it('leaves source pages blank (a Word section has no page) and records the issue named', () => {
		expect(cancer.sections.every((s) => s.sourcePages === '')).toBe(true)
		expect(cancer.template).toMatchObject({
			id: 'cancer-2026-10',
			label: 'Draft for NCEG review',
			sourceFile: 'cancer-template.docx',
			pageCount: 0,
		})
	})

	it('keys every section by its heading’s Word paragraph id, once per template', () => {
		for (const m of [cancer, population, principles]) {
			const keys = m.sections.map((s) => s.key)
			expect(keys.every((k) => typeof k === 'string' && /^[0-9A-F]{8}$/.test(k))).toBe(true)
			expect(new Set(keys).size).toBe(keys.length)
		}
	})

	it('keeps the October spine: Key definitions, the research sections, the step children', () => {
		expect(at(cancer, '6.1').title).toBe('Key definitions')
		for (const n of ['1.3', '2.4', '3.7', '4.9', '5.5', '6.10', '7.4'])
			expect(at(cancer, n).title).toBe('Research and clinical trials')
		expect(at(population, '4.8').title).toBe(
			'Health service characteristics: considerations for this population group',
		)
		expect(cancer.references.length).toBe(114)
	})
})
