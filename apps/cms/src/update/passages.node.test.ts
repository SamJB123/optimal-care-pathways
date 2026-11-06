/**
 * The printed edition's passages, by the sentence (decisions 188–190, U-3): the words as
 * compared, and where an update under way in Word carried each passage. Then the judgement
 * cases of the two hand migrations (colorectal, older people), as their marked-up editions
 * record them beside the passages: each one reads in the CMS as the hand migration decided.
 * Those run where the Word redrafts are (they are confidential and not in the repository).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { bodyHash } from '#/content/diff.ts'
import type { JsonNode } from '#/content/schema.ts'
import { draftFromRedraft, redraftPath, seededCores } from '#/ingest/redrafts.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { type LegacyImport, mapLegacy } from '#/legacy/map-legacy.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { openingOf } from './opening.ts'
import { passagesInDraft } from './passages.ts'
import { Corpus, normalWords, sentencesOf } from './sentences.ts'

describe('words as compared (decisions 189, 190)', () => {
	it('sets aside case, spacing and quotation marks, and nothing else', () => {
		expect(normalWords('Refer  within ‘two’ WEEKS.')).toBe(normalWords("refer within 'two' weeks."))
		// A changed figure is a changed sentence.
		expect(normalWords('within two weeks')).not.toBe(normalWords('within 2 weeks'))
	})

	it('sets aside the space and the empty brackets a citation left', () => {
		const printed = 'It will be the fourth most commonly diagnosed cancer in 2020 .'
		expect(
			new Corpus(['It will be the fourth most commonly diagnosed cancer in 2020.']).has(printed),
		).toBe(true)
		expect(
			new Corpus(['It will be the fourth most commonly diagnosed cancer in 2020 ().']).has(printed),
		).toBe(true)
		expect(normalWords('a dose ( 100 mg ) daily')).toBe(normalWords('a dose (100 mg) daily'))
	})

	it('breaks a text into sentences where the next begins with a capital, a digit or a mark', () => {
		expect(sentencesOf('Refer early. 2 weeks is the limit. “Quoted” too. not here.')).toEqual([
			'Refer early.',
			'2 weeks is the limit.',
			'“Quoted” too. not here.',
		])
	})
})

describe('where an update under way in Word carried each passage (I-2)', () => {
	const p = (id: string, text: string): JsonNode => ({
		type: 'paragraph',
		attrs: { blockId: id },
		content: [{ type: 'text', text }],
	})
	const section = (
		id: string,
		address: string,
		...content: JsonNode[]
	): LegacyImport['sections'][number] =>
		({
			id,
			address,
			ownership: 'owned',
			bodyJson: { type: 'doc', content },
		}) as LegacyImport['sections'][number]
	const passage = (
		n: number,
		text: string,
		more: Partial<LegacyImport['passages'][number]> = {},
	): LegacyImport['passages'][number] =>
		({
			id: `p${n}`,
			documentId: 'd',
			legacySectionId: `l${n}`,
			orderIndex: n,
			page: n,
			heading: null,
			text,
			state: 'to-place',
			sectionId: 'body',
			blockId: null,
			...more,
		}) as LegacyImport['passages'][number]
	const drafted = {
		sections: [
			section(
				'body',
				'2.1',
				p('b1', 'Refer early. Investigations should be completed within 2 weeks.'),
			),
			section('list', '2.2', p('b2', 'active physical symptoms (e.g. pain)'), p('b3', 'falls')),
			section('qrg', 'quick-reference-guide/steps/step-2', p('g1', 'functional decline.')),
		],
	}

	it('places a passage where one block holds every sentence of it, word for word', () => {
		const [out] = passagesInDraft([passage(0, 'Refer early.')], drafted)
		expect(out).toMatchObject({ state: 'placed', sectionId: 'body', blockId: 'b1' })
	})

	it('reads a list or table a line each: its items never run into one sentence', () => {
		const [out] = passagesInDraft(
			[passage(0, 'active physical symptoms (e.g. pain)\nfalls')],
			drafted,
		)
		expect(out).toMatchObject({
			state: 'placed',
			sectionId: 'list',
			reason: 'Its drafters split it across blocks.',
		})
	})

	it('says how much of a reworded passage is there as printed, and where', () => {
		const [out] = passagesInDraft(
			[passage(0, 'Refer early. Investigations should be completed within two weeks.')],
			drafted,
		)
		expect(out?.state).toBe('dropped')
		expect(out?.reason).toContain('1 of its 2 sentences are there word for word (in 2.1)')
	})

	it('never finds a passage of the pathway’s body in its quick reference guide', () => {
		const [body, guide] = passagesInDraft(
			[passage(0, 'functional decline.'), passage(1, 'functional decline.', { sectionId: 'qrg' })],
			drafted,
		)
		expect(body?.state).toBe('dropped')
		// One the migration put in the guide is found there.
		expect(guide).toMatchObject({ state: 'placed', sectionId: 'qrg', blockId: 'g1' })
	})

	it('keeps a passage covered by core or left out under a rule as the migration found it', () => {
		const out = passagesInDraft(
			[
				passage(0, 'falls', { state: 'covered', sectionId: null }),
				passage(1, 'Refer early.', { state: 'rule', sectionId: null, ruleId: 'r' }),
			],
			drafted,
		)
		expect(out.map((x) => x.state)).toEqual(['covered', 'rule'])
	})
})

// ---- the hand migrations' judgement cases (U-3) -----------------------------------------

const appDir = join(import.meta.dirname, '..', '..')
const updateOf = (pathwaySlug: string) => {
	const pathway = LEGACY_PATHWAYS.find((x) => x.pathwaySlug === pathwaySlug)
	const path = redraftPath(pathwaySlug)
	if (!pathway || !path) throw new Error(`no redraft for ${pathwaySlug}`)
	const { cores, hyperlinks } = seededCores(deterministicId)
	const core = cores.get(pathway.audience)
	if (!core) throw new Error('no core')
	const model = JSON.parse(
		readFileSync(join(appDir, 'legacy', 'extracted', `${pathway.slug}.model.json`), 'utf8'),
	)
	const migrated = mapLegacy({
		model,
		pathway,
		core,
		id: deterministicId,
		orgId: 'x',
		actorId: 'x',
	})
	const { drafted } = draftFromRedraft({
		pathway,
		path,
		core,
		migrated,
		id: deterministicId,
		hyperlinks,
	})
	const inDraft = passagesInDraft(migrated.passages, drafted)
	/** The passage the edition prints opening with these words, as the migration found it and
	 *  as the Word draft carried it (with its section's address). */
	return (opens: string) => {
		const i = migrated.passages.findIndex((x) =>
			normalWords(x.text.replaceAll('\n', ' ')).startsWith(normalWords(opens)),
		)
		const m = migrated.passages[i]
		const d = inDraft[i]
		if (!m || !d) throw new Error(`no passage opens “${opens}”`)
		return {
			migrated: m,
			drafted: d,
			address: drafted.sections.find((s) => s.id === d.sectionId)?.address ?? null,
		}
	}
}

