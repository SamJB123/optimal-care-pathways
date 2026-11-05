/**
 * T-6, the round trip of decision 159, for each October template: read its Word file,
 * seed it, export the core document onto the template, read the export, and require the
 * two models to match: words, formatting, styles, lists, tables, boxes, links, notes and
 * figures, block by block by Word's paragraph ids (export/fidelity.ts). Every difference
 * fails, listed by kind and paragraph id, unless an explicit exception names it and the
 * decision it rests on (export/round-trip-exceptions.ts). It replaces the page-by-page
 * visual ledgers.
 */

import { describe, expect, it } from 'vitest'
import { type Difference, listing } from './fidelity.ts'
import { roundTrip } from './round-trip.ts'
import { ROUND_TRIP_EXCEPTIONS } from './round-trip-exceptions.ts'

const OCTOBER = ['cancer-template', 'population-template', 'principles'] as const

const excepted = (key: string, d: Difference) =>
	ROUND_TRIP_EXCEPTIONS.some((e) => e.template === key && e.id === d.id && e.kind === d.kind)

describe('the round trip: read, seed, export, read', () => {
	for (const key of OCTOBER)
		it(`${key}: the export reads back as the template`, async () => {
			const { differences } = await roundTrip(key)
			// An exception that no longer names a difference is stale: it goes.
			const stale = ROUND_TRIP_EXCEPTIONS.filter(
				(e) => e.template === key && !differences.some((d) => d.id === e.id && d.kind === e.kind),
			)
			expect(stale).toEqual([])
			const left = differences.filter((d) => !excepted(key, d))
			expect(left.length, `${left.length} differences:\n\n${listing(left)}`).toBe(0)
		}, 120_000)
})
