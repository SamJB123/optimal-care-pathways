/**
 * The "<hyperlink to be added>" resolver: each rule on sentences taken from the 2026
 * templates, the notes it must leave alone, the rewrite of a body (the words marked, the
 * note cut out, the text around it kept), and the three templates end to end as the seed
 * maps them.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type JsonMark, type JsonNode, parseBody } from '#/content/schema.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { PRINCIPLE_PANELS } from '../principle-panels.ts'
import { TEMPLATE_ISSUE, TEMPLATES, templateByKey } from '../templates.ts'
import {
	type HyperlinkTargets,
	hyperlinkTargets,
	resolveHyperlinks,
	resolveWords,
	type ShowingDocument,
} from './hyperlinks.ts'
import { mapTemplate } from './map-to-content.ts'
import type { ExtractedDocument } from './model.ts'

const targets: HyperlinkTargets = {
	readingDefault: { slug: 'core-cancer' },
	principles: {
		slug: 'principles',
		sections: [
			{ address: 'equity', title: 'Equity' },
			{ address: 'person-centred-care', title: 'Person-centred care' },
			{ address: 'safe-and-quality-care', title: 'Safe and quality care' },
			{ address: 'supportive-care', title: 'Supportive care' },
			{
				address: 'supportive-care/domains-of-supportive-care',
				title: 'Domains of supportive care',
			},
			{ address: 'research-and-clinical-trials', title: 'Research and clinical trials' },
		],
	},
	pathways: [
		{ slug: 'older-people-with-cancer', subject: 'older people with cancer' },
		{ slug: 'breast-cancer', subject: 'breast cancer' },
	],
}

/** The cancer template's steps and the numbered sections the notes name. */
const cancer: ShowingDocument = {
	kind: 'cancer',
	sections: [
		{ address: '1', title: 'Prevention, screening and early detection' },
		{ address: '1.1.3', title: 'Genetic testing for inherited (germline) cancer risk' },
		{ address: '2', title: 'Presentation, initial investigations and referral', key: 'S2' },
		{ address: '3.2', title: 'Genetic or genomic testing' },
		{ address: '4', title: 'Treatment' },
		{ address: '4.2', title: 'Prehabilitation and optimising treatment', key: 'S42' },
		{ address: '4.3', title: 'Treatment overview' },
		{ address: '6', title: 'Managing residual, recurrent or metastatic disease', key: 'S6' },
		{
			address: '6.5',
			title: 'Supporting health and wellbeing for people with advanced (metastatic) cancer',
		},
		{ address: '6.8', title: 'Advance care planning', key: 'S68' },
		{ address: '6.9', title: 'Involvement of the primary healthcare provider', key: 'S69' },
		{ address: '7', title: 'End-of-life care', key: 'S7' },
		// Find out more repeats step titles; a correction never lands here.
		{ address: 'find-out-more/step-7-end-of-life-care', title: 'End-of-life care' },
	],
}

const principlesDoc: ShowingDocument = { kind: 'principles', sections: targets.principles.sections }

const resolved = (before: string, doc: ShowingDocument = cancer) => {
	const r = resolveWords(before, doc, targets)
	if (r.outcome !== 'resolved') throw new Error(`left: ${r.reason}`)
	return r
}
const left = (before: string, doc: ShowingDocument = cancer) => {
	const r = resolveWords(before, doc, targets)
	if (r.outcome !== 'left') throw new Error(`resolved to ${JSON.stringify(r.target)}`)
	return r.reason
}

