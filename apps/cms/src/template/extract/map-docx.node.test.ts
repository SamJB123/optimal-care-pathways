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
import { withNotes } from '#/content/notes.ts'
import { BLOCK_ID, BLOCK_NODE_NAMES, type JsonNode, parseBody } from '#/content/schema.ts'
import { TEMPLATE_ISSUE, templateByKey } from '../templates.ts'
import { readOptionsFor } from './leftovers.ts'
import { type MappedTemplate, mapCoreDocument, mapTemplate } from './map-to-content.ts'
import { readDocx } from './read-docx.ts'

const sourceDir = join(import.meta.dirname, '..', '..', '..', 'template', TEMPLATE_ISSUE, 'source')

const map = (key: string): MappedTemplate => {
	const template = templateByKey(key)
	const bytes = new Uint8Array(readFileSync(join(sourceDir, template.sourceFile)))
	return mapTemplate({
		model: readDocx(bytes, template.sourceFile, readOptionsFor(key)).model,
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

	it('links only where a reader can follow: each link Word gives a local or internal address is decided', () => {
		// In the bodies and in the notes beside them (decision 177).
		const linksIn = (m: MappedTemplate) => {
			const out: { text: string; href: string }[] = []
			const walk = (n: JsonNode) => {
				for (const k of n.marks ?? [])
					if (k.type === 'link') out.push({ text: n.text ?? '', href: String(k.attrs?.href ?? '') })
				for (const c of n.content ?? []) walk(c)
			}
			for (const s of m.sections) {
				walk(s.bodyJson)
				for (const note of s.notes) for (const c of note.content) walk(c)
			}
			return out
		}
		for (const m of [cancer, population, principles])
			expect(
				linksIn(m).filter((l) => /^file:|sharepoint\.com/i.test(l.href)),
				m.template.id,
			).toEqual([])
		// "eviQ Referral Guidelines" (decision 176, leftovers.ts): Word resolved the address
		// against a local folder.
		for (const m of [cancer, population])
			expect(linksIn(m).filter((l) => l.text === 'eviQ Referral Guidelines')).toEqual([
				{
					text: 'eviQ Referral Guidelines',
					href: 'https://www.eviq.org.au/cancer-genetics/referral-guidelines',
				},
			])
		// The Principles' introduction linked to the internal copy of its own draft.
		expect(
			linksIn(principles).filter((l) =>
				l.text.startsWith('The Principles for Optimal Cancer Care provide'),
			),
		).toEqual([expect.objectContaining({ href: '/p/principles' })])
	})

	it('serves each figure as its own file, a metafile as the SVG drawn from it', () => {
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
				expect(src).toMatch(
					new RegExp(`^/template-figures/${key}/image\\d+\\.(svg|png|emf\\.svg)$`),
				)
			// The endorsers' logo, a Windows metafile: shown as its SVG, exported as itself.
			expect(srcs).toContain(`/template-figures/${key}/image2.emf.svg`)
		}
		const icons = principles.sections.filter((s) => s.icon)
		expect(icons.length).toBe(8)
		for (const s of icons) expect(s.icon).toMatch(/^\/template-figures\/principles\/image\d+\.svg$/)
	})

	it('records the issue named, with no pages (a Word file has none; provenance is Word ids, T-10)', () => {
		expect(cancer.sections.every((s) => !('sourcePages' in s))).toBe(true)
		expect(cancer.template).toMatchObject({
			id: 'cancer-2026-10',
			label: 'Draft for NCEG review',
			sourceFile: 'cancer-template.docx',
			pageCount: null,
		})
	})

	it('refuses a model read from a PDF: a template is read from its Word file (T-9)', () => {
		const template = templateByKey('cancer-template')
		const bytes = new Uint8Array(readFileSync(join(sourceDir, template.sourceFile)))
		const { model } = readDocx(bytes, template.sourceFile, readOptionsFor(template.key))
		expect(() =>
			mapTemplate({
				model: { ...model, pages: 100 },
				template,
				orgId: 'test-org',
				id: (kind, key) => `${kind}:${key}`,
			}),
		).toThrow(/read from its Word file/)
	})

	it('keys every section once per template, and records its heading’s Word id as its source', () => {
		for (const m of [cancer, population, principles]) {
			const keys = m.sections.map((s) => s.key)
			expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true)
			expect(new Set(keys).size).toBe(keys.length)
			// Provenance, kept apart from the key: where each section came from in Word.
			expect(m.sections.every((s) => /^[0-9A-F]{8}$/.test(s.source ?? ''))).toBe(true)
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

/**
 * The mapper's grammar on the October cancer template: what the July PDF test pinned
 * page by page (boxes, alternatives, placeholders, timeframes, the snapshot, notes and
 * citations, figure rows, Find out more), held against the Word source.
 */
describe('the grammar of the October cancer template', () => {
	const body = (address: string): JsonNode[] => at(cancer, address).bodyJson.content ?? []
	/** The section as Word prints it: its notes put back where they stood (decision 177),
	 *  so a placement test checks the extraction and its inverse together. */
	const printed = (address: string): JsonNode[] => {
		const s = at(cancer, address)
		return withNotes(s.bodyJson, s.notes).content ?? []
	}
	const find = (list: JsonNode[], type: string): JsonNode[] => {
		const out: JsonNode[] = []
		const walk = (n: JsonNode) => {
			if (n.type === type) out.push(n)
			for (const c of n.content ?? []) walk(c)
		}
		for (const n of list) walk(n)
		return out
	}
	const textOf = (list: JsonNode[]): string => {
		let out = ''
		const walk = (n: JsonNode) => {
			if (n.type === 'text') out += n.text ?? ''
			for (const c of n.content ?? []) walk(c)
		}
		for (const n of list) walk(n)
		return out
	}
	const marked = (list: JsonNode[], mark: string): string[] =>
		find(list, 'text')
			.filter((n) => n.marks?.some((m) => m.type === mark))
			.map((n) => n.text ?? '')
	/** Each slot's label once: a slot Word set in two looks is two text nodes, one label. */
	const slots = (list: JsonNode[]): string[] => [
		...new Set(
			find(list, 'text').flatMap((n) =>
				(n.marks ?? []).flatMap((m) =>
					m.type === 'placeholder' && typeof m.attrs?.label === 'string' ? [m.attrs.label] : [],
				),
			),
		),
	]

	it('reads a pen box as a developer box, its prompt as guidance, its key table kept', () => {
		const epidemiology = printed('about-this-cancer/epidemiology-and-burden-of-disease')
		const [box] = find(epidemiology, 'box')
		expect(box?.attrs).toMatchObject({
			kind: 'developer',
			icon: 'pen',
			family: '',
			variant: 'soft',
		})
		expect(box?.attrs?.blockId).toMatch(BLOCK_ID)
		expect(textOf(find(box ? [box] : [], 'guidance').slice(0, 1))).toMatch(/^Complete the boxes/)
		const [table] = find(epidemiology, 'table')
		expect(table?.content?.length).toBe(6)
		expect(textOf(find(table ? [table] : [], 'tableHeaderCell'))).toContain('Incidence')
	})

	it('addresses steps and numbered sections, each shared core content or the pathway’s to write', () => {
		expect(at(cancer, '1').title).toBe('Prevention, screening and early detection')
		expect(at(cancer, '1').printedNumber).toBe('Step 1')
		expect(at(cancer, '1.1.1').parentId).toBe(at(cancer, '1.1').id)
		expect(at(cancer, '1.1').parentId).toBe(at(cancer, '1').id)
		// Decision 186: the template hands a section to each pathway to write where it asks it
		// to (its notes, a slot, a developer box), read from Word's metadata; every other
		// section is shared core content. 1.1.1 holds prompts and slots.
		expect(at(cancer, '1.1.1').pathwayOwnership).toBe('owned')
		const owned = (m: typeof cancer) =>
			m.sections.filter((s) => !s.apparatus && !s.instructions && s.pathwayOwnership === 'owned')
				.length
		const shared = (m: typeof cancer) =>
			m.sections.filter((s) => !s.apparatus && !s.instructions && s.pathwayOwnership === 'shared')
				.length
		expect([owned(cancer), shared(cancer)]).toEqual([76, 78])
		expect([owned(population), shared(population)]).toEqual([90, 67])
		expect([owned(principles), shared(principles)]).toEqual([12, 48])
	})

	it('seeds each OCP template’s quick reference guide as its core document’s QRG part (Q-1)', () => {
		for (const key of ['cancer-template', 'population-template']) {
			const template = templateByKey(key)
			const guide = template.guide
			if (!guide) throw new Error(`${key} names no guide`)
			const read = (file: string) =>
				readDocx(new Uint8Array(readFileSync(join(sourceDir, file))), file, readOptionsFor(key))
					.model
			const core = mapCoreDocument({
				model: read(template.sourceFile),
				guide: read(guide.sourceFile),
				template,
				orgId: 'test-org',
				id: (kind, k) => `${kind}:${k}`,
			})
			const part = at(core, 'quick-reference-guide')
			expect(part.parentId).toBeNull()
			const roots = core.sections.filter((s) => s.parentId === null)
			// After the template's own parts.
			expect(part.orderIndex).toBe(Math.max(...roots.map((s) => s.orderIndex)))
			const inPart = core.sections.filter((s) => s.address.startsWith('quick-reference-guide/'))
			expect(inPart.length).toBeGreaterThan(40)
			expect(inPart.every((s) => s.pointOfCare)).toBe(true)
			// Ids and keys of the part's own, never the template's.
			expect(new Set(core.sections.map((s) => s.id)).size).toBe(core.sections.length)
			// Each step's sections carry their step; developer boxes and slots make them the
			// pathway's to write (decision 186), core's text shared.
			for (const n of [1, 2, 3, 4, 5, 6, 7])
				expect(inPart.some((s) => s.stepNumber === n)).toBe(true)
			expect(inPart.some((s) => s.pathwayOwnership === 'owned')).toBe(true)
			expect(inPart.some((s) => s.pathwayOwnership === 'shared')).toBe(true)
			// The guide's own instructions to developers stay the template's, as the template's do.
			expect(
				inPart.filter((s) => s.address.includes('instructions-for')).every((s) => s.instructions),
			).toBe(true)
			for (const s of core.sections) parseBody(s.bodyJson)
		}
	})

	it('reads October’s "Option 2:" rows as alternatives, as it reads "Or" rows', () => {
		// 1.1.1: the box's prompt (with Option 1's), then two alternatives; the second opens
		// with its own prompt.
		const [box] = find(printed('1.1.1'), 'box')
		expect(box?.content?.map((n) => n.type)).toEqual(['guidance', 'variants'])
		expect(textOf(box?.content?.slice(0, 1) ?? [])).toMatch(/Option 1:/)
		const [variants] = find(box ? [box] : [], 'variants')
		expect(variants?.content).toHaveLength(2)
		expect(textOf(variants?.content?.[0]?.content?.slice(0, 1) ?? [])).toBe(
			// The words as Word has them, its trailing space kept (decision 159's round trip).
			'Risk factors for [cancer type] include: ',
		)
		const second = variants?.content?.[1]?.content ?? []
		expect(second[0]?.type).toBe('guidance')
		expect(textOf(second.slice(0, 1))).toMatch(/^Option 2:/)
		expect(textOf(second.slice(1, 2))).toBe('The causes of [cancer type] are not fully understood.')
		// "Or" rows: 1.1.3 offers three, 4.2 two.
		expect(find(body('1.1.3'), 'variants')[0]?.content).toHaveLength(3)
		const [prehab] = find(body('4.2'), 'variants')
		expect(textOf(prehab?.content?.[1]?.content ?? [])).toBe(
			'Prehabilitation is not relevant for [cancer type].',
		)
		expect(cancer.stats.variants).toBe(9)
	})

	it('marks the yellow highlight as placeholders, and the prompt as guidance', () => {
		expect(marked(body('snapshot-of-optimal-timeframes'), 'placeholder')).toContain(
			'[insert OCP name]',
		)
		expect(marked(body('2.3'), 'placeholder')).toContain('[insert timeframe]')
		const summary = body('4.3.1')
		expect(marked(summary, 'placeholder')).toEqual(
			expect.arrayContaining(['Surgery', '[cancer type]']),
		)
		expect(marked(summary, 'placeholder').some((p) => p.startsWith('Select from the list'))).toBe(
			false,
		)
		expect(textOf(find(printed('4.3.1'), 'guidance'))).toContain(
			'Select from the list of treatment modalities',
		)
		// The prompt is the section's note, not its content (decision 177).
		expect(textOf(find(summary, 'guidance'))).toBe('')
		// One slot, its words set in two looks as Word sets them: the underline on the words,
		// not on the full stop.
		expect(slots(body('3.2.2'))).toContain('liquid biopsy / circulating tumour DNA (ctDNA).')
		expect(marked(body('3.2.2'), 'underline')).toContain(
			'liquid biopsy / circulating tumour DNA (ctDNA)',
		)
		// The highlight ends before the citation; the bracket after it stays where Word set it.
		expect(slots(body('3.4'))).toEqual([
			'[Insert scale/s relevant to [cancer type] such as the Eastern Cooperative Oncology Group (ECOG) scale',
		])
		expect(textOf(body('3.4'))).toContain('(ECOG) scale]')
	})

	it('reads the stopwatch rows as timeframes, one per care point, in their developer box', () => {
		const timeframes = find(body('4.3.1'), 'timeframe')
		const carePoints = timeframes.map((t) => t.content?.[0]).filter((n) => n !== undefined)
		expect(carePoints.map((c) => c.type)).toEqual(['carePoint', 'carePoint'])
		expect(carePoints.map((c) => textOf([c]))).toEqual([
			'Timeframe for treatment',
			'Timeframe for [treatment modality]',
		])
		expect(marked(timeframes.slice(0, 1), 'placeholder')).toEqual([
			'[timeframe]',
			'[specialist referral, multidisciplinary team meeting]',
		])
		const signs = body('2.1')
		const boxed = find(signs, 'box').filter((b) => find(b.content ?? [], 'timeframe').length > 0)
		expect(boxed.map((b) => b.attrs?.kind)).toEqual(['developer'])
		expect(find(signs, 'timeframe').length).toBe(find(boxed, 'timeframe').length)
	})

	it('replaces the snapshot table with the derived node, keeping its prompt and its note', () => {
		const snapshot = body('snapshot-of-optimal-timeframes')
		expect(find(snapshot, 'table')).toEqual([])
		expect(snapshot.at(-1)?.type).toBe('timeframeSnapshot')
		// The pen box held only its prompt: the prompt is the section's note (decision 177),
		// and the box leaves with it.
		expect(find(snapshot, 'box').map((b) => b.attrs?.kind)).toEqual(['callout'])
		const [prompt] = at(cancer, 'snapshot-of-optimal-timeframes').notes
		expect(textOf(prompt?.content ?? [])).toMatch(/^Complete the schematic/)
	})

	it('keeps a checklist box whole, and a pen box with no content of its own out', () => {
		const actions = find(body('3.2.1'), 'box').filter((b) => b.attrs?.kind === 'actions')
		expect(actions).toHaveLength(1)
		const checks = find(actions, 'list').filter((l) => l.attrs?.kind === 'check')
		expect(checks).toHaveLength(7)
		expect(textOf(checks.slice(-1))).toMatch(/^Document all discussions/)
		const emptyPen = find(body('4'), 'box').filter(
			(b) => b.attrs?.kind === 'developer' && (b.content ?? []).every((c) => c.type === 'guidance'),
		)
		expect(emptyPen).toEqual([])
	})

	it('keeps footnotes as atoms carrying their note', () => {
		expect(cancer.stats.footnotes).toBe(3)
		const notes = find(body('1.1.1'), 'footnote')
		expect(notes.map((n) => n.attrs?.text)).toContain(
			'Not all risk factors are relevant for all cancer types',
		)
	})

	it('keeps icons drawn in one paragraph together as a figure row, label centred', () => {
		const [grid] = find(body('about-optimal-care-pathways/using-optimal-care-pathways'), 'columns')
		expect(grid?.content).toHaveLength(3)
		const first = grid?.content?.[0]?.content ?? []
		expect(first[0]?.type).toBe('figureRow')
		expect(find(first, 'image').map((n) => n.attrs?.alt)).toEqual([
			'Doctor male with solid fill',
			'Doctor female with solid fill',
		])
		expect(textOf(first.slice(-1))).toBe('Health professionals ')
		expect(first.at(-1)?.attrs?.textAlign).toBe('center')
	})

	it('reads a Find out more box: its title its band, group rows sub-bands, the rest entries', () => {
		const trials = body('find-out-more/step-4-treatment/clinical-trials')
		const banners = find(trials, 'banner')
		// October prints the title light, beside its icon; it is still the box's band.
		expect(banners[0]?.attrs?.tone).toBeUndefined()
		expect(textOf(banners.slice(0, 1))).toBe('Find out more')
		expect(banners.filter((b) => b.attrs?.tone === 'sub').map((b) => textOf([b]))).toEqual(
			expect.arrayContaining([
				'Teletrials and decentralised trials',
				'Interpreters and clinical trials',
			]),
		)
		expect(find(trials, 'resource').map((n) => n.attrs?.title)).toEqual(
			expect.arrayContaining([
				'NSW Regional Cancer Research Network',
				'Regional Trials Network Victoria',
			]),
		)
		// An entry whose address is an author's note is an entry, not a group's name.
		expect(
			find(body('find-out-more/supportive-care/supportive-care-screening-tools'), 'resource').map(
				(n) => n.attrs?.title,
			),
		).toEqual(expect.arrayContaining(['HEEADSS assessment', 'Malnutrition screening tool']))
		// A box of one entry on a white row is one box (no callout split off).
		const protocols = principles.sections.find(
			(s) => s.address === 'find-out-more/treatment-protocols',
		)?.bodyJson.content
		expect(find(protocols ?? [], 'box')).toHaveLength(1)
		expect(find(protocols ?? [], 'resource').map((n) => n.attrs?.title)).toEqual([
			'eviQ: Cancer treatments online',
		])
	})

	it('gives every block an id, unique in its body, the same on every reseed (F-1)', () => {
		const identified = new Set<string>(BLOCK_NODE_NAMES)
		const idsOf = (node: JsonNode): string[] => [
			...(identified.has(node.type) ? [String(node.attrs?.blockId)] : []),
			...(node.content ?? []).flatMap(idsOf),
		]
		for (const m of [cancer, population, principles])
			for (const s of m.sections) {
				const ids = idsOf(s.bodyJson)
				expect(
					ids.every((id) => BLOCK_ID.test(id)),
					s.address,
				).toBe(true)
				expect(new Set(ids).size, s.address).toBe(ids.length)
			}
		// Deterministic: a second mapping of the same file mints the same ids.
		const again = map('cancer-template')
		expect(again.sections.map((s) => idsOf(s.bodyJson))).toEqual(
			cancer.sections.map((s) => idsOf(s.bodyJson)),
		)
		// Provenance is kept apart from identity: a paragraph's source is its Word paragraph,
		// a box's the Word rows of its table, a banner's the paragraph it was read from; no id
		// carries any of them.
		const [box] = find(body('1.1.1'), 'box')
		const [paragraph] = find(box ? [box] : [], 'paragraph')
		expect(paragraph?.attrs?.source).toMatch(/^[0-9A-F]{8}$/)
		expect(box?.attrs?.source).toMatch(/^[0-9A-F]{8}(?: [0-9A-F]{8})+$/)
		const [banner] = find(body('find-out-more/step-4-treatment/clinical-trials'), 'banner')
		expect(banner?.attrs?.source).toMatch(/^[0-9A-F]{8}$/)
		for (const node of [box, paragraph, banner])
			expect(String(node?.attrs?.blockId)).not.toContain(String(node?.attrs?.source).slice(0, 8))
		// Every block a Word paragraph or row was read into says so. Only the groupings the
		// CMS makes (guidance, alternatives, entry lists, lists), a callout made from one
		// table cell (Word names the row, not the cell) and what it makes from nothing (a
		// figure, a derived view) have none.
		const unsourced = new Map<string, number>()
		const walk = (n: JsonNode) => {
			const kind = n.type === 'box' ? `box:${String(n.attrs?.kind)}` : n.type
			if (identified.has(n.type) && !n.attrs?.source)
				unsourced.set(kind, (unsourced.get(kind) ?? 0) + 1)
			for (const c of n.content ?? []) walk(c)
		}
		for (const s of cancer.sections) walk(s.bodyJson)
		expect([...unsourced.keys()].sort()).toEqual(
			expect.arrayContaining(['list', 'resourceList', 'variants']),
		)
		// The template's instructions are its notes, never its content (decision 177).
		expect(unsourced.has('guidance')).toBe(false)
		for (const kind of ['banner', 'resource', 'table', 'box:developer', 'box:resources'])
			expect(unsourced.get(kind) ?? 0, kind).toBe(0)
	})

	it('emits a valid, non-empty body for every section of every template', () => {
		for (const m of [cancer, population, principles])
			for (const s of m.sections) {
				expect(s.bodyJson.type).toBe('doc')
				expect((s.bodyJson.content ?? []).length).toBeGreaterThan(0)
				expect(() => parseBody(s.bodyJson)).not.toThrow()
			}
	})
})
