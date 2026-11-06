/**
 * The Principles' population panels (P-4) over the real runtime: a population pathway whose
 * section carries the population template's key for Equity is published, and the Principles'
 * Equity panel holds it, with its address and link, on the read page's query and on
 * get_document_full; a principle the pathway has no section for has no entry of it.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from '#/server/lifecycle.ts'
import { PRINCIPLE_PANELS } from '#/template/principle-panels.ts'
import { getDocumentFull } from './operations.ts'
import { populationPanels } from './principle-panels.ts'
import type { ApiContext } from './published.ts'

const CENTRAL = 'central'
const run = crypto.randomUUID().slice(0, 8)
const PRINCIPLES_ID = `pp-principles-${run}`
const POPULATION_ID = `pp-population-${run}`
const PRINCIPLES_SLUG = `principles-${run}`
const POPULATION_SLUG = `people-in-rural-areas-${run}`
const ORIGIN = 'https://pathways.test'

const equity = PRINCIPLE_PANELS.find((p) => p.principle === 'Equity')
const communication = PRINCIPLE_PANELS.find((p) => p.principle === 'Communication')
if (!equity || !communication) throw new Error('the registry names Equity and Communication')

const text = (t: string): JsonNode => ({ type: 'text', text: t })
const doc = (words: string): JsonNode => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [text(words)] }],
})

const lifecycle = (): lc.Lifecycle => ({
	d: db(env.DB),
	auth: env.AUTH,
	rooms: env.DOCUMENT_ROOM,
	centralOrgId: async () => CENTRAL,
	origin: ORIGIN,
	renderHtml: () => '<div class="ocp-body"></div>',
})

const ctx = (): ApiContext => ({ d: db(env.DB), origin: ORIGIN })

async function publish(documentId: string, org: string) {
	await lc.requestReview(lifecycle(), { documentId, userId: `member@${org}`, note: null })
	const state = await lc.documentState(lifecycle(), documentId, `admin@${org}`)
	if (!state.review) throw new Error('no review')
	for (const change of state.changes)
		await lc.decideSection(lifecycle(), {
			reviewId: state.review.reviewId,
			sectionId: change.sectionId,
			decision: 'approved',
			note: null,
			userId: `admin@${org}`,
		})
	return lc.publish(lifecycle(), {
		documentId,
		userId: `owner@${CENTRAL}`,
		label: 'First edition',
		releaseNotes: 'Initial.',
	})
}

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'principles-test', kind: 'principles', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d
		.insert(schema.templates)
		.values({ id: 'population-test', kind: 'population', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values([
		{
			id: PRINCIPLES_ID,
			kind: 'core',
			templateId: 'principles-test',
			orgId: CENTRAL,
			slug: PRINCIPLES_SLUG,
			title: 'Principles for optimal care',
			subject: 'cancer',
			audience: 'principles',
		},
		{
			id: POPULATION_ID,
			kind: 'pathway',
			templateId: 'population-test',
			orgId: 'org-r',
			slug: POPULATION_SLUG,
			title: 'People in rural areas',
			subject: 'people in rural areas',
			audience: 'population',
		},
	])
	await d.insert(schema.sections).values([
		{
			id: `pp-s-equity-${run}`,
			documentId: PRINCIPLES_ID,
			parentId: null,
			address: '2',
			canonical: true,
			printedNumber: '2',
			title: 'Equity',
			orderIndex: 1,
			ownership: 'owned',
			pathwayOwnership: 'shared',
			bodyJson: doc('Equity means care that meets each person’s needs.'),
		},
		{
			id: `pp-p-equity-${run}`,
			documentId: POPULATION_ID,
			parentId: null,
			address: '2.2',
			key: equity.population,
			canonical: true,
			printedNumber: '2.2',
			title: 'Equity',
			orderIndex: 1,
			ownership: 'owned',
			bodyJson: doc('Travel and accommodation support makes treatment reachable.'),
		},
	])
	await publish(PRINCIPLES_ID, CENTRAL)
	await publish(POPULATION_ID, 'org-r')
})

describe('the Principles’ population panels', () => {
	it('gathers a published population pathway’s section for a principle under its note', async () => {
		const panels = await populationPanels(ctx().d)
		expect(Object.keys(panels).sort()).toEqual(PRINCIPLE_PANELS.map((p) => p.note).sort())
		const ours = (note: string) => (panels[note] ?? []).filter((e) => e.slug === POPULATION_SLUG)
		expect(ours(equity.note).map((e) => [e.title, e.address, e.href])).toEqual([
			['People in rural areas', '2.2', `/p/${POPULATION_SLUG}#2.2`],
		])
		const body = ours(equity.note)[0]?.body
		expect(JSON.stringify(body)).toContain('Travel and accommodation support')
		// No section for Communication: no entry of the pathway's in its panel.
		expect(ours(communication.note)).toEqual([])
	})

	it('serves each principle’s pathways on get_document_full for the Principles only', async () => {
		const full = await callOperation(getDocumentFull, { slug: PRINCIPLES_SLUG }, ctx())
		expect(full.populationConsiderations?.map((p) => p.principle)).toEqual(
			PRINCIPLE_PANELS.map((p) => p.principle),
		)
		const equityPanel = full.populationConsiderations?.find((p) => p.principle === 'Equity')
		expect(equityPanel?.note).toBe(equity.note)
		expect(equityPanel?.pathways.filter((p) => p.slug === POPULATION_SLUG)).toEqual([
			{
				slug: POPULATION_SLUG,
				title: 'People in rural areas',
				address: '2.2',
				url: `${ORIGIN}/p/${POPULATION_SLUG}#2.2`,
			},
		])
		const pathway = await callOperation(getDocumentFull, { slug: POPULATION_SLUG }, ctx())
		expect(pathway.populationConsiderations).toBeUndefined()
	})
})
