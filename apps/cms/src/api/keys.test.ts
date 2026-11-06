/**
 * Stable keys on every door (A-1) over the real runtime: a pathway's own section is published
 * as 9, renumbered 10 and published again. get_section and fetch find it now by its address,
 * by its key, and by the address it had in the first edition.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from '#/server/lifecycle.ts'
import { fetchItem, getSection } from './operations.ts'
import type { ApiContext } from './published.ts'

const CENTRAL = 'central'
const run = crypto.randomUUID().slice(0, 8)
const ORIGIN = 'https://pathways.test'
const DOC = { id: `k-doc-${run}`, slug: `k-path-${run}`, org: `org-k-${run}` }
const SECTION = `k-s-${run}`
const KEY = `k-key-${run}`

const body = (words: string): JsonNode => ({
	type: 'doc',
	content: [
		{ type: 'paragraph', attrs: { blockId: 'blk_k1' }, content: [{ type: 'text', text: words }] },
	],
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

async function publish(label: string) {
	await lc.requestReview(lifecycle(), {
		documentId: DOC.id,
		userId: `member@${DOC.org}`,
		note: null,
	})
	const state = await lc.documentState(lifecycle(), DOC.id, `admin@${DOC.org}`)
	if (!state.review) throw new Error('no review')
	for (const change of state.changes)
		await lc.decideSection(lifecycle(), {
			reviewId: state.review.reviewId,
			sectionId: change.sectionId,
			decision: 'approved',
			note: null,
			userId: `admin@${DOC.org}`,
		})
	return lc.publish(lifecycle(), {
		documentId: DOC.id,
		userId: `owner@${CENTRAL}`,
		label,
		releaseNotes: label,
	})
}

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'keys-test', kind: 'cancer', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values({
		id: DOC.id,
		kind: 'pathway',
		templateId: 'keys-test',
		orgId: DOC.org,
		slug: DOC.slug,
		title: 'Bowel cancer',
		subject: 'bowel cancer',
		audience: 'cancer',
	})
	await d.insert(schema.sections).values({
		id: SECTION,
		documentId: DOC.id,
		address: '9',
		key: KEY,
		canonical: false,
		title: 'Living well',
		printedNumber: '9',
		orderIndex: 1,
		ownership: 'owned',
		bodyJson: body('First words.'),
	})
	await publish('First edition')
	// Renumbered, and reworded, in the next edition.
	await d
		.update(schema.sections)
		.set({ address: '10', printedNumber: '10', bodyJson: body('Second words.') })
		.where(eq(schema.sections.id, SECTION))
	await publish('Second edition')
})

describe('stable keys on every door (A-1)', () => {
	it('finds a section by its address, its key, and the address it had in an earlier edition', async () => {
		for (const name of ['10', KEY, '9']) {
			const got = await callOperation(getSection, { slug: DOC.slug, address: name }, ctx())
			expect(got.section.address, name).toBe('10')
			expect(got.section.key).toBe(KEY)
		}
		const fetched = await callOperation(fetchItem, { id: `${DOC.slug}#9` }, ctx())
		expect(fetched.metadata).toMatchObject({ address: '10' })
		// The first edition, asked for by number, still has it as 9.
		const first = await callOperation(
			getSection,
			{ slug: DOC.slug, address: '9', version: 1 },
			ctx(),
		)
		expect(first.section.address).toBe('9')
		await expect(
			callOperation(getSection, { slug: DOC.slug, address: '11' }, ctx()),
		).rejects.toThrow(/no section "11"/)
	})
})
