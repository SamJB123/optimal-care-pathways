/**
 * Approving a review's undecided sections together, and withdrawing an edition (decision 199),
 * over the real runtime: a pathway with a printed edition, a comment and a block review is
 * reviewed in one step, published, edited and sent for review again, then withdrawn. The
 * edition is the draft again under its own number; its sections, comments, block reviews and
 * both reviews stand as they were; readers, the API and search get the printed edition again.
 * It then publishes as before, and a later edition withdrawn gives readers the one before it.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { getDocument, search } from '#/api/operations.ts'
import { printedSections } from '#/api/printed.ts'
import { type ApiContext, versionOf } from '#/api/published.ts'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import { sentMail } from '../../test/worker-runtime-entry.ts'
import * as lc from './lifecycle.ts'
import { indexPublishedVersion } from './search-index.ts'

const CENTRAL = 'central'
const ORG = 'org-w'
const run = crypto.randomUUID().slice(0, 8)
const ORIGIN = 'https://pathways.test'
// A pathway of the catalogue's (legacy/catalogue.ts), which pairs it with its printed edition.
const SLUG = 'melanoma'
const LEGACY_SLUG = 'melanoma-2nd-edition'
const CORE = `w-core-${run}`
const DOC = `w-doc-${run}`
const LEGACY = `w-legacy-${run}`
const CORE_S = `w-core-s-${run}`
const SHARED = `w-shared-${run}`
const OWNED = `w-owned-${run}`
const OTHER = `w-other-${run}`
const COMMENT = `w-comment-${run}`
const BLOCK_REVIEW = `w-block-review-${run}`
// Words no other suite's text holds, for search.
const PRINTED_WORD = `printedword${run}`
const FIRST_WORD = `firstword${run}`
const SECOND_WORD = `secondword${run}`

const text = (t: string): JsonNode => ({ type: 'text', text: t })
const paragraph = (words: string, blockId: string): JsonNode => ({
	type: 'paragraph',
	attrs: { blockId },
	content: [text(words)],
})
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content })
const plain = (node: JsonNode | null): string =>
	node ? (node.text ?? (node.content ?? []).map(plain).join('')) : ''

const lifecycle = (): lc.Lifecycle => ({
	d: db(env.DB),
	auth: env.AUTH,
	rooms: env.DOCUMENT_ROOM,
	centralOrgId: async () => CENTRAL,
	origin: ORIGIN,
	renderHtml: (body) => `<div class="ocp-body">${plain(body)}</div>`,
})
const ctx = (): ApiContext => ({ d: db(env.DB), origin: ORIGIN })

const versionsOf = async () =>
	(await db(env.DB).select().from(schema.versions).where(eq(schema.versions.documentId, DOC)))
		.sort((a, b) => a.versionNo - b.versionNo)
		.map((v) => ({ id: v.id, no: v.versionNo, status: v.status, label: v.label }))

/** What publishing must never write to, and withdrawing must leave alone. */
const draftRecord = async () => {
	const d = db(env.DB)
	return {
		sections: await d.select().from(schema.sections).where(eq(schema.sections.documentId, DOC)),
		comments: await d.select().from(schema.comments).where(eq(schema.comments.documentId, DOC)),
		blockReviews: await d
			.select()
			.from(schema.blockReviews)
			.where(eq(schema.blockReviews.documentId, DOC)),
	}
}

const requestReview = (documentId: string, org: string) =>
	lc.requestReview(lifecycle(), { documentId, userId: `member@${org}`, note: null })

