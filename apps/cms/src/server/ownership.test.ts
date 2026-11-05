/**
 * Shared core content and the pathway's own, by section (decision 186), through the real
 * lifecycle: a pathway section the template hands it to write gates its publish on its open
 * slots; taking an own copy of a whole section of shared content is the same move as an own
 * copy of a block (every block copied in its layers, each remembering core's words, so a later
 * core change is shown); returning to the shared version drops the pathway's changes.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { driftOf, layeredBody, parseLayers } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from './lifecycle.ts'

const CENTRAL = 'central'
const PATHWAY_ORG = 'org-ownership'
const run = crypto.randomUUID().slice(0, 8)
const CORE_ID = `core-o-${run}`
const PATHWAY_ID = `pathway-o-${run}`
const S_SHARED = `s-o-shared-${run}`
const S_SCAFFOLD = `s-o-scaffold-${run}`
const P_SHARED = `p-o-shared-${run}`
const P_SCAFFOLD = `p-o-scaffold-${run}`

const text = (t: string, marks?: JsonNode['marks']): JsonNode =>
	marks ? { type: 'text', text: t, marks } : { type: 'text', text: t }
const p = (id: string, ...content: JsonNode[]): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId: id },
	content,
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const plain = (node: JsonNode | null): string =>
	node ? (node.text ?? (node.content ?? []).map(plain).join('')) : ''

const sharedBody = doc(
	p('blk_s1', text('Refer within two weeks.')),
	p('blk_s2', text('Discuss family history.')),
)
const scaffoldBody = doc(
	p(
		'blk_k1',
		text('Use '),
		text('[insert scale]', [{ type: 'placeholder', attrs: { label: '[insert scale]' } }]),
		text(' here.'),
	),
)

const lifecycle = (): lc.Lifecycle => ({
	d: db(env.DB),
	auth: env.AUTH,
	rooms: env.DOCUMENT_ROOM,
	centralOrgId: async () => CENTRAL,
	origin: 'http://test.local',
	renderHtml: (body) => `<div class="ocp-body">${plain(body)}</div>`,
})

const rowOf = async (id: string) =>
	(await db(env.DB).select().from(schema.sections).where(eq(schema.sections.id, id)))[0]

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
			slug: `core-o-${run}`,
			title: 'Core content',
			subject: '[cancer type]',
			audience: 'cancer',
		},
		{
			id: PATHWAY_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: PATHWAY_ORG,
			slug: `po-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
	])
	await d.insert(schema.sections).values([
		{
			id: S_SHARED,
			documentId: CORE_ID,
			address: '1',
			canonical: true,
			title: 'Referral',
			orderIndex: 1,
			ownership: 'owned',
			pathwayOwnership: 'shared',
			bodyJson: sharedBody,
		},
		{
			id: S_SCAFFOLD,
			documentId: CORE_ID,
			address: '2',
			canonical: true,
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'owned',
			pathwayOwnership: 'owned',
			bodyJson: scaffoldBody,
		},
		{
			id: P_SHARED,
			documentId: PATHWAY_ID,
			address: '1',
			canonical: true,
			title: 'Referral',
			orderIndex: 1,
			ownership: 'shared',
			coreSectionId: S_SHARED,
			pathwayOwnership: 'shared',
		},
		{
			id: P_SCAFFOLD,
			documentId: PATHWAY_ID,
			address: '2',
			canonical: true,
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'shared',
			coreSectionId: S_SCAFFOLD,
			pathwayOwnership: 'owned',
		},
	])
})

describe('shared core content and the pathway’s own (decision 186)', () => {
	it('gates a pathway’s publish on the open slot in a section the template hands it', async () => {
		const readiness = await lc.publishReadiness(lifecycle(), PATHWAY_ID, `owner@${CENTRAL}`)
		const placeholders = readiness.items.find((i) => i.key === 'placeholders')
		expect(placeholders?.level).toBe('block')
		expect(placeholders?.sections).toEqual(['2'])
		// The template's own page never blocks on a scaffold's slot: it is the pathway's to fill.
		const template = await lc.publishReadiness(lifecycle(), CORE_ID, `owner@${CENTRAL}`)
		expect(template.items.find((i) => i.key === 'placeholders')?.level).toBe('ok')
	})

	it('refuses an own copy of the whole of a section that is the pathway’s to write', async () => {
		await expect(
			lc.divergeSection(lifecycle(), { sectionId: P_SCAFFOLD, userId: `member@${PATHWAY_ORG}` }),
		).rejects.toThrow(/write in it directly/)
	})

	it('takes an own copy of a whole section of shared content as an own copy of each block', async () => {
		const diverged = await lc.divergeSection(lifecycle(), {
			sectionId: P_SHARED,
			userId: `member@${PATHWAY_ORG}`,
		})
		// Still tied to core, held block by block: Diverge at the size of a section.
		expect(diverged?.ownership).toBe('shared')
		expect(diverged?.coreSectionId).toBe(S_SHARED)
		const layers = parseLayers(diverged?.layersJson)
		expect(layers.copies.map((c) => [c.of, c.kind])).toEqual([
			['blk_s1', 'copy'],
			['blk_s2', 'copy'],
		])
		// It reads exactly as before.
		expect(plain(layeredBody(sharedBody, layers))).toBe(plain(sharedBody))
		// Each copy remembers core's words: a later core change is shown under it (164).
		const changed = doc(
			p('blk_s1', text('Refer within four weeks.')),
			p('blk_s2', text('Discuss family history.')),
		)
		expect(driftOf(changed, layers, 'bowel cancer').map((d) => d.blockId)).toEqual(['blk_s1'])
		// A suggestion still goes to core from it (162).
		const suggestion = await lc.addComment(lifecycle(), {
			documentId: PATHWAY_ID,
			sectionId: P_SHARED,
			kind: 'suggestion',
			body: 'Four weeks is the guideline now.',
			userId: `member@${PATHWAY_ORG}`,
		})
		const forCore = await lc.suggestionsForCore(lifecycle(), CORE_ID, `admin@${CENTRAL}`)
		expect(forCore.find((s) => s.id === suggestion.id)?.pathway.diverged).toBe(true)
	})

	it('anchors a comment and a suggestion to a block, with the words and who it is for (V-6, L-2)', async () => {
		const comment = await lc.addComment(lifecycle(), {
			documentId: PATHWAY_ID,
			sectionId: P_SHARED,
			kind: 'comment',
			body: 'Is two weeks right for bowel?',
			anchor: 'blk_s1',
			quote: 'two weeks',
			audiences: ['cancer-australia'],
			userId: `member@${PATHWAY_ORG}`,
		})
		expect(comment).toMatchObject({
			anchor: 'blk_s1',
			quote: 'two weeks',
			audiences: ['cancer-australia'],
		})
		const suggestion = await lc.addComment(lifecycle(), {
			documentId: PATHWAY_ID,
			sectionId: P_SHARED,
			kind: 'suggestion',
			body: 'Name the referral pathway.',
			anchor: 'blk_s2',
			quote: 'family history',
			userId: `member@${PATHWAY_ORG}`,
		})
		const forCore = await lc.suggestionsForCore(lifecycle(), CORE_ID, `admin@${CENTRAL}`)
		expect(forCore.find((s) => s.id === suggestion.id)).toMatchObject({
			anchor: 'blk_s2',
			quote: 'family history',
		})
		// A block the section does not hold is refused, never stored as if it were.
		await expect(
			lc.addComment(lifecycle(), {
				documentId: PATHWAY_ID,
				sectionId: P_SHARED,
				kind: 'comment',
				body: 'x',
				anchor: 'blk_k1',
				userId: `member@${PATHWAY_ORG}`,
			}),
		).rejects.toThrow(/not in this section/)
	})

	it('returns to the shared version, dropping the pathway’s changes', async () => {
		const reverted = await lc.revertSection(lifecycle(), {
			sectionId: P_SHARED,
			userId: `member@${PATHWAY_ORG}`,
		})
		expect(reverted?.ownership).toBe('shared')
		expect(reverted?.layersJson).toBeNull()
		expect((await rowOf(P_SHARED))?.coreSectionId).toBe(S_SHARED)
	})
})