describe('rules', () => {
	it('a Principle in a See also entry links to its section of the Principles', () => {
		expect(resolved('Supportive care (Principle) ')).toMatchObject({
			rule: 'principle',
			words: 'Supportive care (Principle)',
			target: { kind: 'link', href: '/p/principles#supportive-care' },
		})
		expect(resolved('Safety netting: in Safe and quality care (Principle) ')).toMatchObject({
			words: 'Safety netting: in Safe and quality care (Principle)',
			target: { href: '/p/principles#safe-and-quality-care' },
		})
		expect(resolved('Person-centred care (Principle): Informed consent ')).toMatchObject({
			words: 'Person-centred care (Principle): Informed consent',
			target: { href: '/p/principles#person-centred-care' },
		})
	})

	it('inside the Principles document a Principle is a cross-reference to its own section', () => {
		expect(
			resolved('Informed consent – in Person-centred care (Principle) ', principlesDoc),
		).toMatchObject({
			target: { kind: 'section', address: 'person-centred-care' },
		})
	})

	it('the Principles list takes the name and drops the second note', () => {
		expect(resolved('Equity <Link to Principle > ')).toMatchObject({
			words: 'Equity',
			target: { href: '/p/principles#equity' },
		})
	})

	it('a Principle named in a sentence links the name and the word', () => {
		expect(
			resolved(
				'Common supportive care needs for people with cancer are listed in the Supportive care principle ',
			),
		).toMatchObject({
			words: 'Supportive care principle',
			target: { href: '/p/principles#supportive-care' },
		})
	})

	it('the Principles document links to its published page', () => {
		expect(
			resolved(
				'The template focuses on pathway steps for the OCP. Pathway steps are underpinned by the Principles for Optimal Cancer Care ',
			),
		).toMatchObject({
			rule: 'document',
			words: 'Principles for Optimal Cancer Care',
			target: { href: '/p/principles' },
		})
		expect(resolved('All OCPs are underpinned by Principles for Optimal Cancer Care. ').words).toBe(
			'Principles for Optimal Cancer Care',
		)
	})

	it('a named pathway links to its published page', () => {
		expect(
			resolved('Optimal care pathway for older people with cancer ', principlesDoc),
		).toMatchObject({
			rule: 'pathway',
			target: { href: '/p/older-people-with-cancer' },
		})
		expect(left('Optimal care pathway for people with glioma ', principlesDoc)).toMatch(
			/No pathway/,
		)
	})

	it('a step is a cross-reference to that step of the showing document', () => {
		expect(
			resolved('Step 6: Managing recurrent, residual or metastatic disease (Pathway step) '),
		).toMatchObject({
			rule: 'step',
			words: 'Step 6: Managing recurrent, residual or metastatic disease (Pathway step)',
			target: { kind: 'section', address: '6' },
		})
		expect(resolved(' Step 7: End of life care (Pathway step) ').target).toMatchObject({
			address: '7',
		})
		expect(resolved('Step 4 Treatment (Pathway step) ').target).toMatchObject({ address: '4' })
		expect(resolved('Communication about genetic risk (Pathway step 1) ')).toMatchObject({
			words: 'Communication about genetic risk (Pathway step 1)',
			target: { kind: 'section', address: '1' },
		})
	})

	it('a numbered section is a cross-reference to it', () => {
		expect(resolved('3.2 Genetic or genomic testing (Pathway step) ')).toMatchObject({
			rule: 'section',
			words: '3.2 Genetic or genomic testing (Pathway step)',
			target: { address: '3.2' },
		})
		expect(
			resolved(
				'For information about genetic risk for [cancer type] see Section 1.1.3 Genetic testing inherited (germline) cancer risk ',
			),
		).toMatchObject({
			words: 'Section 1.1.3 Genetic testing inherited (germline) cancer risk',
			target: { address: '1.1.3' },
		})
		expect(
			resolved(
				'Common unmet needs for people with advanced (metastatic) cancer are listed in section 6.5. ',
			),
		).toMatchObject({
			words: 'section 6.5',
			target: { address: '6.5' },
		})
	})

	it('reads a bare number as the step or section it numbers ("See Section 4.2 for details")', () => {
		expect(resolved('…outcomes. See Section 4.2 for details. ')).toMatchObject({
			rule: 'section',
			target: { address: '4.2', key: 'S42' },
		})
		expect(resolved('…at initial presentation. See Step 2 for details. ')).toMatchObject({
			rule: 'step',
			words: 'Step 2',
			target: { address: '2', key: 'S2' },
		})
		expect(resolved('…supportive care needs. See Step 6 for further detail ')).toMatchObject({
			target: { address: '6' },
		})
	})

	it('corrects a slipped number when the title names exactly one section of its kind', () => {
		// October's slips: Advance care planning is 6.8 since Key definitions became 6.1;
		// end-of-life care is Step 7.
		expect(resolved('6.9 Advance Care Planning (Pathway step) ')).toMatchObject({
			rule: 'section',
			target: {
				address: '6.8',
				key: 'S68',
				corrected:
					'printed as Section 6.9, which is “Involvement of the primary healthcare provider”; “Advance care planning” is Section 6.8',
			},
		})
		expect(resolved('Step 6: End-of-life care (Pathway step) ')).toMatchObject({
			rule: 'step',
			target: { address: '7', key: 'S7', corrected: expect.stringMatching(/is Step 7$/) },
		})
		// The number and the title agree: nothing to correct.
		expect(resolved('6.8 Advance care planning (Pathway step) ').target).not.toHaveProperty(
			'corrected',
		)
	})

	it('leaves what it cannot be sure of', () => {
		// The number and the title disagree, and the title names no step.
		expect(left('Step 6: Voluntary assisted dying (Pathway step) ')).toMatch(
			/Step 6 of this document/,
		)
		// Words that are only part of a title correct nothing: "care" is in many.
		expect(left('Step 6: Care (Pathway step) ')).toMatch(/Step 6 of this document/)
		// The Principles document has no steps, and only a decided topic points into the
		// reader's pathway.
		expect(left('Prehabilitation (Pathway step 4) ', principlesDoc)).toMatch(/no step 4/)
		// Words decided for one template kind decide nothing in another.
		expect(left('Voluntary assisted dying ')).toMatch(/No rule/)
		// Nothing before the note to carry a link.
		expect(left('')).toMatch(/Nothing before/)
	})

	it("resolves decision 178's notes: other OCPs by kind, and the reader's own pathway", () => {
		const library = (before: string, doc: ShowingDocument) => {
			const r = resolved(before, doc)
			return r.target.kind === 'link' ? [r.words, r.target.href] : null
		}
		expect(library('Population-based OCPs ', principlesDoc)).toEqual([
			'Population-based OCPs',
			'/library?kind=population',
		])
		expect(
			library(
				'Multidisciplinary team membership for individual cancer types <Cancer-specific OCPs> ',
				principlesDoc,
			),
		).toEqual(['Cancer-specific OCPs', '/library?kind=cancer'])
		expect(
			library(
				'Population-based OCP(s) contain multidisciplinary team expertise required when discussing people from priority population groups ',
				cancer,
			),
		).toEqual(['Population-based OCP(s)', '/library?kind=population'])
		const reading = resolved('Advance care planning (Pathway step 6) ', principlesDoc)
		expect(reading.rule).toBe('reading')
		expect(reading.target).toMatchObject({
			kind: 'pathway',
			address: '6.8',
			href: '/p/core-cancer#6.8',
		})
	})
})

