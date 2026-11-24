/**
 * The Principles' population panels (P-4): for each principle's note (template/
 * principle-panels.ts), every published population pathway's own section for that principle,
 * by the population template's stable key, as it published. A population pathway joins every
 * panel at its first publish, with no edit to the Principles; publishing it purges the tag
 * every published response carries, the Principles' pages with them (decision 126).
 */

import { and, eq, inArray } from 'drizzle-orm'
import type { PopulationConsideration } from '#/content/derived.ts'
import { type Db, schema } from '#/db/index.ts'
import { publishedSectionHref } from '#/lib/hrefs.ts'
import { PRINCIPLE_PANELS } from '#/template/principle-panels.ts'
import { listPublished } from './published.ts'

export async function populationPanels(d: Db): Promise<Record<string, PopulationConsideration[]>> {
	const populations = (await listPublished(d))
		// By the template's keys, which a printed edition has none of (decision 198).
		.filter((v) => v.kind === 'pathway' && v.audience === 'population' && !v.printed)
		.sort((a, b) => a.title.localeCompare(b.title))
	const out: Record<string, PopulationConsideration[]> = Object.fromEntries(
		PRINCIPLE_PANELS.map((p) => [p.note, []]),
	)
	if (populations.length === 0) return out
	const keys = PRINCIPLE_PANELS.map((p) => p.population)
	for (const v of populations) {
		const rows = await d
			.select({
				key: schema.versionSections.key,
				address: schema.versionSections.address,
				body: schema.versionSections.bodyJson,
			})
			.from(schema.versionSections)
			.where(
				and(
					eq(schema.versionSections.versionId, v.versionId),
					eq(schema.versionSections.hidden, false),
					inArray(schema.versionSections.key, keys),
				),
			)
		for (const panel of PRINCIPLE_PANELS) {
			const row = rows.find((r) => r.key === panel.population)
			if (!row) continue
			out[panel.note]?.push({
				slug: v.slug,
				title: v.title,
				address: row.address,
				href: publishedSectionHref(v.slug, row.address),
				body: row.body ?? null,
			})
		}
	}
	return out
}