describe.skipIf(!redraftPath('colorectal-cancer'))('colorectal’s hand migration (U-3)', () => {
	let find: ReturnType<typeof updateOf>
	beforeAll(() => {
		find = updateOf('colorectal-cancer')
	}, 120_000)

	it('leaves out what the central rules leave out (marked-up edition pp. 34, 38, 47)', () => {
		expect(
			find('Aboriginal and Torres Strait Islander patients will need a culturally appropriate'),
		).toMatchObject({ migrated: { state: 'rule', ruleId: 'rule-atsi-referral' } })
		const mdm = find('The multidisciplinary team should meet to discuss newly diagnosed patients')
		expect(mdm.migrated.ruleId).toBe('rule-non-complex-mdm')
		expect(mdm.migrated.text).not.toContain('named on the agenda for noting')
		expect(find('In a setting where no medical oncologist is locally available')).toMatchObject({
			migrated: { state: 'rule', ruleId: 'rule-rrr-systemic-therapy' },
		})
	})

	it('finds covered what core now says word for word (pp. 34, 47)', () => {
		for (const opens of [
			'family history, current symptoms, medications and allergies',
			'cytotoxic drugs prepared in a pharmacy with appropriate facilities',
		])
			expect(find(opens).migrated.state).toBe('covered')
	})

	it('places for the team what core now says in its own words; the drafters left it (pp. 35, 49)', () => {
		for (const opens of [
			'considering referral options for patients living rurally or remotely',
			'assistance with beginning or resuming regular exercise',
		]) {
			const x = find(opens)
			expect(['placed', 'to-place']).toContain(x.migrated.state)
			expect(x.drafted.state).toBe('dropped')
		}
	})

	it('reads as reworded what the drafters changed (pp. 36, 46)', () => {
		for (const opens of [
			'Between 1 and 5 per cent of colorectal cancers are specifically inherited',
			'Some patients may benefit from systemic therapy',
		])
			expect(find(opens).drafted).toMatchObject({ state: 'dropped', sectionId: null })
	})
})

