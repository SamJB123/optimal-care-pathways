/**
 * The glossary on every door (V-5) over the real runtime: a core document publishes its
 * Glossary; a pathway shares it and adds an entry of its own among core's. get_glossary gives
 * each entry's term, definition and whose it is.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from '#/server/lifecycle.ts'
import { GLOSSARY_KEYS } from '#/template/glossary.ts'
import { getGlossary } from './operations.ts'
import type { ApiContext } from './published.ts'

const CENTRAL = 'central'
const run = crypto.randomUUID().slice(0, 8)
const ORIGIN = 'https://pathways.test'
const CORE = { id: `gl-core-${run}`, slug: `gl-core-${run}`, org: CENTRAL, section: `gl-cs-${run}` }
const PATH = {
	id: `gl-path-${run}`,
	slug: `gl-path-${run}`,
	org: `org-gl-${run}`,
	section: `gl-ps-${run}`,
}

const entry = (id: string, term: string, definition: string): JsonNode => ({
	type: 'resource',
	attrs: { blockId: id, title: term, url: '', afterTitle: ' – ' },
	content: [{ type: 'paragraph', content: [{ type: 'text', text: definition }] }],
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
		.values({ id: 'glossary-test', kind: 'cancer', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values([
		{
			id: CORE.id,
			kind: 'core',
			templateId: 'glossary-test',
			orgId: CENTRAL,
			slug: CORE.slug,
			title: 'Core content',
			subject: 'cancer',
			audience: 'cancer',
		},
		{
			id: PATH.id,
			kind: 'pathway',
			templateId: 'glossary-test',
			orgId: PATH.org,
			slug: PATH.slug,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
	])
	await d.insert(schema.sections).values({
		id: CORE.section,
		documentId: CORE.id,
		address: 'glossary',
		key: GLOSSARY_KEYS.cancer,
		canonical: false,
		title: 'Glossary',
		orderIndex: 1,
		ownership: 'owned',
		pathwayOwnership: 'shared',
		bodyJson: {
			type: 'doc',
			content: [
				{
					type: 'resourceList',
					attrs: { blockId: 'blk_gl' },
					content: [entry('blk_ge1', 'immunotherapy', 'Helps the immune system fight cancer.')],
				},
			],
		},
	})
	await publish(CORE.id, CENTRAL)
	await d.insert(schema.sections).values({
		id: PATH.section,
		documentId: PATH.id,
		address: 'glossary',
		key: GLOSSARY_KEYS.cancer,
		canonical: false,
		title: 'Glossary',
		orderIndex: 1,
		ownership: 'shared',
		coreSectionId: CORE.section,
		layersJson: {
			omitted: [],
			copies: [],
			inserts: [
				{
					parent: 'blk_gl',
					after: 'blk_ge1',
					nodes: [entry('blk_own', 'stoma', 'An opening on the abdomen.')],
					base: { after: 'blk_ge1', node: null },
				},
			],
		},
	})
	await publish(PATH.id, PATH.org)
})

describe('the glossary on every door (V-5)', () => {
	it('gives each entry, core’s and the pathway’s own', async () => {
		const core = await callOperation(getGlossary, { slug: CORE.slug }, ctx())
		expect(core.entries).toEqual([
			{
				term: 'immunotherapy',
				definition: 'Helps the immune system fight cancer.',
				source: 'core',
			},
		])
		const pathway = await callOperation(getGlossary, { slug: PATH.slug }, ctx())
		expect(pathway.entries).toEqual([
			{
				term: 'immunotherapy',
				definition: 'Helps the immune system fight cancer.',
				source: 'core',
			},
			{ term: 'stoma', definition: 'An opening on the abdomen.', source: 'pathway' },
		])
	})
})