const publish = (documentId: string, label: string) =>
	lc.publish(lifecycle(), {
		documentId,
		userId: `owner@${CENTRAL}`,
		label,
		releaseNotes: null,
	})

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'cancer-test', kind: 'cancer', label: 'test', sourceFile: 'test.pdf' })
		.onConflictDoNothing()
	await d.delete(schema.documents).where(eq(schema.documents.slug, SLUG))
	await d.delete(schema.legacyDocuments).where(eq(schema.legacyDocuments.slug, LEGACY_SLUG))
	await d.insert(schema.documents).values([
		{
			id: CORE,
			kind: 'core',
			templateId: 'cancer-test',
			orgId: CENTRAL,
			slug: `w-core-${run}`,
			title: 'Core content',
			subject: 'cancer',
			audience: 'cancer',
		},
		{
			id: DOC,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: ORG,
			slug: SLUG,
			title: 'Optimal care pathway for people with melanoma',
			subject: 'melanoma',
			audience: 'cancer',
		},
	])
	const section = (id: string, documentId: string, address: string) => ({
		id,
		documentId,
		parentId: null,
		address,
		canonical: true,
		printedNumber: address,
		title: `Section ${address}`,
		orderIndex: Number(address),
	})
	await d.insert(schema.sections).values([
		{
			...section(CORE_S, CORE, '1'),
			ownership: 'owned',
			pathwayOwnership: 'shared',
			bodyJson: doc(paragraph('Core words every pathway shares.', 'blk_core')),
		},
		{ ...section(SHARED, DOC, '1'), ownership: 'shared', coreSectionId: CORE_S },
		{
			...section(OWNED, DOC, '2'),
			ownership: 'owned',
			bodyJson: doc(paragraph(`The pathway’s own ${FIRST_WORD}.`, 'blk_own')),
		},
		{
			...section(OTHER, DOC, '3'),
			ownership: 'owned',
			bodyJson: doc(paragraph('A third section.', 'blk_other')),
		},
	])
	await d.insert(schema.comments).values({
		id: COMMENT,
		documentId: DOC,
		sectionId: OWNED,
		body: 'Is this still current?',
		authorId: `member@${ORG}`,
		authorName: 'A drafter',
		anchor: 'blk_own',
	})
	await d.insert(schema.blockReviews).values({
		id: BLOCK_REVIEW,
		documentId: DOC,
		sectionId: OWNED,
		blockId: 'blk_own',
		need: 'developer',
		source: 'person',
		raisedBy: `member@${ORG}`,
	})
	await d.insert(schema.legacyDocuments).values({
		id: LEGACY,
		slug: LEGACY_SLUG,
		title: 'Optimal care pathway for people with melanoma',
		audience: 'cancer',
		format: 'full',
		edition: 'Second edition',
		publicationDate: '2021-06-01',
	})
	await d.insert(schema.legacySections).values({
		id: `w-legacy-s-${run}`,
		documentId: LEGACY,
		parentId: null,
		level: 1,
		orderIndex: 0,
		heading: 'Welcome',
		key: 'welcome-and-introduction',
		bodyJson: doc(paragraph(`As printed, ${PRINTED_WORD}.`, 'blk_print')),
	})
	// The printed edition is searched, as Finalise legacy imports leaves it.
	const printed = await versionOf(d, SLUG)
	if (!printed.printed) throw new Error('not printed')
	await indexPublishedVersion(d, DOC, printed.versionId, await printedSections(d, printed.printed))
	// The core, published: what the pathway's shared section reads.
	const review = await requestReview(CORE, CENTRAL)
	await lc.approveUndecided(lifecycle(), { reviewId: review.reviewId, userId: `admin@${CENTRAL}` })
	await publish(CORE, 'Core')
})

describe('approving every undecided section together', () => {
	it('is a reviewer’s: approves what is left, keeps what was decided, and rolls up', async () => {
		const review = await requestReview(DOC, ORG)
		expect(review.sections).toBe(3)
		await expect(
			lc.approveUndecided(lifecycle(), { reviewId: review.reviewId, userId: `member@${ORG}` }),
		).rejects.toThrow(/reviewer or above/)
		await lc.decideSection(lifecycle(), {
			reviewId: review.reviewId,
			sectionId: OWNED,
			decision: 'approved',
			note: 'Read closely.',
			userId: `admin@${ORG}`,
		})
		const { approved, state } = await lc.approveUndecided(lifecycle(), {
			reviewId: review.reviewId,
			userId: `admin@${ORG}`,
		})
		expect(approved).toBe(2)
		expect(state.decision).toBe('approved')
		const rows = await db(env.DB)
			.select()
			.from(schema.reviewSections)
			.where(eq(schema.reviewSections.reviewId, review.reviewId))
		expect(rows.find((r) => r.sectionId === OWNED)?.note).toBe('Read closely.')
		expect(rows.find((r) => r.sectionId === OTHER)?.note).toBe(lc.TOGETHER_NOTE)
		// Nothing left: a second press approves none.
		expect(
			(
				await lc.approveUndecided(lifecycle(), {
					reviewId: review.reviewId,
					userId: `admin@${ORG}`,
				})
			).approved,
		).toBe(0)
	})

	it('leaves a section sent back as it is: the review still asks for changes', async () => {
		const d = db(env.DB)
		// A second review of the same draft, with one section sent back.
		const review = await requestReview(DOC, ORG)
		await lc.decideSection(lifecycle(), {
			reviewId: review.reviewId,
			sectionId: OTHER,
			decision: 'changes_requested',
			note: 'Reword.',
			userId: `admin@${ORG}`,
		})
		const { approved, state } = await lc.approveUndecided(lifecycle(), {
			reviewId: review.reviewId,
			userId: `admin@${ORG}`,
		})
		expect(approved).toBe(2)
		expect(state.decision).toBe('changes_requested')
		// Decided in full for the tests that follow.
		await d
			.update(schema.reviewSections)
			.set({ decision: 'approved' })
			.where(eq(schema.reviewSections.reviewId, review.reviewId))
	})
})