describe.skipIf(!redraftPath('colorectal-cancer'))('the opening, frozen (U-6)', () => {
	it('freezes each section as the draft read it then: shared ones whole, deferred slots out', async () => {
		const pathway = LEGACY_PATHWAYS.find((x) => x.pathwaySlug === 'colorectal-cancer')
		const path = redraftPath('colorectal-cancer')
		if (!pathway || !path) throw new Error('no redraft')
		const { cores, hyperlinks } = seededCores(deterministicId)
		const core = cores.get(pathway.audience)
		if (!core) throw new Error('no core')
		const model = JSON.parse(
			readFileSync(join(appDir, 'legacy', 'extracted', `${pathway.slug}.model.json`), 'utf8'),
		)
		const migrated = mapLegacy({
			model,
			pathway,
			core,
			id: deterministicId,
			orgId: 'x',
			actorId: 'x',
		})
		const { drafted, imported } = draftFromRedraft({
			pathway,
			path,
			core,
			migrated,
			id: deterministicId,
			hyperlinks,
		})
		const decided = new Map<string, Set<string>>()
		for (const s of imported.deferred)
			decided.set(s.sectionId, new Set([...(decided.get(s.sectionId) ?? []), s.blockId]))
		const opening = await openingOf({
			result: { ...drafted, passages: passagesInDraft(migrated.passages, drafted) },
			coreBodies: new Map(core.sections.map((s) => [s.id, s.bodyJson])),
			decided,
			actorId: 'x',
			at: new Date(0),
			id: deterministicId,
		})
		const byId = new Map(opening.sections.map((s) => [s.id, s]))
		let shared = 0
		for (const row of opening.baseline) {
			const section = byId.get(row.sectionId)
			if (section?.ownership === 'shared' && section.coreSectionId) {
				shared++
				// A shared section is frozen whole, core's words with its layers over them.
				expect(row.bodyJson, row.address).not.toBeNull()
			}
			// What it froze is what the draft would publish then (its hash), but for the slots
			// the import already deferred, which do not publish.
			if (!decided.has(row.sectionId))
				expect(await bodyHash(row.bodyJson ?? null), row.address).toBe(row.bodyHash)
		}
		expect(shared).toBeGreaterThan(50)
		const frozen = JSON.stringify(opening.baseline.map((r) => r.bodyJson))
		expect(imported.deferred).toHaveLength(13)
		for (const s of imported.deferred) expect(frozen).not.toContain(s.blockId)
	}, 120_000)
})

describe.skipIf(!redraftPath('older-people-with-cancer'))(
	'older people’s hand migration (U-3)',
	() => {
		let find: ReturnType<typeof updateOf>
		beforeAll(() => {
			find = updateOf('older-people-with-cancer')
		}, 120_000)

		it('finds a passage where its drafters moved it (pp. 65, 101)', () => {
			// "moved to step 3": the points of diagnosis, now in step 3's supportive care.
			expect(find('active physical symptoms (e.g. pain)')).toMatchObject({
				drafted: { state: 'placed' },
				address: '3/supportive-care',
			})
			expect(
				find('Geriatric medicine and aged care services offer numerous benefits'),
			).toMatchObject({
				drafted: { state: 'placed' },
				address: '6.6',
			})
		})

		it('never places the pathway’s words in its quick reference guide (p. 60)', () => {
			const x = find('functional decline')
			expect(x.address?.startsWith('quick-reference-guide') ?? false).toBe(false)
		})
	},
)
