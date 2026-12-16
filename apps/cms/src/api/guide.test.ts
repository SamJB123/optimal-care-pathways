/**
 * The quick reference guide from the guide part (Q-4) over the real runtime: a cancer pathway
 * and a population pathway, each with its guide part, are published. The guide is its part's
 * sections, each with its step; the document read whole leaves the guide to its own door, and
 * reads it as a part; and the two guides read together meet step by step, though each titles
 * itself and its step in its own words.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from '#/server/lifecycle.ts'
import { getComposed, getDocumentFull, getQuickReferenceGuide } from './operations.ts'
import { type ApiContext, alignedGuide, sectionsOfVersion, versionOf } from './published.ts'

const CENTRAL = 'central'
const run = crypto.randomUUID().slice(0, 8)
const ORIGIN = 'https://pathways.test'
const CANCER = { id: `g-cancer-${run}`, slug: `g-bowel-${run}`, org: 'org-gc' }
const POPULATION = { id: `g-pop-${run}`, slug: `g-older-${run}`, org: 'org-gp' }

const paragraph = (id: string, words: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: `blk_${id}` },
	content: [{ type: 'text', text: words }],
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })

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

/** A pathway with Step 2 and a guide: its title, its steps, its Step 2 timeframes. */
function sectionsOf(
	p: { id: string },
	guideTitle: string,
	stepSlug: string,
	timeframes: JsonNode[],
): (typeof schema.sections.$inferInsert)[] {
	const id = (s: string) => `${p.id}-${s}`
	const part = 'quick-reference-guide'
	const title = `${part}/${guideTitle}`
	const steps = `${title}/steps-of-the-optimal-care-pathway`
	const step = `${steps}/${stepSlug}`
	const row = (
		key: string,
		address: string,
		parentId: string | null,
		order: number,
		heading: string,
		body: JsonNode,
	): typeof schema.sections.$inferInsert => ({
		id: id(key),
		documentId: p.id,
		parentId,
		address,
		canonical: false,
		title: heading,
		orderIndex: order,
		ownership: 'owned',
		bodyJson: body,
	})
	return [
		row(
			'step2',
			'2',
			null,
			1,
			'Presentation, initial investigations and referral',
			doc(paragraph(`${p.id}-b2`, 'Refer promptly.')),
		),
		row('part', part, null, 2, 'Quick reference guide', doc({ type: 'paragraph' })),
		row(
			'title',
			title,
			id('part'),
			3,
			'Optimal care pathway',
			doc(paragraph(`${p.id}-bt`, 'This guide.')),
		),
		row(
			'steps',
			steps,
			id('title'),
			4,
			'Steps of the Optimal Care Pathway',
			doc({ type: 'paragraph' }),
		),
		row('gstep', step, id('steps'), 5, 'Presentation and referral', doc({ type: 'paragraph' })),
		row('tf', `${step}/timeframes`, id('gstep'), 6, 'Timeframes', doc(...timeframes)),
	]
}

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'guide-test', kind: 'cancer', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values([
		{
			id: CANCER.id,
			kind: 'pathway',
			templateId: 'guide-test',
			orgId: CANCER.org,
			slug: CANCER.slug,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
		{
			id: POPULATION.id,
			kind: 'pathway',
			templateId: 'guide-test',
			orgId: POPULATION.org,
			slug: POPULATION.slug,
			title: 'Older people',
			subject: 'older people',
			audience: 'population',
		},
	])
	// One pathway a statement: D1 takes so many variables to a statement.
	await d
		.insert(schema.sections)
		.values(
			sectionsOf(
				CANCER,
				'optimal-care-pathway-for-people-with-2',
				'step-2-presentation-initial-investigations-and-referral',
				[paragraph('c-tf', 'Investigations within 2 weeks.')],
			),
		)
	await d
		.insert(schema.sections)
		.values(
			sectionsOf(
				POPULATION,
				'optimal-care-pathway-for-with-cancer-2',
				'step-2-presentation-and-referral',
				[
					paragraph('p-tf', 'Investigations within 2 weeks.'),
					paragraph('p-own', 'Allow for frailty assessment.'),
				],
			),
		)
	await publish(CANCER.id, CANCER.org)
	await publish(POPULATION.id, POPULATION.org)
})

