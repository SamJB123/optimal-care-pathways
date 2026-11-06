/**
 * A published version as the layered reading takes it (P-1, P-3): each section's body as
 * published, the blocks the pathway wrote (an owned section's every block; a shared section's
 * own copies and inserts, from the layers it published with), its own copies with core's block
 * each stands for, and the core blocks it left out with its words to readers (`forReaders`).
 * Core's blocks are read where its pathway reads them: the core section as published, else its
 * draft (decision 98); the pathway's subject filled, as the reading prints them.
 */

import { inArray } from 'drizzle-orm'
import { walkNodes } from '#/content/derived.ts'
import { parseLayers } from '#/content/layers.ts'
import { publishBody } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { type Db, inGroups, schema } from '#/db/index.ts'
import type { ReadingInput, ReadingSection } from './compose.ts'
import type { FrozenSection, PublishedVersion } from './published.ts'

const idOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

/** Core's sections by id: as published, else as drafted. */
async function coreBodies(d: Db, ids: readonly string[]): Promise<Map<string, JsonNode | null>> {
	const out = new Map<string, JsonNode | null>()
	if (ids.length === 0) return out
	for (const p of await inGroups([...ids], (group) =>
		d
			.select({ id: schema.publishedSections.sectionId, body: schema.publishedSections.bodyJson })
			.from(schema.publishedSections)
			.where(inArray(schema.publishedSections.sectionId, group)),
	))
		out.set(p.id, p.body ?? null)
	const missing = ids.filter((id) => !out.has(id))
	if (missing.length > 0)
		for (const s of await inGroups(missing, (group) =>
			d
				.select({ id: schema.sections.id, body: schema.sections.bodyJson })
				.from(schema.sections)
				.where(inArray(schema.sections.id, group)),
		))
			out.set(s.id, s.body ?? null)
	return out
}

export async function readingOf(
	d: Db,
	v: PublishedVersion,
	sections: readonly FrozenSection[],
): Promise<ReadingInput> {
	// Each section's core section, from its live row (a frozen section names none).
	const live = new Map(
		(
			await inGroups(
				sections.map((s) => s.sectionId),
				(group) =>
					d
						.select({ id: schema.sections.id, coreSectionId: schema.sections.coreSectionId })
						.from(schema.sections)
						.where(inArray(schema.sections.id, group)),
			)
		).map((r) => [r.id, r.coreSectionId]),
	)
	const cores = await coreBodies(d, [
		...new Set([...live.values()].filter((id): id is string => !!id)),
	])
	const filled = (node: JsonNode): JsonNode =>
		publishBody({ type: 'doc', content: [node] }, v.subject, 'pathway')?.content?.[0] ?? node
	const inCore = (body: JsonNode | null | undefined, id: string): JsonNode | null => {
		let found: JsonNode | null = null
		if (body)
			walkNodes(body, (n) => {
				if (!found && idOf(n) === id) found = n
			})
		return found
	}
	return {
		slug: v.slug,
		subject: v.subject,
		sections: sections.map((s): ReadingSection => {
			const layers = parseLayers(s.layersJson)
			const shared = s.ownership === 'shared'
			const core = cores.get(live.get(s.sectionId) ?? '') ?? null
			const own = new Set<string>(
				shared
					? [
							...layers.copies.map((c) => c.of),
							...layers.inserts.flatMap((i) => i.nodes.flatMap((n) => idOf(n) ?? [])),
						]
					: [],
			)
			const copies = new Map<string, JsonNode>()
			for (const c of layers.copies) {
				const was = c.base ?? inCore(core, c.of)
				if (was) copies.set(c.of, filled(was))
			}
			const leftOut = layers.omitted.flatMap((id) => {
				const node = inCore(core, id)
				return node ? [{ node: filled(node), note: layers.forReaders?.[id] ?? null }] : []
			})
			return {
				address: s.address,
				key: s.key ?? null,
				title: s.title,
				printedNumber: s.printedNumber,
				parentAddress: s.parentAddress,
				body: s.bodyJson ?? null,
				owned: !shared,
				own,
				leftOut,
				copies,
			}
		}),
	}
}
