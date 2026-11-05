/**
 * T-6, the round trip of decision 159: for each October template, its quick reference guide
 * (the core document's QRG part, exported as its own Word file) and each migrated pathway
 * with a Word redraft, read its Word file, seed it, export it as the draft routes export it,
 * read the export, and require the two models to match: words, formatting, styles, lists,
 * tables, boxes, links, notes and figures, block by block by Word's paragraph ids
 * (export/fidelity.ts). Every difference fails, listed by kind and paragraph id, unless an
 * explicit exception names it and the decision it rests on (export/round-trip-exceptions.ts).
 * It replaces the page-by-page visual ledgers.
 *
 * A pathway's redraft is its template with its drafters' work in it, keeping the template's
 * Word ids: a paragraph the redraft keeps as the template has it makes exactly the template's
 * difference there (the same paragraph, kind and detail), excused by the template's own
 * exception. The redrafts are confidential and never committed (background_material/), so
 * their round trips run where they are and are skipped elsewhere.
 */

import { describe, expect, it } from 'vitest'
import { redraftPath } from '#/ingest/redrafts.ts'
import { templateByKey } from '#/template/templates.ts'
import { type Difference, listing } from './fidelity.ts'
import { guideRoundTrip, pathwayRoundTrip, roundTrip } from './round-trip.ts'
import { ROUND_TRIP_EXCEPTIONS } from './round-trip-exceptions.ts'

const OCTOBER = ['cancer-template', 'population-template', 'principles'] as const

/** Each migrated pathway with a Word redraft, and the template it was drafted in. */
const REDRAFTED = [
	{ slug: 'colorectal-cancer', template: 'cancer-template' },
	{ slug: 'older-people-with-cancer', template: 'population-template' },
] as const

const excepted = (key: string, d: Difference) =>
	ROUND_TRIP_EXCEPTIONS.some((e) => e.document === key && e.id === d.id && e.kind === d.kind)

/** An exception of `key`'s that no longer names a difference is stale: it goes. */
const staleOf = (key: string, differences: readonly Difference[]) =>
	ROUND_TRIP_EXCEPTIONS.filter(
		(e) => e.document === key && !differences.some((d) => d.id === e.id && d.kind === e.kind),
	)

describe('the round trip: read, seed, export, read', () => {
	for (const key of OCTOBER)
		it(`${key}: the export reads back as the template`, async () => {
			const { differences } = await roundTrip(key)
			expect(staleOf(key, differences)).toEqual([])
			const left = differences.filter((d) => !excepted(key, d))
			expect(left.length, `${left.length} differences:\n\n${listing(left)}`).toBe(0)
		}, 120_000)

	for (const key of OCTOBER) {
		const guide = templateByKey(key).guide
		if (guide)
			it(`${guide.key}: its QRG part, exported as its own Word file, reads back as the guide`, async () => {
				const { differences } = await guideRoundTrip(key)
				expect(staleOf(guide.key, differences)).toEqual([])
				const left = differences.filter((d) => !excepted(guide.key, d))
				expect(left.length, `${left.length} differences:\n\n${listing(left)}`).toBe(0)
			}, 120_000)
	}

	for (const { slug, template } of REDRAFTED)
		it.skipIf(!redraftPath(slug))(
			`${slug}: the export reads back as its Word redraft`,
			async () => {
				const trip = await pathwayRoundTrip(slug)
				if (!trip) throw new Error(`${slug}'s redraft is not here`)
				// The template's own differences where the redraft keeps its paragraph as it is.
				const own = await roundTrip(template)
				const templates = new Set(
					own.differences
						.filter((d) => excepted(template, d))
						.map((d) => `${d.id}|${d.kind}|${d.detail}`),
				)
				const differences = trip.differences.filter(
					(d) => !templates.has(`${d.id}|${d.kind}|${d.detail}`),
				)
				expect(staleOf(slug, differences)).toEqual([])
				const left = differences.filter((d) => !excepted(slug, d))
				expect(left.length, `${left.length} differences:\n\n${listing(left)}`).toBe(0)
			},
			240_000,
		)
})
