/**
 * A pathway's printed edition on every door (decision 198) over the real runtime: a pathway
 * with no version published in the template is read in its printed edition, as version 1 —
 * listed, outlined, read section by section and part by part, its guide apart, searched, its
 * PDF the PDF as printed — and the layered reading refuses it. Once the pathway publishes in
 * the template, that edition is the current one and the print stays readable as version 1.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation, NotFound } from '@aicolab/app-kit/api'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import { indexPublishedVersion } from '#/server/search-index.ts'
import {
	fetchItem,
	getComposed,
	getDocument,
	getDocumentFull,
	getGlossary,
	getQuickReferenceGuide,
	getSection,
	listDocuments,
	listVersions,
	search,
} from './operations.ts'
import { printedSections } from './printed.ts'
import { type ApiContext, versionOf } from './published.ts'
import { createApiApp } from './server.ts'

const run = crypto.randomUUID().slice(0, 8)
const ORIGIN = 'https://pathways.test'
// The catalogue pairs a pathway with its printed edition by slug (legacy/catalogue.ts): a
// pathway of the catalogue's, whose printed file has the same name.
const SLUG = 'al-amyloidosis'
const DOC = `pr-doc-${run}`
const LEGACY = `pr-legacy-${run}`
const REF = `pr-ref-${run}`
const PDF_KEY = `legacy/pr-${run}.pdf`
// A word no other suite's text holds, for search.
const WORD = `amyloid${run}`

const text = (t: string): JsonNode => ({ type: 'text', text: t })
const paragraph = (...content: JsonNode[]): JsonNode => ({ type: 'paragraph', content })
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const id = (key: string) => `pr-${run}-${key}`

const ctx = (): ApiContext => ({ d: db(env.DB), origin: ORIGIN })

/** [key, parent key, level, heading, words] in print order. */
const PRINT: [string, string | null, number, string, JsonNode][] = [
	[
		'welcome-and-introduction',
		null,
		1,
		'Welcome and introduction',
		doc(paragraph(text('Welcome.'))),
	],
	['summary', null, 1, 'Summary', doc(paragraph(text('The guide at a glance.')))],
	[
		'summary/step-2',
		'summary',
		2,
		'Step 2: Presentation, initial investigations and referral',
		doc(paragraph(text('Checklist for presentation.'))),
	],
	['pathway-note', null, 1, 'Optimal care pathway', doc(paragraph(text('Seven steps.')))],
	[
		'step-1',
		'pathway-note',
		2,
		'Step 1: Prevention and early detection',
		doc(
			paragraph(text(`Early detection of ${WORD} matters.`), {
				type: 'citation',
				attrs: { referenceId: REF },
			}),
		),
	],
	['step-1/risk-factors', 'step-1', 3, '1.1 Risk factors', doc(paragraph(text('Age.')))],
	['appendix-a', null, 1, 'Appendix A: Supportive care domains', doc(paragraph(text('Domains.')))],
]

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'cancer-test', kind: 'cancer', label: 'test', sourceFile: 'test.pdf' })
		.onConflictDoNothing()
	await d.delete(schema.documents).where(eq(schema.documents.slug, SLUG))
	await d.delete(schema.legacyDocuments).where(eq(schema.legacyDocuments.slug, SLUG))
	await d.insert(schema.documents).values({
		id: DOC,
		kind: 'pathway',
		templateId: 'cancer-test',
		orgId: 'org-pr',
		slug: SLUG,
		title: 'Optimal care pathway for people with AL amyloidosis',
		subject: 'AL amyloidosis',
		audience: 'cancer',
	})
	await d.insert(schema.references).values({
		id: REF,
		documentId: DOC,
		citation: 'Jones A. Amyloid. 2021.',
		url: null,
	})
	await d.insert(schema.legacyDocuments).values({
		id: LEGACY,
		slug: SLUG,
		title: 'Optimal care pathway for people with AL amyloidosis',
		audience: 'cancer',
		format: 'full',
		edition: 'First edition',
		publicationDate: '2022-03-01',
		pdfKey: PDF_KEY,
	})
	await d.insert(schema.legacySections).values(
		PRINT.map(([key, parent, level, heading, body], i) => ({
			id: id(key),
			documentId: LEGACY,
			parentId: parent ? id(parent) : null,
			level,
			orderIndex: i,
			heading,
			key,
			bodyJson: body,
		})),
	)
	await env.FILES.put(PDF_KEY, '%PDF-as-printed', {
		httpMetadata: { contentType: 'application/pdf' },
	})
})