describe('withdrawing an edition', () => {
	it('undoes a first publish: the draft again, nothing of it changed, the print current', async () => {
		const d = db(env.DB)
		const before = await draftRecord()
		const [draft] = await versionsOf()
		const published = await publish(DOC, 'Third edition')
		expect(published.versionNo).toBe(draft?.no)
		expect((await callOperation(getDocument, { slug: SLUG }, ctx())).document.structure).toBe(
			'template',
		)
		expect((await callOperation(search, { query: PRINTED_WORD }, ctx())).results).toEqual([])
		// Publishing wrote to none of the draft's own record.
		expect(await draftRecord()).toEqual(before)

		// Work carries on after the publish: an edit, and a review asked for on the next draft.
		await d
			.update(schema.sections)
			.set({ bodyJson: doc(paragraph(`The pathway’s own ${SECOND_WORD}.`, 'blk_own')) })
			.where(eq(schema.sections.id, OWNED))
		const later = await requestReview(DOC, ORG)
		const edited = await draftRecord()

		await expect(
			lc.withdrawEdition(lifecycle(), { documentId: DOC, userId: `owner@${ORG}` }),
		).rejects.toThrow(/central organisation/)
		const mailBefore = sentMail.length
		const result = await lc.withdrawEdition(lifecycle(), {
			documentId: DOC,
			userId: `owner@${CENTRAL}`,
		})
		expect(result).toEqual({ versionNo: published.versionNo, current: 'printed' })

		// One version: the edition, a draft again under its own id and number.
		expect(await versionsOf()).toEqual([
			{ id: published.versionId, no: published.versionNo, status: 'draft', label: null },
		])
		expect(
			await d
				.select()
				.from(schema.versionSections)
				.where(eq(schema.versionSections.versionId, published.versionId)),
		).toEqual([])
		// The draft's record is as it was, the edit made since the publish included.
		expect(await draftRecord()).toEqual(edited)
		// Every review of it stands, the one asked for since moved onto it.
		const reviews = await d.select().from(schema.reviews).where(eq(schema.reviews.documentId, DOC))
		expect(reviews).toHaveLength(3)
		expect(new Set(reviews.map((r) => r.versionId))).toEqual(new Set([published.versionId]))
		expect(reviews.some((r) => r.id === later.reviewId)).toBe(true)
		// Readers, the API and search get the printed edition again.
		expect((await callOperation(getDocument, { slug: SLUG }, ctx())).document).toMatchObject({
			structure: 'printed',
			label: 'Second edition',
		})
		expect(
			(await callOperation(search, { query: PRINTED_WORD }, ctx())).results.map((r) => r.slug),
		).toEqual([SLUG])
		expect((await callOperation(search, { query: FIRST_WORD }, ctx())).results).toEqual([])
		// Recorded, and the team told.
		const events = await d.select().from(schema.events).where(eq(schema.events.documentId, DOC))
		expect(events.filter((e) => e.kind === 'version.withdrawn')).toHaveLength(1)
		expect(sentMail.slice(mailBefore).some((m) => m.subject.startsWith('Withdrawn:'))).toBe(true)
		await expect(
			lc.withdrawEdition(lifecycle(), { documentId: DOC, userId: `owner@${CENTRAL}` }),
		).rejects.toThrow(/no published edition/)
	})

	it('the withdrawn draft publishes again; a later edition withdrawn gives the one before', async () => {
		const d = db(env.DB)
		const approveAll = async () => {
			const review = await requestReview(DOC, ORG)
			await lc.approveUndecided(lifecycle(), {
				reviewId: review.reviewId,
				userId: `admin@${ORG}`,
			})
		}
		// The review asked for after the first publish saw one change; as the draft now
		// stands, every section is unpublished: the gate asks for review again.
		await expect(publish(DOC, 'Third edition')).rejects.toThrow(/Not ready to publish/)
		await approveAll()
		const third = await publish(DOC, 'Third edition')
		await d
			.update(schema.sections)
			.set({ bodyJson: doc(paragraph('A third section, reworded.', 'blk_other')) })
			.where(eq(schema.sections.id, OTHER))
		await approveAll()
		const fourth = await publish(DOC, 'Fourth edition')
		expect(fourth.versionNo).toBe(third.versionNo + 1)

		const result = await lc.withdrawEdition(lifecycle(), {
			documentId: DOC,
			userId: `owner@${CENTRAL}`,
		})
		expect(result).toEqual({ versionNo: fourth.versionNo, current: third.versionNo })
		expect((await versionsOf()).map((v) => [v.no, v.status, v.label])).toEqual([
			[third.versionNo, 'published', 'Third edition'],
			[fourth.versionNo, 'draft', null],
		])
		expect((await callOperation(getDocument, { slug: SLUG }, ctx())).document).toMatchObject({
			version: third.versionNo,
			structure: 'template',
		})
		// Search holds the edition readers get: its words, as it published them.
		expect(
			(await callOperation(search, { query: SECOND_WORD }, ctx())).results.map((r) => r.address),
		).toEqual(['2'])
		// The rewording is still the draft's, and still a change to publish.
		expect(
			plain(
				(await d.select().from(schema.sections).where(eq(schema.sections.id, OTHER)))[0]
					?.bodyJson ?? null,
			),
		).toBe('A third section, reworded.')
		expect((await lc.changedSections(lifecycle(), DOC)).map((s) => s.row.id)).toEqual([OTHER])
	})

	it('refuses a core document’s edition', async () => {
		await expect(
			lc.withdrawEdition(lifecycle(), { documentId: CORE, userId: `owner@${CENTRAL}` }),
		).rejects.toThrow(/core document’s edition is not withdrawn/)
	})
})