const text = (value: string, marks?: JsonNode['marks']): JsonNode =>
	marks ? { type: 'text', text: value, marks } : { type: 'text', text: value }
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const paragraph = (...content: JsonNode[]): JsonNode => ({ type: 'paragraph', content })

describe('typed targets (P-5)', () => {
	const equity = PRINCIPLE_PANELS.find((p) => p.principle === 'Equity')
	const quality = PRINCIPLE_PANELS.find((p) => p.principle === 'Safe and quality care')
	const personCentred = PRINCIPLE_PANELS.find((p) => p.principle === 'Person-centred care')
	if (!equity || !quality || !personCentred) throw new Error('registry')
	const keyed: HyperlinkTargets = {
		...targets,
		principles: {
			slug: 'principles',
			sections: [
				{ address: 'equity', title: 'Equity', key: 'P-EQUITY' },
				{ address: 'safe-and-quality-care', title: 'Safe and quality care', key: 'P-SQC' },
				{ address: 'person-centred-care', title: 'Person-centred care', key: 'P-PCC' },
			],
		},
	}
	// A population pathway's own considerations for three principles, as its Word file has
	// them: its drafters' words, a topic's heading paragraph among them.
	const population: ShowingDocument = {
		kind: 'population',
		sections: [
			{
				address: 'considerations/equity',
				title: 'Equity',
				key: equity.population,
				blocks: [
					{ id: 'blk_ageism', words: 'Ageism', own: true },
					{ id: 'blk_elder', words: 'Elder abuse', own: true },
					{ id: 'blk_who', words: 'The WHO defines elder abuse as …', own: true },
				],
			},
			{
				address: 'considerations/person-centred-care',
				title: 'Person-centred care',
				key: personCentred.population,
				blocks: [
					{ id: 'blk_af', words: 'Age-friendly care can be summarised as the 4Ms.', own: true },
				],
			},
			{
				address: 'considerations/safe-and-quality-care',
				title: 'Safe and quality care',
				key: quality.population,
				blocks: [{ id: 'blk_pd', words: 'Professional development', own: true }],
			},
		],
	}
	const typed = (before: string) => {
		const r = resolveWords(before, population, keyed, true)
		if (r.outcome !== 'resolved') throw new Error(`left: ${r.reason}`)
		return r
	}

	it('a Principle carries its section’s key, which the link follows', () => {
		expect(resolveWords('Equity (Principle)', cancer, keyed)).toMatchObject({
			rule: 'principle',
			target: { kind: 'link', href: '/p/principles#equity', key: 'P-EQUITY' },
		})
	})

	it('a topic in a Principle, in a population pathway’s own words, lands on its own considerations', () => {
		expect(typed('Elder abuse – in Equity (Principle)')).toMatchObject({
			rule: 'own',
			words: 'Elder abuse – in Equity (Principle)',
			target: {
				kind: 'section',
				address: 'considerations/equity',
				key: equity.population,
				block: 'blk_elder',
			},
		})
		// Any dash, or none, between the topic and "in".
		expect(typed('Ageism -- in Equity (Principle)').target).toMatchObject({ block: 'blk_ageism' })
		// A topic its section treats without a heading of its own: the section.
		expect(typed('The 4Ms – in Person-centred care (Principle)').target).toMatchObject({
			kind: 'section',
			key: personCentred.population,
			block: null,
		})
	})

	it('a topic its own section does not treat, and the template’s own words, go to the Principle', () => {
		expect(typed('Safety netting: in Safe and quality care (Principle)')).toMatchObject({
			rule: 'principle',
			target: { kind: 'link', key: 'P-SQC' },
		})
		expect(resolveWords('Elder abuse – in Equity (Principle)', population, keyed)).toMatchObject({
			rule: 'principle',
			target: { kind: 'link', key: 'P-EQUITY' },
		})
	})

	it('writes the key and block on the words, and on a See also entry', () => {
		const body: JsonNode = {
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'Elder abuse – in Equity (Principle) <hyperlink to be added>' },
					],
				},
				{
					type: 'resourceList',
					content: [
						{ type: 'resource', attrs: { title: 'Ageism – in Equity (Principle)', url: '' } },
					],
				},
			],
		}
		const { body: out } = resolveHyperlinks(
			body,
			population,
			keyed,
			(n) => n.type === 'resource',
			() => true,
		)
		const [paragraph, list] = out.content ?? []
		expect(paragraph?.content?.[0]?.marks).toEqual([
			{
				type: 'sectionLink',
				attrs: { address: 'considerations/equity', key: equity.population, block: 'blk_elder' },
			},
		])
		expect(list?.content?.[0]?.attrs).toMatchObject({
			url: '#blk_ageism',
			key: equity.population,
			block: 'blk_ageism',
		})
		expect(() => parseBody(out)).not.toThrow()
	})
})