describe('the quick reference guide from its part (Q-4)', () => {
	it('is the guide part’s sections, each with its step, read on the guide’s page', async () => {
		const guide = await callOperation(getQuickReferenceGuide, { slug: CANCER.slug }, ctx())
		expect(guide.sections.map((s) => [s.title, s.step])).toEqual([
			['Optimal care pathway', null],
			['Steps of the Optimal Care Pathway', null],
			['Presentation and referral', 2],
			['Timeframes', 2],
		])
		expect(guide.sections[3]?.url).toBe(
			`${ORIGIN}/p/${CANCER.slug}/quick-reference-guide#${encodeURIComponent(
				'quick-reference-guide/optimal-care-pathway-for-people-with-2/steps-of-the-optimal-care-pathway/step-2-presentation-initial-investigations-and-referral/timeframes',
			)}`,
		)
	})

	it('leaves the guide out of the document read whole, and reads it as a part', async () => {
		const whole = await callOperation(getDocumentFull, { slug: CANCER.slug }, ctx())
		expect(whole.sections.map((s) => s.address)).toEqual(['2'])
		const part = await callOperation(getDocumentFull, { slug: CANCER.slug, part: 'guide' }, ctx())
		expect(part.sections.map((s) => s.title)).toEqual([
			'Optimal care pathway',
			'Steps of the Optimal Care Pathway',
			'Presentation and referral',
			'Timeframes',
		])
	})

	it('keeps the cover, edition and main guide as separate roots when all three occur', async () => {
		const d = db(env.DB)
		const all = await sectionsOfVersion(d, await versionOf(d, CANCER.slug))
		const title = all.find((s) => s.parentAddress === 'quick-reference-guide')
		if (!title) throw new Error('Guide title missing')
		const extra = ['cover-title', 'x-edition'].map((id) => ({
			...title,
			sectionId: id,
			address: `quick-reference-guide/${id}`,
			title: id,
		}))
		const mapped = alignedGuide([...extra, ...all])
		expect(mapped.filter((s) => !s.parentAddress).map((s) => s.address)).toEqual([
			'quick-reference-guide/cover',
			'quick-reference-guide/x-edition',
			'quick-reference-guide',
		])
		expect(new Set(mapped.map((s) => s.address)).size).toBe(mapped.length)
		expect(mapped.some((s) => s.parentAddress === s.address)).toBe(false)
	})

	it('can supply a single combined guide step with its own subheadings', async () => {
		const section = 'quick-reference-guide/steps-of-the-optimal-care-pathway/step-2'
		const composed = await callOperation(
			getComposed,
			{ cancer: CANCER.slug, population: POPULATION.slug, part: 'guide', section },
			ctx(),
		)
		expect(composed.sections.map((s) => s.address)).toEqual([section, `${section}/timeframes`])
		expect(composed.sections[1]?.headings.map((h) => h.from)).toEqual([
			CANCER.slug,
			POPULATION.slug,
		])
	})

	it('reads two guides together step by step, the words both hold once', async () => {
		const composed = await callOperation(
			getComposed,
			{ cancer: CANCER.slug, population: POPULATION.slug, part: 'guide', format: 'json' },
			ctx(),
		)
		const timeframes = composed.sections.find((s) => s.title === 'Timeframes')
		expect(timeframes?.from).toBe(CANCER.slug)
		expect(timeframes?.blocks.map((b) => [b.source, b.from, b.alsoIn])).toEqual([
			['pathway', CANCER.slug, [POPULATION.slug]],
			['pathway', POPULATION.slug, []],
		])
		// Read alone, the document without its guide.
		const plain = await callOperation(
			getComposed,
			{ cancer: CANCER.slug, population: POPULATION.slug, format: 'json' },
			ctx(),
		)
		expect(plain.sections.map((s) => s.address)).toEqual(['2'])
	})
})