describe('a printed edition, while the pathway has published none in the template', () => {
	it('is listed as version 1, marked printed', async () => {
		const { documents } = await callOperation(listDocuments, {}, ctx())
		expect(documents.find((v) => v.slug === SLUG)).toMatchObject({
			version: 1,
			label: 'First edition',
			structure: 'printed',
			publishedAt: '2022-03-01T00:00:00.000Z',
			url: `${ORIGIN}/p/${SLUG}`,
		})
	})

	it('is outlined by the print’s keys, its guide apart, its citations numbered', async () => {
		const got = await callOperation(getDocument, { slug: SLUG }, ctx())
		expect(got.document.structure).toBe('printed')
		expect(got.outline.map((s) => s.address)).toEqual([
			'welcome-and-introduction',
			'pathway-note',
			'step-1',
			'step-1/risk-factors',
			'appendix-a',
		])
		expect(got.outline.find((s) => s.address === 'step-1/risk-factors')).toMatchObject({
			key: null,
			parentAddress: 'step-1',
			title: '1.1 Risk factors',
			ownership: 'owned',
			lastChangedVersion: 1,
			url: `${ORIGIN}/p/${SLUG}#step-1%2Frisk-factors`,
		})
		expect(got.references).toMatchObject([{ number: 1, id: REF }])
	})

	it('reads a section in each form', async () => {
		const markdown = await callOperation(getSection, { slug: SLUG, address: 'step-1' }, ctx())
		expect(markdown.section.content).toContain(WORD)
		expect(markdown.references).toMatchObject([{ number: 1, id: REF }])
		const html = await callOperation(
			getSection,
			{ slug: SLUG, address: 'step-1', format: 'html' },
			ctx(),
		)
		expect(html.section.content).toContain('ocp-body')
		const json = await callOperation(
			getSection,
			{ slug: SLUG, address: 'step-1', format: 'json' },
			ctx(),
		)
		expect(json.section.content).toMatchObject({ type: 'doc' })
	})

	it('reads a section alone, or with every section under it', async () => {
		const alone = await callOperation(getSection, { slug: SLUG, address: 'pathway-note' }, ctx())
		expect(alone.subsections).toBeUndefined()
		expect(alone.references).toEqual([])
		const whole = await callOperation(
			getSection,
			{ slug: SLUG, address: 'pathway-note', subsections: 'all' },
			ctx(),
		)
		expect(whole.section.address).toBe('pathway-note')
		expect(whole.subsections?.map((s) => [s.address, s.parentAddress])).toEqual([
			['step-1', 'pathway-note'],
			['step-1/risk-factors', 'step-1'],
		])
		expect(whole.subsections?.[0]?.content).toContain(WORD)
		// The references are the subtree's.
		expect(whole.references).toMatchObject([{ number: 1, id: REF }])
		const leaf = await callOperation(
			getSection,
			{ slug: SLUG, address: 'appendix-a', subsections: 'all' },
			ctx(),
		)
		expect(leaf.subsections).toEqual([])
	})

	it('reads part by part: front, a step, back, and the guide', async () => {
		const addresses = async (part: 'front' | '1' | 'back' | 'guide' | undefined) =>
			(await callOperation(getDocumentFull, { slug: SLUG, part }, ctx())).sections.map(
				(s) => s.address,
			)
		expect(await addresses('front')).toEqual(['welcome-and-introduction', 'pathway-note'])
		expect(await addresses('1')).toEqual(['step-1', 'step-1/risk-factors'])
		expect(await addresses('back')).toEqual(['appendix-a'])
		expect(await addresses('guide')).toEqual(['summary', 'summary/step-2'])
		expect(await addresses(undefined)).not.toContain('summary')
	})

	it('serves its "Summary" chapter as the quick reference guide, step by step', async () => {
		const guide = await callOperation(getQuickReferenceGuide, { slug: SLUG }, ctx())
		expect(guide.sections.map((s) => [s.address, s.step])).toEqual([
			['summary', null],
			['summary/step-2', 2],
		])
		expect(guide.sections[1]?.content).toContain('Checklist')
	})

	it('is the one version listed, published; no other number reads', async () => {
		const { versions } = await callOperation(listVersions, { slug: SLUG }, ctx())
		expect(versions).toEqual([
			{
				version: 1,
				status: 'published',
				label: 'First edition',
				releaseNotes: null,
				publishedAt: '2022-03-01T00:00:00.000Z',
			},
		])
		const byNumber = await callOperation(getDocument, { slug: SLUG, version: 1 }, ctx())
		expect(byNumber.document.structure).toBe('printed')
		await expect(callOperation(getDocument, { slug: SLUG, version: 2 }, ctx())).rejects.toThrow(
			NotFound,
		)
	})

	it('has no glossary entries, and the layered reading refuses it by name', async () => {
		expect((await callOperation(getGlossary, { slug: SLUG }, ctx())).entries).toEqual([])
		await expect(
			callOperation(getComposed, { cancer: SLUG, population: SLUG }, ctx()),
		).rejects.toThrow(/Still its printed edition: "al-amyloidosis"/)
	})

	it('is searched once indexed, and fetched by the id search gives', async () => {
		const d = db(env.DB)
		expect((await callOperation(search, { query: WORD }, ctx())).results).toEqual([])
		const v = await versionOf(d, SLUG)
		if (!v.printed) throw new Error('not printed')
		await indexPublishedVersion(d, v.documentId, v.versionId, await printedSections(d, v.printed))
		const { results } = await callOperation(search, { query: WORD }, ctx())
		expect(results).toMatchObject([
			{
				id: `${SLUG}#step-1`,
				address: 'step-1',
				title: 'Step 1: Prevention and early detection',
				url: `${ORIGIN}/p/${SLUG}#step-1`,
			},
		])
		const item = await callOperation(fetchItem, { id: `${SLUG}#step-1` }, ctx())
		expect(item.text).toContain(WORD)
		expect(item.metadata).toMatchObject({ version: '1' })
	})

	it('answers over REST, its PDF the PDF as printed', async () => {
		const app = createApiApp()
		const call = (path: string) => app.fetch(new Request(`${ORIGIN}${path}`), env)
		const got = await call(`/api/v1/documents/${SLUG}`)
		expect(got.status).toBe(200)
		expect(
			z.object({ document: z.object({ structure: z.string() }) }).parse(await got.json()).document
				.structure,
		).toBe('printed')
		const pdf = await call(`/api/v1/documents/${SLUG}.pdf`)
		expect(pdf.status).toBe(200)
		expect(pdf.headers.get('content-type')).toBe('application/pdf')
		expect(await pdf.text()).toBe('%PDF-as-printed')
		const guidePdf = await call(`/api/v1/documents/${SLUG}-quick-reference-guide.pdf`)
		expect(guidePdf.status).toBe(404)
	})
})