describe('rewriting a body', () => {
	it('marks the words and cuts the note, keeping the sentence around it', () => {
		const { body, found } = resolveHyperlinks(
			doc(
				paragraph(
					text(
						'Review the Principles for Optimal Cancer Care <hyperlink to be added> when developing content.',
					),
				),
			),
			cancer,
			targets,
		)
		expect(found).toHaveLength(1)
		expect(body).toEqual(
			doc(
				paragraph(
					text('Review the '),
					text('Principles for Optimal Cancer Care', [
						{ type: 'link', attrs: { href: '/p/principles' } },
					]),
					text(' when developing content.'),
				),
			),
		)
	})

	it('keeps punctuation between the words and the note', () => {
		const bold: JsonMark = { type: 'bold' }
		const { body } = resolveHyperlinks(
			doc(
				paragraph(
					text('All OCPs are underpinned by '),
					text('Principles for Optimal Cancer Care. ', [bold]),
					text('<hyperlink to be added>'),
				),
			),
			cancer,
			targets,
		)
		expect(body).toEqual(
			doc(
				paragraph(
					text('All OCPs are underpinned by '),
					text('Principles for Optimal Cancer Care', [
						bold,
						{ type: 'link', attrs: { href: '/p/principles' } },
					]),
					text('.', [bold]),
				),
			),
		)
	})

	it('cuts a placeholder-marked note and the "<Link to Principle>" note with it', () => {
		const note: JsonMark = { type: 'placeholder', attrs: { label: '<hyperlink to be added>' } }
		const { body } = resolveHyperlinks(
			doc(
				paragraph(
					text('Equity <Link to Principle > ', [{ type: 'bold' }]),
					text('<hyperlink to be added>', [note]),
				),
			),
			cancer,
			targets,
		)
		expect(body).toEqual(
			doc(
				paragraph(
					text('Equity', [
						{ type: 'bold' },
						{ type: 'link', attrs: { href: '/p/principles#equity' } },
					]),
				),
			),
		)
	})

	it('resolves two notes in one paragraph, each from the words since the one before', () => {
		const { body, found } = resolveHyperlinks(
			doc(
				paragraph(
					text(
						'Step 6: Managing recurrent, residual or metastatic disease (Pathway step) <hyperlink to be added> Step 7: End-of-life care (Pathway step) <hyperlink to be added>',
					),
				),
			),
			cancer,
			targets,
		)
		expect(found.map((f) => f.resolution.outcome)).toEqual(['resolved', 'resolved'])
		// Each step's number and title become a reference that prints them as the step
		// stands; the rest of the printed words stay.
		expect(body).toEqual(
			doc(
				paragraph(
					{ type: 'sectionRef', attrs: { key: 'S6', address: '6', form: 'label' } },
					text(' (Pathway step) '),
					{ type: 'sectionRef', attrs: { key: 'S7', address: '7', form: 'label' } },
					text(' (Pathway step)'),
				),
			),
		)
	})

	it('writes a corrected reference to the section the title names, and a bare number as a number', () => {
		const { body, found } = resolveHyperlinks(
			doc(
				paragraph(
					text(
						'Explore goals of care (see 6.9 Advance Care Planning (Pathway step) <hyperlink to be added>). See Section 4.2 for details. <hyperlink to be added>',
					),
				),
			),
			cancer,
			targets,
		)
		expect(found.map((f) => f.resolution.outcome)).toEqual(['resolved', 'resolved'])
		expect(body).toEqual(
			doc(
				paragraph(
					text('Explore goals of care (see '),
					{ type: 'sectionRef', attrs: { key: 'S68', address: '6.8', form: 'label' } },
					text(' (Pathway step)). See Section '),
					{ type: 'sectionRef', attrs: { key: 'S42', address: '4.2', form: 'number' } },
					text(' for details.'),
				),
			),
		)
		expect(() => parseBody(body)).not.toThrow()
	})

	it('leaves an uncertain note exactly as printed', () => {
		const printed = doc(paragraph(text('Voluntary assisted dying <hyperlink to be added>')))
		const { body, found } = resolveHyperlinks(printed, cancer, targets)
		expect(body).toEqual(printed)
		expect(found[0]?.resolution).toMatchObject({ outcome: 'left' })
	})

	it('gives a noted See also entry the address its title names, and no other entry', () => {
		const noted: JsonNode = {
			type: 'resource',
			attrs: { title: 'Step 7 End-of-life care (Pathway step)', url: '' },
		}
		const plain: JsonNode = {
			type: 'resource',
			attrs: { title: 'Research and clinical trials (Principle)', url: '' },
		}
		const { body, found } = resolveHyperlinks(
			doc({ type: 'resourceList', content: [noted, plain] }),
			cancer,
			targets,
			(n) => n === noted,
		)
		expect(found).toHaveLength(1)
		expect(body.content?.[0]?.content?.map((r) => r.attrs?.url)).toEqual(['#7', ''])
	})
})

