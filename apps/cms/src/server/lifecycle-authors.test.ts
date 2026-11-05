/**
 * Who changed what, through the real lifecycle (L-4): a core and a pathway that shares its
 * section are each reviewed and published; then core publishes a changed sentence and the
 * pathway changes its own line. The pathway's review reads the two apart: core's change and
 * the pathway's, each named in the section's authors and on the diff's marks, because the
 * pathway's edition froze its layers beside the core version it was resolved against.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Layers } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from './lifecycle.ts'

const CENTRAL = 'central'
const PATHWAY_ORG = 'org-authors'
const run = crypto.randomUUID().slice(0, 8)
const CORE_ID = `core-a-${run}`
const PATHWAY_ID = `pathway-a-${run}`
const S = `s-a-${run}`
const P = `p-a-${run}`

const p = (id: string, text: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content: [{ type: 'text', text }],
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const plain = (node: JsonNode | null): string =>
	node ? (node.text ?? (node.content ?? []).map(plain).join('')) : ''

const layersWith = (line: string): Layers => ({
	omitted: [],
	copies: [],
	inserts: [
		{
			parent: null,
			after: 'blk_core_b',
			nodes: [p('blk_own', line)],
			base: { after: 'blk_core_b', node: p('blk_core_b', 'Discuss family history.') },
		},
	],
})

const lifecycle = (): lc.Lifecycle => ({
	d: db(env.DB),
	auth: env.AUTH,
	rooms: env.DOCUMENT_ROOM,
	centralOrgId: async () => CENTRAL,
	origin: 'http://test.local',
	renderHtml: (body) => `<div class="ocp-body">${plain(body)}</div>`,
})

/** Review a document's draft, approve every change, publish it. */
async function reviewAndPublish(documentId: string, org: string): Promise<void> {
	const review = await lc.requestReview(lifecycle(), {
		documentId,
		userId: `member@${org}`,
		note: null,
	})
	const pins = await db(env.DB)
		.select({ sectionId: schema.reviewSections.sectionId })
		.from(schema.reviewSections)
		.where(eq(schema.reviewSections.reviewId, review.reviewId))
	for (const { sectionId } of pins)
		await lc.decideSection(lifecycle(), {
			reviewId: review.reviewId,
			sectionId,
			decision: 'approved',
			note: null,
			userId: `admin@${org}`,
		})
	await lc.publish(lifecycle(), {
		documentId,
		userId: `owner@${CENTRAL}`,
		label: null,
		releaseNotes: null,
	})
}

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'cancer-test', kind: 'cancer', label: 'test', sourceFile: 'test.pdf' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values([
		{
			id: CORE_ID,
			kind: 'core',
			templateId: 'cancer-test',
			orgId: CENTRAL,
			slug: `core-a-${run}`,
			title: 'Core content',
			subject: '[cancer type]',
			audience: 'cancer',
		},
		{
			id: PATHWAY_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: PATHWAY_ORG,
			slug: `pa-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
	])
	await d.insert(schema.sections).values([
		{
			id: S,
			documentId: CORE_ID,
			address: '1',
			canonical: true,
			printedNumber: '1',
			title: 'Referral',
			orderIndex: 1,
			ownership: 'owned',
			pathwayOwnership: 'shared',
			bodyJson: doc(
				p('blk_core_a', 'Refer within two weeks.'),
				p('blk_core_b', 'Discuss family history.'),
			),
		},
		{
			id: P,
			documentId: PATHWAY_ID,
			address: '1',
			canonical: true,
			printedNumber: '1',
			title: 'Referral',
			orderIndex: 1,
			ownership: 'shared',
			coreSectionId: S,
			layersJson: layersWith('Our own line.'),
		},
	])
})

describe('who changed what, through review and publish (L-4)', () => {
	it('before a first edition, names the pathway’s own line and marks core’s words core’s', async () => {
		await reviewAndPublish(CORE_ID, CENTRAL)
		const state = await lc.documentState(lifecycle(), PATHWAY_ID, `member@${PATHWAY_ORG}`)
		const change = state.changes.find((c) => c.sectionId === P)
		expect(change?.authors).toEqual([
			{ by: 'pathway', kind: 'added', blockId: 'blk_own', was: '', now: 'Our own line.' },
		])
	})

	it('freezes the pathway’s layers with its edition', async () => {
		await reviewAndPublish(PATHWAY_ID, PATHWAY_ORG)
		const published = await lc.publishedVersion(lifecycle(), PATHWAY_ID)
		const frozen = (
			await db(env.DB)
				.select({ layersJson: schema.versionSections.layersJson })
				.from(schema.versionSections)
				.where(
					and(
						eq(schema.versionSections.versionId, published?.versionId ?? ''),
						eq(schema.versionSections.sectionId, P),
					),
				)
		)[0]
		expect(frozen?.layersJson).toEqual(layersWith('Our own line.'))
	})

	it('after core publishes a change and the pathway changes its line, reads the two apart', async () => {
		const d = db(env.DB)
		await d
			.update(schema.sections)
			.set({
				bodyJson: doc(
					p('blk_core_a', 'Refer within four weeks.'),
					p('blk_core_b', 'Discuss family history.'),
				),
				updatedAt: new Date(),
			})
			.where(eq(schema.sections.id, S))
		await reviewAndPublish(CORE_ID, CENTRAL)
		await d
			.update(schema.sections)
			.set({ layersJson: layersWith('Our own line, revised.'), updatedAt: new Date() })
			.where(eq(schema.sections.id, P))

		const state = await lc.documentState(lifecycle(), PATHWAY_ID, `member@${PATHWAY_ORG}`)
		const change = state.changes.find((c) => c.sectionId === P)
		expect(change?.authors).toEqual(
			expect.arrayContaining([
				{
					by: 'core',
					kind: 'changed',
					blockId: 'blk_core_a',
					was: 'Refer within two weeks.',
					now: 'Refer within four weeks.',
				},
				{
					by: 'pathway',
					kind: 'changed',
					blockId: 'blk_own',
					was: 'Our own line.',
					now: 'Our own line, revised.',
				},
			]),
		)
		expect(change?.authors).toHaveLength(2)
		// The diff's marks say the same.
		const marks: { text: string; by: unknown; type: string }[] = []
		const walk = (n: JsonNode) => {
			for (const m of n.marks ?? [])
				if (m.type === 'insertion' || m.type === 'deletion')
					marks.push({ text: n.text ?? '', by: m.attrs?.by ?? null, type: m.type })
			for (const c of n.content ?? []) walk(c)
		}
		walk(change?.annotated.body ?? doc())
		expect(marks.find((m) => m.type === 'insertion' && m.text.includes('four'))?.by).toBe('core')
		expect(marks.find((m) => m.type === 'deletion' && m.text.includes('two'))?.by).toBe('core')
		expect(marks.find((m) => m.type === 'insertion' && m.text.includes('revised'))?.by).toBe(
			'pathway',
		)
	})
})