describe('once the pathway publishes in the template', () => {
	const VERSION = `pr-v2-${run}`

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.versions).values({
			id: VERSION,
			documentId: DOC,
			status: 'published',
			versionNo: 2,
			label: 'Second edition',
			createdBy: 'test',
			publishedAt: new Date('2026-11-24T00:00:00Z'),
			publishedBy: 'test',
		})
		await d.insert(schema.versionSections).values({
			versionId: VERSION,
			sectionId: id('template-1'),
			parentAddress: null,
			address: '1',
			key: 'step-1',
			title: 'Prevention and early detection',
			printedNumber: '1',
			orderIndex: 1,
			ownership: 'owned',
			hidden: false,
			pointOfCare: false,
			bodyJson: doc(paragraph(text('In the template.'))),
			markdown: 'In the template.',
			html: '<div class="ocp-body">In the template.</div>',
			lastChangedVersionNo: 2,
		})
	})

	it('reads the template edition, and the print still as version 1', async () => {
		const current = await callOperation(getDocument, { slug: SLUG }, ctx())
		expect(current.document).toMatchObject({ version: 2, structure: 'template' })
		expect(current.outline.map((s) => s.address)).toEqual(['1'])
		const print = await callOperation(
			getSection,
			{ slug: SLUG, address: 'step-1', version: 1 },
			ctx(),
		)
		expect(print.document).toMatchObject({ version: 1, structure: 'printed' })
		expect(print.section.content).toContain(WORD)
		const { versions } = await callOperation(listVersions, { slug: SLUG }, ctx())
		expect(versions.map((v) => [v.version, v.status])).toEqual([
			[2, 'published'],
			[1, 'archived'],
		])
		const { documents } = await callOperation(listDocuments, {}, ctx())
		expect(documents.filter((v) => v.slug === SLUG)).toMatchObject([{ version: 2 }])
	})
})