describe('the October 2026 templates', () => {
	const dataDir = join(
		import.meta.dirname,
		'..',
		'..',
		'..',
		'template',
		TEMPLATE_ISSUE,
		'extracted',
	)
	const read = (key: string): ExtractedDocument =>
		JSON.parse(readFileSync(join(dataDir, `${key}.model.json`), 'utf8'))
	const id = (kind: string, key: string) => `${kind}:${key}`
	const principles = templateByKey('principles')
	const links = hyperlinkTargets(
		mapTemplate({ model: read(principles.key), template: principles, orgId: 'test', id }),
		LEGACY_PATHWAYS,
	)
	const mapped = TEMPLATES.map((template) =>
		mapTemplate({ model: read(template.key), template, orgId: 'test', id, hyperlinks: links }),
	)

	it('finds every note, text and See also entry alike, and resolves every one (decision 178)', () => {
		// Principles, cancer template, population template.
		expect(mapped.map((m) => m.hyperlinks.length)).toEqual([26, 96, 96])
		expect(
			mapped.map((m) => m.hyperlinks.filter((h) => h.resolution.outcome === 'resolved').length),
		).toEqual([26, 96, 96])
	})

	it("makes each pathway's own consumer guide an address the pathway supplies", () => {
		const slots = mapped.map((m) =>
			m.sections.flatMap((s) => {
				const out: string[] = []
				const visit = (n: JsonNode) => {
					if (n.type === 'resource' && n.attrs?.urlSlot === true) out.push(String(n.attrs.title))
					for (const c of n.content ?? []) visit(c)
				}
				visit(s.bodyJson)
				return out
			}),
		)
		expect(slots).toEqual([
			[],
			['Guide to Best Cancer Care for people with [cancer type]'],
			['Guide to Best Cancer Care for [population group]'],
		])
	})

	it('corrects the drafts’ numbering slips to the section the title names, by its key', () => {
		// "6.9 Advance Care Planning" (3.5, 4.4.4, 6.4.2): 6.8 since Key definitions became
		// 6.1. The population template's "Step 6: End-of-life care" (6.8): Step 7.
		const corrected = mapped.map((m) =>
			m.hyperlinks.flatMap((h) =>
				h.resolution.outcome === 'resolved' &&
				h.resolution.target.kind === 'section' &&
				h.resolution.target.corrected
					? [`${h.printedNumber ?? h.address} → ${h.resolution.target.address}`]
					: [],
			),
		)
		expect(corrected).toEqual([
			[],
			['3.5 → 6.8', '4.4.4 → 6.8', '6.4.2 → 6.8'],
			['3.5 → 6.8', '4.4.4 → 6.8', '6.4.2 → 6.8', '6.8 → 7'],
		])
		// Each points at its section by the section's key.
		for (const [m, address] of [
			[mapped[1], '6.8'],
			[mapped[2], '7'],
		] as const) {
			const key = m?.sections.find((s) => s.address === address)?.key
			expect(key).toEqual(expect.any(String))
			const refs = (m?.sections ?? []).flatMap((s) => {
				const out: JsonNode[] = []
				const visit = (n: JsonNode) => {
					if (n.type === 'sectionRef' && n.attrs?.key === key) out.push(n)
					for (const c of n.content ?? []) visit(c)
				}
				visit(s.bodyJson)
				return out
			})
			expect(refs.length).toBeGreaterThan(0)
		}
	})

	it('leaves no note in the text, and every body stays valid', () => {
		// Every note resolves (decision 178), so none is left printed.
		const printed = mapped.map((m) =>
			m.sections.reduce((n, s) => {
				let count = 0
				const visit = (node: JsonNode) => {
					if (node.type === 'text')
						count += (node.text ?? '').split('<hyperlink to be added>').length - 1
					for (const child of node.content ?? []) visit(child)
				}
				visit(s.bodyJson)
				return n + count
			}, 0),
		)
		expect(printed).toEqual([0, 0, 0])
		for (const m of mapped)
			for (const s of m.sections) expect(() => parseBody(s.bodyJson)).not.toThrow()
	})
})
