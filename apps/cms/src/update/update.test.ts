/**
 * Milestone 2's doors through the real lifecycle: the reconciliation view's passages and what
 * the team decides about one (U-2: keep it, move it between a shared and an owned section,
 * drop it with its reason), and the review states, capacities and slot decisions the publish
 * gate reads (V-1, U-5, V-2; decisions 190, 191, 193).
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { snapshotFingerprint, snapshotTable, type TimeframeRow } from '#/content/derived.ts'
import { layeredBody, parseLayers } from '#/content/layers.ts'
import { publishableHash } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import * as lc from '#/server/lifecycle.ts'
import * as actions from './actions.ts'
import * as reconcile from './reconcile.ts'

const CENTRAL = 'central'
const ORG = 'org-update'
const run = crypto.randomUUID().slice(0, 8)
const CORE_ID = `core-u-${run}`
const PATHWAY_ID = `pathway-u-${run}`
const STATES_ID = `pathway-us-${run}`
const S_SHARED = `s-u-shared-${run}`
const S_SCAFFOLD = `s-u-scaffold-${run}`
const P_SHARED = `p-u-shared-${run}`
const P_OWNED = `p-u-owned-${run}`
const Q_OWNED = `q-u-owned-${run}`
const Q_SHARED = `q-u-shared-${run}`
const RULE_ID = `rule-u-${run}`
const MEMBER = `member@${ORG}`
const pid = (n: number) => `passage-u-${run}-${n}`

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
const ids = (body: JsonNode | null | undefined) =>
	(body?.content ?? []).map((n) => n.attrs?.blockId)

const coreBlock = p('blk_c1', text('Refer within two weeks.'))
const slot = (id: string) =>
	p(
		id,
		text('Use '),
		text('[insert scale]', [{ type: 'placeholder', attrs: { label: '[insert scale]' } }]),
		text(' here.'),
	)
const first = p('blk_e1', text('The edition says this first.'))
const third = p('blk_e3', text('The edition says this too.'))
const second = p('blk_e2', text('A passage placed here.'))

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
const passageOf = async (id: string) =>
	(
		await db(env.DB)
			.select()
			.from(schema.migrationPassages)
			.where(eq(schema.migrationPassages.id, id))
	)[0]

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
			slug: `core-u-${run}`,
			title: 'Core content',
			subject: '[cancer type]',
			audience: 'cancer',
		},
		...[PATHWAY_ID, STATES_ID].map((id, i) => ({
			id,
			kind: 'pathway' as const,
			templateId: 'cancer-test',
			orgId: ORG,
			slug: `pu-${i}-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer' as const,
		})),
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
			bodyJson: doc(coreBlock),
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
			bodyJson: doc(slot('blk_k1')),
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
			// The edition's passages after core's blocks, to place (decision 188).
			layersJson: {
				omitted: [],
				copies: [],
				inserts: [
					{
						parent: null,
						after: 'blk_c1',
						nodes: [first, third],
						base: { after: 'blk_c1', node: coreBlock },
					},
				],
			},
		},
		{
			id: P_OWNED,
			documentId: PATHWAY_ID,
			address: '2',
			canonical: true,
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'owned',
			pathwayOwnership: 'owned',
			bodyJson: doc(slot('blk_k1'), second),
		},
		{
			id: Q_OWNED,
			documentId: STATES_ID,
			address: '2',
			canonical: true,
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'owned',
			pathwayOwnership: 'owned',
			bodyJson: doc(slot('blk_t'), p('blk_n', text('Words found nowhere.'))),
		},
		{
			id: Q_SHARED,
			documentId: STATES_ID,
			address: '1',
			canonical: true,
			title: 'Referral',
			orderIndex: 1,
			ownership: 'shared',
			coreSectionId: S_SHARED,
			pathwayOwnership: 'shared',
		},
	])
	await d.insert(schema.migrationRules).values({
		id: RULE_ID,
		heading: 'Initial referral',
		opens: 'Every patient',
		why: 'The template now says it for every pathway.',
		decidedBy: 'Cancer Australia',
		recordedIn: 'the marked-up edition',
		createdBy: 'test',
	})
	const passage = (
		n: number,
		state: (typeof schema.migrationPassages.$inferInsert)['state'],
		more: Partial<typeof schema.migrationPassages.$inferInsert>,
	) => ({
		id: pid(n),
		documentId: PATHWAY_ID,
		legacySectionId: `legacy-u-${run}-${n}`,
		orderIndex: n,
		page: 10 + n,
		heading: 'Referral',
		text: `Passage ${n}`,
		state,
		...more,
	})
	await d
		.insert(schema.migrationPassages)
		.values([
			passage(0, 'to-place', { sectionId: P_SHARED, blockId: 'blk_e1' }),
			passage(1, 'placed', { sectionId: P_OWNED, blockId: 'blk_e2' }),
			passage(2, 'to-place', { sectionId: P_SHARED, blockId: 'blk_e3' }),
			passage(3, 'rule', { ruleId: RULE_ID }),
			passage(4, 'covered', { coreBlockId: 'blk_c1' }),
		])
})

describe('the printed edition, passage by passage (U-2)', () => {
	it('lists every passage in the edition’s order with its state, rule, core words and the gaps', async () => {
		const view = await reconcile.reconciliation(lifecycle(), {
			documentId: PATHWAY_ID,
			userId: MEMBER,
		})
		expect(view.passages.map((x) => [x.id, x.state])).toEqual([
			[pid(0), 'to-place'],
			[pid(1), 'placed'],
			[pid(2), 'to-place'],
			[pid(3), 'rule'],
			[pid(4), 'covered'],
		])
		expect(view.passages[3]?.rule).toEqual({
			why: 'The template now says it for every pathway.',
			decidedBy: 'Cancer Australia',
			recordedIn: 'the marked-up edition',
		})
		expect(view.passages[4]?.core).toEqual({
			text: 'Refer within two weeks.',
			address: '1',
			title: 'Referral',
		})
		// The template's slot the edition never filled is a gap.
		expect(view.gaps.map((g) => [g.sectionId, g.blockId])).toEqual([[P_OWNED, 'blk_k1']])
		expect(view.may).toBe(true)
		const viewer = await reconcile.reconciliation(lifecycle(), {
			documentId: PATHWAY_ID,
			userId: `viewer@${ORG}`,
		})
		expect(viewer.may).toBe(false)
		await expect(
			reconcile.reconciliation(lifecycle(), { documentId: PATHWAY_ID, userId: 'nobody' }),
		).rejects.toThrow(/not on this pathway/)
	})

	it('keeps a passage where the migration put it, the draft untouched', async () => {
		const before = await rowOf(P_SHARED)
		await reconcile.decidePassage(lifecycle(), {
			documentId: PATHWAY_ID,
			passageId: pid(0),
			action: 'keep',
			toSectionId: null,
			reason: null,
			userId: MEMBER,
		})
		expect((await passageOf(pid(0)))?.state).toBe('placed')
		expect((await rowOf(P_SHARED))?.layersJson).toEqual(before?.layersJson)
	})

	it('refuses a viewer, and a drop without its reason', async () => {
		const drop = (userId: string, reason: string | null) =>
			reconcile.decidePassage(lifecycle(), {
				documentId: PATHWAY_ID,
				passageId: pid(0),
				action: 'drop',
				toSectionId: null,
				reason,
				userId,
			})
		await expect(drop(`viewer@${ORG}`, 'Not needed')).rejects.toThrow(/drafter or above/)
		await expect(drop(MEMBER, '  ')).rejects.toThrow(/needs its reason/)
	})

	it('drops a passage with its reason: its block leaves the shared section’s layers', async () => {
		await reconcile.decidePassage(lifecycle(), {
			documentId: PATHWAY_ID,
			passageId: pid(0),
			action: 'drop',
			toSectionId: null,
			reason: 'The template now says this.',
			userId: MEMBER,
		})
		const row = await rowOf(P_SHARED)
		const reads = layeredBody(doc(coreBlock), row?.layersJson)
		expect(ids(reads)).toEqual(['blk_c1', 'blk_e3'])
		expect(row?.draftHash).toBe(await publishableHash(reads, 'bowel cancer'))
		expect(await passageOf(pid(0))).toMatchObject({
			state: 'dropped',
			reason: 'The template now says this.',
			sectionId: null,
			blockId: null,
			decidedBy: MEMBER,
		})
	})

	it('moves a passage from a shared section to the end of an owned one', async () => {
		await reconcile.decidePassage(lifecycle(), {
			documentId: PATHWAY_ID,
			passageId: pid(2),
			action: 'move',
			toSectionId: P_OWNED,
			reason: null,
			userId: MEMBER,
		})
		// The shared section's last own block gone, its layers are none: it reads core.
		expect((await rowOf(P_SHARED))?.layersJson).toBeNull()
		const owned = await rowOf(P_OWNED)
		expect(ids(owned?.bodyJson)).toEqual(['blk_k1', 'blk_e2', 'blk_e3'])
		expect(owned?.draftHash).toBe(await publishableHash(owned?.bodyJson ?? null, 'bowel cancer'))
		expect(await passageOf(pid(2))).toMatchObject({ state: 'moved', sectionId: P_OWNED })
	})

	it('moves a passage from an owned section to after core’s blocks in a shared one', async () => {
		await reconcile.decidePassage(lifecycle(), {
			documentId: PATHWAY_ID,
			passageId: pid(1),
			action: 'move',
			toSectionId: P_SHARED,
			reason: 'It belongs with referral.',
			userId: MEMBER,
		})
		expect(ids((await rowOf(P_OWNED))?.bodyJson)).toEqual(['blk_k1', 'blk_e3'])
		const layers = parseLayers((await rowOf(P_SHARED))?.layersJson)
		expect(layers.inserts).toEqual([
			{
				parent: null,
				after: 'blk_c1',
				nodes: [second],
				base: { after: 'blk_c1', node: coreBlock },
			},
		])
		expect(ids(layeredBody(doc(coreBlock), layers))).toEqual(['blk_c1', 'blk_e2'])
		expect(await passageOf(pid(1))).toMatchObject({
			state: 'moved',
			sectionId: P_SHARED,
			reason: 'It belongs with referral.',
		})
	})

	it('refuses a passage that is not in the draft', async () => {
		await expect(
			reconcile.decidePassage(lifecycle(), {
				documentId: PATHWAY_ID,
				passageId: pid(3),
				action: 'move',
				toSectionId: P_OWNED,
				reason: null,
				userId: MEMBER,
			}),
		).rejects.toThrow(/not in the draft/)
	})
})

describe('review states, capacities and slot decisions (V-1, U-5, V-2)', () => {
	const items = () => actions.openItems(lifecycle(), { documentId: STATES_ID, userId: MEMBER })
	const gate = async (key: string) =>
		(await lc.publishReadiness(lifecycle(), STATES_ID, `owner@${ORG}`)).items.find(
			(i) => i.key === key,
		)

	it('flags words found in neither the edition nor the template, and lists the open slot', async () => {
		const open = await items()
		// The slot's words are the template's; the other block's are nobody's.
		expect(open.blocks.map((b) => [b.blockId, b.provenance])).toEqual([['blk_n', 'unsourced']])
		expect(open.slots.map((s) => [s.blockId, s.decision])).toEqual([['blk_t', null]])
		expect((await gate('unsourced'))?.level).toBe('warn')
	})

	it('clears unsourced words for the words they had: changed, they are flagged again', async () => {
		const clear = (userId: string) =>
			actions.clearUnsourced(lifecycle(), {
				documentId: STATES_ID,
				sectionId: Q_OWNED,
				blockId: 'blk_n',
				userId,
			})
		await expect(clear(MEMBER)).rejects.toThrow(/reviewer or above/)
		await clear(`admin@${ORG}`)
		expect((await items()).blocks).toEqual([])
		expect((await gate('unsourced'))?.level).toBe('ok')
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: doc(slot('blk_t'), p('blk_n', text('Words found nowhere, changed.'))) })
			.where(eq(schema.sections.id, Q_OWNED))
		expect((await items()).blocks.map((b) => b.blockId)).toEqual(['blk_n'])
	})

	it('blocks publishing on clinical review until someone with the capacity clears it', async () => {
		await actions.raiseReview(lifecycle(), {
			documentId: STATES_ID,
			sectionId: Q_OWNED,
			blockId: 'blk_n',
			need: 'clinical',
			note: 'Check the dose.',
			userId: MEMBER,
		})
		expect((await gate('clinical'))?.level).toBe('block')
		const review = (await items()).blocks[0]?.reviews[0]
		expect(review).toMatchObject({ need: 'clinical', note: 'Check the dose.' })
		const clear = (userId: string) =>
			actions.clearReview(lifecycle(), {
				documentId: STATES_ID,
				reviewId: review?.id ?? '',
				userId,
			})
		// A reviewer without the clinical capacity may not; the lead gives it.
		await expect(clear(`admin@${ORG}`)).rejects.toThrow(/clinical reviewer/)
		await expect(
			actions.setCapacity(lifecycle(), {
				documentId: STATES_ID,
				userId: `admin@${ORG}`,
				capacity: 'clinical',
				on: true,
				actorId: MEMBER,
			}),
		).rejects.toThrow(/lead or the central team/)
		await actions.setCapacity(lifecycle(), {
			documentId: STATES_ID,
			userId: `admin@${ORG}`,
			capacity: 'clinical',
			on: true,
			actorId: `owner@${ORG}`,
		})
		await clear(`admin@${ORG}`)
		expect((await gate('clinical'))?.level).toBe('ok')
	})

	it('a slot deferred with its reason does not publish, and the gate lists it', async () => {
		const decide = (kind: 'nothing' | 'deferred' | null, reason: string | null) =>
			actions.decideSlot(lifecycle(), {
				documentId: STATES_ID,
				sectionId: Q_OWNED,
				blockId: 'blk_t',
				kind,
				reason,
				userId: MEMBER,
			})
		expect((await gate('placeholders'))?.level).toBe('block')
		await expect(decide('deferred', ' ')).rejects.toThrow(/needs its reason/)
		await decide('deferred', 'The scale is chosen at the next review.')
		expect((await items()).slots[0]?.decision).toMatchObject({
			kind: 'deferred',
			reason: 'The scale is chosen at the next review.',
		})
		const section = (await lc.resolveSections(lifecycle(), STATES_ID)).find(
			(s) => s.row.id === Q_OWNED,
		)
		expect(ids(section?.publishable)).toEqual(['blk_n'])
		expect((await gate('placeholders'))?.level).toBe('ok')
		expect(await gate('deferred')).toMatchObject({ level: 'ok', sections: ['2'] })
		// Undone, the slot is open again.
		await decide(null, null)
		expect((await items()).slots[0]?.decision).toBeNull()
		expect((await gate('placeholders'))?.level).toBe('block')
	})

	it('lists a slot deferred inside a box, and its box is no longer an open slot', async () => {
		const Q_BOX = `q-u-box-${run}`
		await db(env.DB)
			.insert(schema.sections)
			.values({
				id: Q_BOX,
				documentId: STATES_ID,
				address: '3',
				canonical: true,
				title: 'Staging',
				orderIndex: 3,
				ownership: 'owned',
				pathwayOwnership: 'owned',
				bodyJson: doc({
					type: 'box',
					attrs: { blockId: 'blk_box', kind: 'info', icon: '', family: '', variant: 'soft' },
					content: [slot('blk_nested')],
				}),
			})
		const open = (await items()).slots.filter((s) => s.sectionId === Q_BOX)
		expect(open.map((s) => [s.blockId, s.decision])).toEqual([['blk_box', null]])
		await actions.decideSlot(lifecycle(), {
			documentId: STATES_ID,
			sectionId: Q_BOX,
			blockId: 'blk_nested',
			kind: 'deferred',
			reason: 'The staging system is chosen at the next review.',
			userId: MEMBER,
		})
		const decided = (await items()).slots.filter((s) => s.sectionId === Q_BOX)
		expect(decided.map((s) => [s.blockId, s.decision?.kind])).toEqual([['blk_nested', 'deferred']])
	})

	it('lists and counts a review of a block that is not one of the section’s own (core’s)', async () => {
		// A comment asked for clinical review of core's words in a shared section.
		await actions.raiseReview(lifecycle(), {
			documentId: STATES_ID,
			sectionId: Q_SHARED,
			blockId: 'blk_c1',
			need: 'clinical',
			note: 'Is two weeks right here?',
			userId: MEMBER,
		})
		const block = (await items()).blocks.find((b) => b.blockId === 'blk_c1')
		expect(block).toMatchObject({
			sectionId: Q_SHARED,
			words: 'Refer within two weeks.',
			provenance: null,
			reviews: [{ need: 'clinical', note: 'Is two weeks right here?' }],
		})
		expect(await gate('clinical')).toMatchObject({ level: 'block', sections: ['1'] })
	})
})

describe('what changed since the migration, beside what the printed edition said (U-6)', () => {
	const BASE_ID = `pathway-ub-${run}`
	const B1 = `b-u-owned-${run}`
	const BASELINE = `version-ub-${run}`
	const bpid = (n: number) => `passage-ub-${run}-${n}`

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.documents).values({
			id: BASE_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: ORG,
			slug: `pub-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		})
		await d.insert(schema.sections).values({
			id: B1,
			documentId: BASE_ID,
			address: '2',
			canonical: true,
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'owned',
			bodyJson: doc(
				p('blk_ba', text('Kept as migrated.')),
				p('blk_bb', text('Changed since the opening.')),
				p('blk_bc', text('Moved in since.')),
			),
		})
		// The opening, frozen: the update's version 1.
		await d.insert(schema.versions).values({
			id: BASELINE,
			documentId: BASE_ID,
			status: 'baseline',
			versionNo: 1,
			label: 'The update’s baseline: the printed edition migrated into the template',
			createdBy: 'test',
		})
		await d.insert(schema.versionSections).values({
			versionId: BASELINE,
			sectionId: B1,
			address: '2',
			title: 'Performance status',
			orderIndex: 2,
			ownership: 'owned',
			hidden: false,
			pointOfCare: false,
			bodyJson: doc(
				p('blk_ba', text('Kept as migrated.')),
				p('blk_bb', text('As the edition printed it.')),
				p('blk_bd', text('Gone since.')),
			),
			lastChangedVersionNo: 1,
		})
		const passage = (n: number, blockId: string, state: 'placed' | 'moved', t: string) => ({
			id: bpid(n),
			documentId: BASE_ID,
			legacySectionId: `legacy-ub-${run}-${n}`,
			orderIndex: n,
			page: 20 + n,
			heading: 'Performance status',
			text: t,
			state,
			sectionId: B1,
			blockId,
		})
		await d
			.insert(schema.migrationPassages)
			.values([
				passage(0, 'blk_ba', 'placed', 'Kept as migrated.'),
				passage(1, 'blk_bb', 'placed', 'As the edition printed it.'),
				passage(2, 'blk_bc', 'moved', 'Moved in since.'),
				passage(3, 'blk_bd', 'placed', 'Gone since.'),
			])
	})

	it('compares the draft with the opening, each passage with what became of its block', async () => {
		const { compareEditions, editionsOf } = await import('#/server/editions.ts')
		// The opening is listed for the comparison, by its own status: it is no edition.
		const editions = await editionsOf(lifecycle(), BASE_ID, MEMBER)
		expect(editions.find((e) => e.versionNo === 1)?.status).toBe('baseline')
		const c = await compareEditions(lifecycle(), {
			documentId: BASE_ID,
			from: 1,
			to: 'draft',
			userId: MEMBER,
		})
		expect(c.from.status).toBe('baseline')
		const entry = c.groups.flatMap((g) => g.entries).find((e) => e.sectionId === B1)
		expect(entry?.kind).toBe('changed')
		expect(entry?.printed?.map((x) => [x.page, x.since])).toEqual([
			[20, 'as-migrated'],
			[21, 'changed'],
			[22, 'moved-here'],
			[23, 'gone'],
		])
		// This test pathway has no printed edition in the catalogue: no PDF to open a page of.
		expect(c.printedPdfUrl).toBeNull()
	})
})

describe('a population pathway’s words to readers on core blocks (P-3)', () => {
	it('keeps a note on a block the section leaves out, never on any other', async () => {
		// The shared section leaves core's block out.
		await db(env.DB)
			.update(schema.sections)
			.set({ layersJson: { omitted: ['blk_c1'], copies: [], inserts: [] } })
			.where(eq(schema.sections.id, Q_SHARED))
		const notes = await import('./reader-notes.ts')
		await notes.setReaderNote(lifecycle(), {
			sectionId: Q_SHARED,
			blockId: 'blk_c1',
			text: '  Referral runs through the geriatric service.  ',
			userId: MEMBER,
		})
		expect(parseLayers((await rowOf(Q_SHARED))?.layersJson).forReaders).toEqual({
			blk_c1: 'Referral runs through the geriatric service.',
		})
		expect(await notes.readerNotes(lifecycle(), { sectionId: Q_SHARED, userId: MEMBER })).toEqual([
			{
				blockId: 'blk_c1',
				kind: 'left out',
				words: 'Refer within two weeks.',
				note: 'Referral runs through the geriatric service.',
			},
		])
		await expect(
			notes.setReaderNote(lifecycle(), {
				sectionId: Q_SHARED,
				blockId: 'blk_other',
				text: 'No.',
				userId: MEMBER,
			}),
		).rejects.toThrow(/not one this section leaves out/)
		// Cleared, it is gone.
		await notes.setReaderNote(lifecycle(), {
			sectionId: Q_SHARED,
			blockId: 'blk_c1',
			text: '',
			userId: MEMBER,
		})
		expect(parseLayers((await rowOf(Q_SHARED))?.layersJson).forReaders).toBeUndefined()
	})
})

describe('the central migration rules (U-4)', () => {
	const CENTRAL_MEMBER = `member@${CENTRAL}`
	it('is the central team’s: others may not read or record rules', async () => {
		const rules = await import('./rules-admin.ts')
		await expect(rules.centralRules(lifecycle(), MEMBER)).rejects.toThrow(/central team/)
		await expect(
			rules.addRule(lifecycle(), {
				heading: 'Initial referral',
				opens: 'Every patient',
				sentences: null,
				why: 'Because.',
				decidedBy: 'Cancer Australia',
				decidedOn: null,
				recordedIn: null,
				userId: `viewer@${CENTRAL}`,
			}),
		).rejects.toThrow(/drafter or above/)
	})

	it('records a rule by heading and opening words or sentences, never both, never numbered', async () => {
		const rules = await import('./rules-admin.ts')
		const add = (more: Partial<Parameters<typeof rules.addRule>[1]>) =>
			rules.addRule(lifecycle(), {
				heading: 'Prehabilitation',
				opens: null,
				sentences: null,
				why: 'Covered by the population pathway.',
				decidedBy: 'Cancer Australia',
				decidedOn: '2026-11',
				recordedIn: null,
				userId: CENTRAL_MEMBER,
				...more,
			})
		await expect(add({ heading: '3.6.1 Prehabilitation', opens: 'Every' })).rejects.toThrow(
			/without its number/,
		)
		await expect(add({})).rejects.toThrow(/Say what it leaves out/)
		await expect(add({ opens: 'Every', sentences: ['A sentence.'] })).rejects.toThrow(
			/Say what it leaves out/,
		)
		const { id } = await add({ sentences: ['  Prehabilitation   is offered.  ', ''] })
		const listed = (await rules.centralRules(lifecycle(), CENTRAL_MEMBER)).rules.find(
			(r) => r.id === id,
		)
		expect(listed).toMatchObject({
			heading: 'Prehabilitation',
			opens: null,
			sentences: ['Prehabilitation is offered.'],
			retiredAt: null,
			leftOut: [],
		})
		// Retired, no migration after applies it; restored, it applies again.
		await rules.retireRule(lifecycle(), { ruleId: id, retired: true, userId: CENTRAL_MEMBER })
		const retired = (await rules.centralRules(lifecycle(), CENTRAL_MEMBER)).rules.find(
			(r) => r.id === id,
		)
		expect(retired?.retiredAt).not.toBeNull()
		await rules.retireRule(lifecycle(), { ruleId: id, retired: false, userId: CENTRAL_MEMBER })
	})

	it('shows what a rule has left out of the updates started', async () => {
		const rules = await import('./rules-admin.ts')
		const listed = (await rules.centralRules(lifecycle(), CENTRAL_MEMBER)).rules.find(
			(r) => r.id === RULE_ID,
		)
		expect(listed?.leftOut).toEqual([{ name: 'Bowel cancer', passages: 1 }])
	})
})

describe('a block shown by reference in several of a pathway’s sections (L-8)', () => {
	const REF_ID = `pathway-ur-${run}`
	const R1 = `r-u-one-${run}`
	const R2 = `r-u-two-${run}`
	const words = 'Geriatric domains – in Supportive care (Principle)'

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.documents).values({
			id: REF_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: ORG,
			slug: `pur-${run}`,
			title: 'Older people',
			subject: 'older people',
			audience: 'population',
		})
		await d.insert(schema.sections).values([
			{
				id: R1,
				documentId: REF_ID,
				address: '1',
				canonical: true,
				title: 'Supportive care',
				orderIndex: 1,
				ownership: 'owned',
				bodyJson: doc(p('blk_geri', text(words))),
			},
			{
				id: R2,
				documentId: REF_ID,
				address: '2',
				canonical: true,
				title: 'Treatment',
				orderIndex: 2,
				ownership: 'owned',
				bodyJson: doc(p('blk_own', text('Words of its own.')), {
					type: 'blockRef',
					attrs: { blockId: 'blk_ref', ref: 'blk_geri' },
				}),
			},
		])
	})

	it('reads as its block wherever it is referenced, for every reader of the draft', async () => {
		const resolved = await lc.resolveSections(lifecycle(), REF_ID)
		const shown = resolved.find((s) => s.row.id === R2)?.body?.content?.[1]
		expect(shown).toMatchObject({ type: 'paragraph', attrs: { blockId: 'blk_ref' } })
		expect(plain(shown ?? null)).toBe(words)
		const gate = await lc.publishReadiness(lifecycle(), REF_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'blockRefs')).toBeUndefined()
	})

	it('finds a block to show by its words, and reads one by its id', async () => {
		const doors = await import('./block-ref-doors.ts')
		const found = await doors.blockChoices(lifecycle(), {
			documentId: REF_ID,
			query: 'geriatric domains',
			userId: MEMBER,
		})
		expect(found).toEqual([{ blockId: 'blk_geri', address: '1', title: 'Supportive care', words }])
		expect(
			await doors.shownBlock(lifecycle(), {
				documentId: REF_ID,
				blockId: 'blk_geri',
				userId: MEMBER,
			}),
		).toMatchObject({ address: '1', node: { attrs: { blockId: 'blk_geri' } } })
		await expect(
			doors.blockChoices(lifecycle(), { documentId: REF_ID, query: 'geriatric', userId: 'nobody' }),
		).rejects.toThrow(/not on this document/)
	})

	it('holds publishing back when the block it shows is gone', async () => {
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: doc(p('blk_other', text('Rewritten.'))) })
			.where(eq(schema.sections.id, R1))
		const gate = await lc.publishReadiness(lifecycle(), REF_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'blockRefs')).toMatchObject({
			level: 'block',
			sections: ['2'],
		})
		expect(gate.blocked).toBe(true)
	})
})

describe('a typed link to a section of the pathway, and a block in it (P-5)', () => {
	const DOC_ID = `pathway-tl-${run}`
	const T1 = `t-l-one-${run}`
	const T2 = `t-l-two-${run}`
	const EQUITY_KEY = `k-equity-${run}`
	const linked: JsonNode = {
		type: 'paragraph',
		attrs: { blockId: 'blk_see' },
		content: [
			{
				type: 'text',
				text: 'Elder abuse – in Equity (Principle)',
				marks: [
					{
						type: 'sectionLink',
						attrs: { address: '1', key: EQUITY_KEY, block: 'blk_elder' },
					},
				],
			},
		],
	}

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.documents).values({
			id: DOC_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: ORG,
			slug: `ptl-${run}`,
			title: 'Older people',
			subject: 'older people',
			audience: 'population',
		})
		await d.insert(schema.sections).values([
			{
				id: T1,
				documentId: DOC_ID,
				address: '1',
				key: EQUITY_KEY,
				// The pathway's own section: its own to number.
				canonical: false,
				title: 'Equity',
				orderIndex: 1,
				ownership: 'owned',
				bodyJson: doc(p('blk_elder', text('Elder abuse')), p('blk_who', text('The WHO defines …'))),
			},
			{
				id: T2,
				documentId: DOC_ID,
				address: '2',
				canonical: true,
				title: 'Supportive care',
				orderIndex: 2,
				ownership: 'owned',
				bodyJson: doc(linked),
			},
		])
	})

	it('publishes while the section and its block are there, wherever the section is numbered', async () => {
		// Renumbered: the link finds its section by its key.
		await db(env.DB)
			.update(schema.sections)
			.set({ address: '1.1' })
			.where(eq(schema.sections.id, T1))
		const gate = await lc.publishReadiness(lifecycle(), DOC_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'links')).toBeUndefined()
	})

	it('holds publishing back when the block it lands on is gone', async () => {
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: doc(p('blk_who', text('The WHO defines …'))) })
			.where(eq(schema.sections.id, T1))
		const gate = await lc.publishReadiness(lifecycle(), DOC_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'links')).toMatchObject({
			level: 'block',
			sections: ['2'],
		})
		expect(gate.blocked).toBe(true)
	})
})

describe('a pathway’s own copy of the snapshot (Q-5)', () => {
	const DOC_ID = `pathway-sn-${run}`
	const STEP = `s-n-step-${run}`
	const SNAP = `s-n-snap-${run}`
	const timeframe = (words: string): JsonNode => ({
		type: 'timeframe',
		attrs: { blockId: 'blk_tf' },
		content: [
			{
				type: 'carePoint',
				attrs: { blockId: 'blk_tfp' },
				content: [text('Timeframe for referral')],
			},
			p('blk_tfw', text(words)),
		],
	})
	const copyOf = (rows: TimeframeRow[]): JsonNode => ({
		...snapshotTable(rows),
		attrs: { blockId: 'blk_snap', snapshot: snapshotFingerprint(rows) },
	})
	const row = (words: string): TimeframeRow => ({
		stepNumber: 2,
		section: '2.3 Referral',
		address: '2.3',
		carePoint: 'Timeframe for referral',
		statements: [[words]],
	})

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.documents).values({
			id: DOC_ID,
			kind: 'pathway',
			templateId: 'cancer-test',
			orgId: ORG,
			slug: `psn-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		})
		await d.insert(schema.sections).values([
			{
				id: STEP,
				documentId: DOC_ID,
				address: '2.3',
				canonical: false,
				title: 'Referral',
				printedNumber: '2.3',
				stepNumber: 2,
				orderIndex: 1,
				ownership: 'owned',
				bodyJson: doc(timeframe('Within 2 weeks.')),
			},
			{
				id: SNAP,
				documentId: DOC_ID,
				address: 'snapshot-of-optimal-timeframes',
				canonical: false,
				title: 'Snapshot of optimal timeframes',
				orderIndex: 0,
				ownership: 'owned',
				bodyJson: doc(copyOf([row('Within 2 weeks.')])),
			},
		])
	})

	it('publishes without a word while it was taken from the timeframes as they stand', async () => {
		const gate = await lc.publishReadiness(lifecycle(), DOC_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'snapshot')).toBeUndefined()
	})

	it('warns when the step timeframes changed after it was taken', async () => {
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: doc(timeframe('Within 10 days.')) })
			.where(eq(schema.sections.id, STEP))
		const gate = await lc.publishReadiness(lifecycle(), DOC_ID, `owner@${ORG}`)
		expect(gate.items.find((i) => i.key === 'snapshot')).toMatchObject({
			level: 'warn',
			sections: ['snapshot-of-optimal-timeframes'],
		})
	})
})

describe('change requests to core, block by block (V-3)', () => {
	const CR_CORE = `core-cr-${run}`
	const CR_SECTION = `s-cr-${run}`
	const ONE = { id: `p-cr1-${run}`, org: `org-cr1-${run}`, section: `p-cr1-s-${run}` }
	const TWO = { id: `p-cr2-${run}`, org: `org-cr2-${run}`, section: `p-cr2-s-${run}` }
	const refer = p('blk_cra', text('Refer within two weeks.'))
	const discuss = p('blk_crb', text('Discuss fertility before treatment.'))

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.documents).values([
			{
				id: CR_CORE,
				kind: 'core',
				templateId: 'cancer-test',
				orgId: CENTRAL,
				slug: `core-cr-${run}`,
				title: 'Core content',
				subject: 'cancer',
				audience: 'cancer',
			},
			...[ONE, TWO].map((x, i) => ({
				id: x.id,
				kind: 'pathway' as const,
				templateId: 'cancer-test',
				orgId: x.org,
				slug: `pcr${i}-${run}`,
				title: i === 0 ? 'Bowel cancer' : 'Lung cancer',
				subject: i === 0 ? 'bowel cancer' : 'lung cancer',
				audience: 'cancer' as const,
			})),
		])
		await d.insert(schema.sections).values({
			id: CR_SECTION,
			documentId: CR_CORE,
			address: '2.3',
			canonical: true,
			printedNumber: '2.3',
			title: 'Initial referral',
			orderIndex: 1,
			ownership: 'owned',
			pathwayOwnership: 'shared',
			bodyJson: doc(refer, discuss),
		})
		// Bowel takes its own copy of the referral block; lung leaves it out.
		await d.insert(schema.sections).values([
			{
				id: ONE.section,
				documentId: ONE.id,
				address: '2.3',
				canonical: true,
				title: 'Initial referral',
				orderIndex: 1,
				ownership: 'shared',
				coreSectionId: CR_SECTION,
				layersJson: {
					omitted: [],
					copies: [
						{
							of: 'blk_cra',
							kind: 'copy',
							node: p('blk_cra', text('Refer within ten days.')),
							base: refer,
							parent: null,
							after: null,
						},
					],
					inserts: [],
				},
			},
			{
				id: TWO.section,
				documentId: TWO.id,
				address: '2.3',
				canonical: true,
				title: 'Initial referral',
				orderIndex: 1,
				ownership: 'shared',
				coreSectionId: CR_SECTION,
				layersJson: { omitted: ['blk_cra'], copies: [], inserts: [] },
			},
		])
		// Bowel suggests a change to the fertility block.
		await d.insert(schema.comments).values({
			id: `c-cr-${run}`,
			documentId: ONE.id,
			sectionId: ONE.section,
			kind: 'suggestion',
			body: 'Say "before any treatment".',
			authorId: `member@${ONE.org}`,
			authorName: 'A drafter',
			anchor: 'blk_crb',
		})
	})

	it('gathers every pathway’s requests per core block for the central team, most asked first', async () => {
		const { requestsOf } = await import('./change-requests.ts').then((m) => ({
			requestsOf: m.coreChangeRequests,
		}))
		const { blocks } = await requestsOf(lifecycle(), {
			documentId: CR_CORE,
			userId: `member@${CENTRAL}`,
		})
		expect(
			blocks.map((b) => [
				b.blockId,
				b.pathways,
				b.requests.map((r) => [r.pathway.name, r.kind, r.words]),
			]),
		).toEqual([
			[
				'blk_cra',
				2,
				[
					['Bowel cancer', 'copy', 'Refer within ten days.'],
					['Lung cancer', 'omitted', null],
				],
			],
			['blk_crb', 1, [['Bowel cancer', 'suggestion', 'Say "before any treatment".']]],
		])
		await expect(
			requestsOf(lifecycle(), { documentId: CR_CORE, userId: `member@${ONE.org}` }),
		).rejects.toThrow(/central organisation/)
	})

	it('lists one pathway’s own requests for its team, and writes the list as a spreadsheet', async () => {
		const m = await import('./change-requests.ts')
		const { blocks } = await m.coreChangeRequests(lifecycle(), {
			documentId: ONE.id,
			userId: `member@${ONE.org}`,
		})
		expect(blocks.map((b) => [b.blockId, b.requests.map((r) => r.kind)])).toEqual([
			['blk_cra', ['copy']],
			['blk_crb', ['suggestion']],
		])
		const csv = m.changeRequestsCsv(blocks)
		expect(csv.split('\r\n')[0]).toBe(
			'Section,Core words,Pathways asking,Pathway,Request,Their words,Status',
		)
		expect(csv).toContain(
			'2.3 Initial referral,Discuss fertility before treatment.,1,Bowel cancer,Suggested change,"Say ""before any treatment"".",Open',
		)
	})

	it('counts the open suggestions on each core section, for the core’s map', async () => {
		const m = await import('./change-requests.ts')
		const d = db(env.DB)
		// The central team's answer is a reply, not a new suggestion; a resolved one waits on no one.
		await d.insert(schema.comments).values([
			{
				id: `c-cr-reply-${run}`,
				documentId: ONE.id,
				sectionId: ONE.section,
				kind: 'suggestion',
				replyTo: `c-cr-${run}`,
				body: 'We will take it to the next review.',
				authorId: `member@${CENTRAL}`,
				authorName: 'The central team',
			},
			{
				id: `c-cr-done-${run}`,
				documentId: TWO.id,
				sectionId: TWO.section,
				kind: 'suggestion',
				body: 'Name the referral pathway.',
				authorId: `member@${TWO.org}`,
				authorName: 'A drafter',
				resolvedAt: new Date(),
			},
			// A comment is the pathway's own conversation, not a request to core.
			{
				id: `c-cr-comment-${run}`,
				documentId: TWO.id,
				sectionId: TWO.section,
				kind: 'comment',
				body: 'Check this with the surgeons.',
				authorId: `member@${TWO.org}`,
				authorName: 'A drafter',
			},
		])
		expect(await m.openSuggestionsOnCore(d, CR_CORE)).toEqual({ [CR_SECTION]: 1 })
		expect(await m.openSuggestionsOnCore(d, ONE.id)).toEqual({})
	})
})
