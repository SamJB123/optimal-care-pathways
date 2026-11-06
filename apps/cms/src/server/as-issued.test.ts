/**
 * Approve as issued over the real runtime: a core document's first edition, two sections the
 * template's words as seeded and one a person edited. One step approves the two, noted as
 * issued; the edited one keeps its own review; once it is decided the core publishes. A
 * pathway's review is never approved so.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from './lifecycle.ts'

const CENTRAL = 'central'
const run = crypto.randomUUID().slice(0, 8)
const CORE = `ai-core-${run}`
const PATHWAY = `ai-path-${run}`
const body = (words: string): JsonNode => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
})
const lifecycle = (): lc.Lifecycle => ({
	d: db(env.DB),
	auth: env.AUTH,
	rooms: env.DOCUMENT_ROOM,
	centralOrgId: async () => CENTRAL,
	origin: 'https://pathways.test',
	renderHtml: () => '<div class="ocp-body"></div>',
})

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'as-issued-test', kind: 'cancer', label: 'test', sourceFile: 'test.docx' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values([
		{
			id: CORE,
			kind: 'core',
			templateId: 'as-issued-test',
			orgId: CENTRAL,
			slug: `ai-core-${run}`,
			title: 'Core content',
			subject: 'cancer',
			audience: 'cancer',
		},
		{
			id: PATHWAY,
			kind: 'pathway',
			templateId: 'as-issued-test',
			orgId: `org-ai-${run}`,
			slug: `ai-path-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
	])
	const section = (id: string, documentId: string, address: string, order: number) => ({
		id,
		documentId,
		address,
		canonical: true,
		title: `Section ${address}`,
		orderIndex: order,
		ownership: 'owned' as const,
		bodyJson: body(`The template's words in ${address}.`),
	})
	await d.insert(schema.sections).values([
		section(`ai-1-${run}`, CORE, '1', 1),
		section(`ai-2-${run}`, CORE, '2', 2),
		// Edited by a person in the CMS.
		{ ...section(`ai-3-${run}`, CORE, '3', 3), updatedBy: `member@${CENTRAL}` },
		section(`ai-p-${run}`, PATHWAY, '1', 1),
	])
})

describe('approve as issued', () => {
	it('approves a core’s untouched sections in one step; an edited one keeps its review', async () => {
		await lc.requestReview(lifecycle(), {
			documentId: CORE,
			userId: `member@${CENTRAL}`,
			note: null,
		})
		const state = await lc.documentState(lifecycle(), CORE, `admin@${CENTRAL}`)
		const reviewId = state.review?.reviewId ?? ''
		const { approved, state: after } = await lc.approveAsIssued(lifecycle(), {
			reviewId,
			userId: `admin@${CENTRAL}`,
		})
		expect(approved).toBe(2)
		expect(after.decision).toBeNull()
		const rows = await db(env.DB)
			.select()
			.from(schema.reviewSections)
			.where(eq(schema.reviewSections.reviewId, reviewId))
		expect(rows.map((r) => [r.sectionId, r.decision, r.note]).sort()).toEqual([
			[`ai-1-${run}`, 'approved', lc.AS_ISSUED_NOTE],
			[`ai-2-${run}`, 'approved', lc.AS_ISSUED_NOTE],
			[`ai-3-${run}`, null, null],
		])
		// A member is not the core's admin.
		await expect(
			lc.approveAsIssued(lifecycle(), { reviewId, userId: `member@${CENTRAL}` }),
		).rejects.toThrow()
		await lc.decideSection(lifecycle(), {
			reviewId,
			sectionId: `ai-3-${run}`,
			decision: 'approved',
			note: null,
			userId: `admin@${CENTRAL}`,
		})
		await lc.publish(lifecycle(), {
			documentId: CORE,
			userId: `owner@${CENTRAL}`,
			label: 'October 2026',
			releaseNotes: 'The October templates as issued.',
		})
		const published = await db(env.DB)
			.select()
			.from(schema.versions)
			.where(and(eq(schema.versions.documentId, CORE), eq(schema.versions.status, 'published')))
		expect(published).toHaveLength(1)
	})

	it('never approves a pathway so', async () => {
		const org = `org-ai-${run}`
		await lc.requestReview(lifecycle(), {
			documentId: PATHWAY,
			userId: `member@${org}`,
			note: null,
		})
		const state = await lc.documentState(lifecycle(), PATHWAY, `admin@${org}`)
		await expect(
			lc.approveAsIssued(lifecycle(), {
				reviewId: state.review?.reviewId ?? '',
				userId: `admin@${org}`,
			}),
		).rejects.toThrow(/Only a core document/)
	})
})
