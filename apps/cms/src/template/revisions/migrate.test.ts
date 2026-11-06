/**
 * Moving to a new template revision (T-4, T-5) over the real database: the core's numbered
 * sections take their new places only through the gate, which the batch shuts; the fixed
 * spine holds again after; and a pathway's draft follows core, its report naming its own work
 * on a core block the new revision no longer has.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { callOperation } from '@aicolab/app-kit/api'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { getChangeLog } from '#/api/operations.ts'
import type { JsonNode } from '#/content/schema.ts'
import { db, schema } from '#/db/index.ts'
import type { SectionRow } from '../rows.ts'
import { planCoreMigration, planPathwayMove, type StandingSection } from './migrate.ts'
import type { SectionMap } from './section-map.ts'

const run = crypto.randomUUID().slice(0, 8)
const CORE = `m-core-${run}`
const PATHWAY = `m-path-${run}`
const doc = (...ids: [string, string][]): JsonNode => ({
	type: 'doc',
	content: ids.map(([id, words]) => ({
		type: 'paragraph',
		attrs: { blockId: id },
		content: [{ type: 'text', text: words }],
	})),
})

const standing = async (documentId: string): Promise<StandingSection[]> =>
	(
		await db(env.DB)
			.select()
			.from(schema.sections)
			.where(eq(schema.sections.documentId, documentId))
	).map((s) => ({ ...s, layersJson: s.layersJson ?? null }))

const apply = (statements: string[]) => env.DB.batch(statements.map((s) => env.DB.prepare(s)))

beforeAll(async () => {
	const d = db(env.DB)
	await d.insert(schema.templates).values([
		{ id: `m-old-${run}`, kind: 'cancer', label: 'old', sourceFile: 'old.docx' },
		{ id: `m-new-${run}`, kind: 'cancer', label: 'new', sourceFile: 'new.docx' },
	])
	await d.insert(schema.documents).values([
		{
			id: CORE,
			kind: 'core',
			templateId: `m-old-${run}`,
			orgId: 'central',
			slug: `m-core-${run}`,
			title: 'Core',
			subject: 'cancer',
			audience: 'cancer',
		},
		{
			id: PATHWAY,
			kind: 'pathway',
			templateId: `m-old-${run}`,
			orgId: 'org-m',
			slug: `m-path-${run}`,
			title: 'Bowel cancer',
			subject: 'bowel cancer',
			audience: 'cancer',
		},
	])
	const core = (
		id: string,
		key: string,
		address: string,
		title: string,
		order: number,
		body: JsonNode,
	) => ({
		id,
		documentId: CORE,
		key,
		address,
		printedNumber: address,
		title,
		canonical: true,
		orderIndex: order,
		ownership: 'owned' as const,
		bodyJson: body,
	})
	await d
		.insert(schema.sections)
		.values([
			core(`m-c1-${run}`, 'K1', '1', 'Prevention', 1, doc(['blk_p', 'Prevent.'])),
			core(`m-c2-${run}`, 'K2', '1.1', 'Risk factors', 2, doc(['blk_r', 'Risks.'])),
			core(
				`m-c3-${run}`,
				'K3',
				'1.2',
				'Screening',
				3,
				doc(['blk_s', 'Screen.'], ['blk_t', 'Test.']),
			),
		])
	const shared = (
		id: string,
		coreId: string,
		key: string,
		address: string,
		title: string,
		order: number,
		layers: object | null,
	) => ({
		id,
		documentId: PATHWAY,
		key,
		address,
		printedNumber: address,
		title,
		canonical: true,
		orderIndex: order,
		ownership: 'shared' as const,
		coreSectionId: coreId,
		layersJson: layers as never,
	})
	await d.insert(schema.sections).values([
		shared(`m-p1-${run}`, `m-c1-${run}`, 'K1', '1', 'Prevention', 1, null),
		shared(`m-p2-${run}`, `m-c2-${run}`, 'K2', '1.1', 'Risk factors', 2, null),
		// The pathway left screening's "Test." out.
		shared(`m-p3-${run}`, `m-c3-${run}`, 'K3', '1.2', 'Screening', 3, {
			omitted: ['blk_t'],
			copies: [],
			inserts: [],
		}),
	])
})

describe('moving to a new revision (T-4, T-5)', () => {
	// The new revision: screening moves up to 1.1 and loses "Test."; risk factors go; a new 1.2.
	const map: SectionMap = {
		kind: 'cancer',
		from: `m-old-${run}`,
		to: `m-new-${run}`,
		rows: [
			{ to: '1', key: 'K1', how: 'word-id', why: 'Same heading.' },
			{ to: '1.1', key: 'K3', how: 'word-id', why: 'Same heading, moved up.' },
			{ to: '1.2', key: null, how: 'new', why: 'New in this revision.' },
		],
		removed: [{ key: 'K2', address: '1.1', why: 'Withdrawn.' }],
	}
	const row = (
		id: string,
		key: string | null,
		address: string,
		title: string,
		order: number,
		body: JsonNode,
	): SectionRow => ({
		id,
		documentId: CORE,
		parentId: null,
		address,
		key,
		source: null,
		canonical: true,
		printedNumber: address,
		title,
		headingLevel: 2,
		orderIndex: order,
		stepNumber: 1,
		ownership: 'owned',
		pathwayOwnership: 'shared',
		apparatus: false,
		instructions: false,
		bodyJson: body,
		notes: [],
		icon: null,
		titleCitations: [],
	})
	const next = [
		row('n1', 'K1', '1', 'Prevention', 1, doc(['blk_p', 'Prevent.'])),
		row('n2', 'K3', '1.1', 'Screening and early detection', 2, doc(['blk_s', 'Screen early.'])),
		row('n3', 'K9', '1.2', 'Prehabilitation', 3, doc(['blk_h', 'Prepare.'])),
	]

	it('moves the core past the fixed spine through the gate alone, and reports each section', async () => {
		// Outside the gate, a numbered section never moves.
		await expect(
			db(env.DB)
				.update(schema.sections)
				.set({ address: '9' })
				.where(eq(schema.sections.id, `m-c1-${run}`)),
		).rejects.toThrow()
		const plan = planCoreMigration({
			map,
			documentId: CORE,
			now: await standing(CORE),
			next,
			newId: (a) => `m-cn-${a}-${run}`,
			at: 1,
		})
		expect(plan.changes.map((c) => [c.address, c.was, c.change])).toEqual([
			['1', '1', 'unchanged'],
			['1.1', '1.2', 'renumbered'],
			['1.2', null, 'new'],
			['1.1', '1.1', 'removed'],
		])
		await apply(plan.statements)
		const after = await standing(CORE)
		const byKey = new Map(after.map((s) => [s.key, s]))
		expect([byKey.get('K3')?.id, byKey.get('K3')?.address, byKey.get('K3')?.title]).toEqual([
			`m-c3-${run}`,
			'1.1',
			'Screening and early detection',
		])
		expect(byKey.get('K2')?.hidden).toBe(true)
		expect(byKey.get('K9')?.address).toBe('1.2')
		expect(await db(env.DB).select().from(schema.templateMigrationGate)).toEqual([])
		const coreDoc = (
			await db(env.DB).select().from(schema.documents).where(eq(schema.documents.id, CORE))
		)[0]
		expect(coreDoc?.templateId).toBe(`m-new-${run}`)
		// The spine is fixed again.
		await expect(
			db(env.DB)
				.update(schema.sections)
				.set({ address: '9' })
				.where(eq(schema.sections.id, `m-c3-${run}`)),
		).rejects.toThrow()

		// The pathway's draft follows core.
		const moved = planPathwayMove({
			documentId: PATHWAY,
			toTemplateId: `m-new-${run}`,
			sections: await standing(PATHWAY),
			core: plan.moved,
			newId: (a) => `m-pn-${a}-${run}`,
			at: 2,
		})
		expect(moved.report.changes.map((c) => [c.address, c.was, c.change])).toEqual([
			['1', '1', 'unchanged'],
			['1.1', '1.2', 'renumbered'],
			['1.2', null, 'new'],
			['1.1', '1.1', 'removed'],
		])
		expect(moved.report.anchors).toEqual([{ address: '1.1', what: 'omission', block: 'blk_t' }])
		await apply(moved.statements)
		const pathway = new Map((await standing(PATHWAY)).map((s) => [s.key, s]))
		expect(pathway.get('K3')?.address).toBe('1.1')
		expect(pathway.get('K2')?.hidden).toBe(true)
		expect(pathway.get('K9')?.coreSectionId).toBe(`m-cn-1.2-${run}`)
	})

	it('refuses a map that is not whole, moving nothing', async () => {
		expect(() =>
			planCoreMigration({
				map: { ...map, removed: [] },
				documentId: CORE,
				now: [
					{
						id: 'x',
						key: 'K2',
						address: '1.1',
						title: null,
						printedNumber: null,
						parentId: null,
						orderIndex: 1,
						canonical: true,
						hidden: false,
						bodyJson: null,
					},
				],
				next,
				newId: (a) => a,
				at: 3,
			}),
		).toThrow(/not whole/)
	})
})

describe('a change log per template revision (A-4)', () => {
	const POP = `m-pop-${run}`
	const OLD = `pop-old-${run}`
	const NEW = `pop-new-${run}`
	const edition = (
		id: string,
		no: number,
		templateId: string,
		status: 'published' | 'archived',
	) => ({
		id,
		documentId: POP,
		status,
		versionNo: no,
		templateId,
		createdBy: 'test',
	})
	const frozen = (
		versionId: string,
		sectionId: string,
		key: string,
		address: string,
		title: string,
		hash: string,
	) => ({
		versionId,
		sectionId,
		key,
		address,
		title,
		orderIndex: 1,
		ownership: 'owned' as const,
		hidden: false,
		pointOfCare: false,
		bodyHash: hash,
		lastChangedVersionNo: 1,
	})

	beforeAll(async () => {
		const d = db(env.DB)
		await d.insert(schema.templates).values([
			{ id: OLD, kind: 'population', label: 'old', sourceFile: 'old.docx' },
			{ id: NEW, kind: 'population', label: 'new', sourceFile: 'new.docx' },
		])
		await d.insert(schema.documents).values({
			id: POP,
			kind: 'core',
			templateId: NEW,
			orgId: 'central',
			slug: `m-pop-${run}`,
			title: 'Population core',
			subject: '[population group]',
			audience: 'population',
		})
		await d
			.insert(schema.versions)
			.values([
				edition(`m-pv1-${run}`, 1, OLD, 'archived'),
				edition(`m-pv2-${run}`, 2, NEW, 'published'),
			])
		await d
			.insert(schema.versionSections)
			.values([
				frozen(`m-pv1-${run}`, 's1', 'K1', '1', 'Prevention', 'h1'),
				frozen(`m-pv1-${run}`, 's2', 'K2', '1.1', 'Risk factors', 'h2'),
				frozen(`m-pv1-${run}`, 's3', 'K3', '1.2', 'Screening', 'h3'),
				frozen(`m-pv2-${run}`, 's1', 'K1', '1', 'Prevention', 'h1-new'),
				frozen(`m-pv2-${run}`, 's3', 'K3', '1.1', 'Screening', 'h3'),
				frozen(`m-pv2-${run}`, 's9', 'K9', '1.2', 'Prehabilitation', 'h9'),
			])
	})

	it('lists what the core changed, section by section, when it moved to the revision', async () => {
		const log = await callOperation(
			getChangeLog,
			{ kind: 'population' },
			{ d: db(env.DB), origin: 'https://pathways.test' },
		)
		expect([log.from, log.to]).toEqual([OLD, NEW])
		expect(log.changes.map((c) => [c.key, c.was, c.address, c.change])).toEqual([
			['K1', '1', '1', 'reworded'],
			['K3', '1.2', '1.1', 'renumbered'],
			['K9', null, '1.2', 'new'],
			['K2', '1.1', '1.1', 'removed'],
		])
	})
})
