/**
 * Published inputs for the consolidated reading. The edition already holds each resolved
 * body and the layers that produced it. Match omissions against the exact core version
 * it published with. A later revision or an edit in progress must not change a note.
 */
import { eq } from 'drizzle-orm'
import { walkNodes } from '#/content/derived.ts'
import { parseLayers } from '#/content/layers.ts'
import { publishBody } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { type Db, schema } from '#/db/index.ts'
import type { ReadingInput, ReadingSection } from './compose.ts'
import type { FrozenSection, PublishedVersion } from './published.ts'

const idOf = (node: JsonNode): string | null =>
	typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null

async function coreBlocks(d: Db, version: string, wanted: Set<string>) {
	const out = new Map<string, JsonNode>()
	if (wanted.size === 0) return out
	const rows = await d
		.select({ body: schema.versionSections.bodyJson })
		.from(schema.versions)
		.innerJoin(
			schema.versionSections,
			eq(schema.versionSections.versionId, schema.versions.coreVersionId),
		)
		.where(eq(schema.versions.id, version))
	for (const { body } of rows) {
		if (!body) continue
		walkNodes(body, (node) => {
			const id = idOf(node)
			if (id && wanted.has(id)) out.set(id, node)
		})
	}
	return out
}

export async function readingOf(
	d: Db,
	v: PublishedVersion,
	sections: readonly FrozenSection[],
): Promise<ReadingInput> {
	const inputs = sections.map((s) => ({ s, layers: parseLayers(s.layersJson) }))
	const wanted = new Set(
		inputs.flatMap(({ layers }) => [
			...layers.omitted,
			...layers.copies.filter((c) => !c.base).map((c) => c.of),
		]),
	)
	const core = await coreBlocks(d, v.versionId, wanted)
	const filled = (node: JsonNode): JsonNode =>
		publishBody({ type: 'doc', content: [node] }, v.subject, 'pathway')?.content?.[0] ?? node
	return {
		slug: v.slug,
		subject: v.subject,
		sections: inputs.map(({ s, layers }): ReadingSection => {
			const own = new Set([
				...layers.copies.map((c) => c.of),
				...layers.inserts.flatMap((i) => i.nodes.flatMap((n) => idOf(n) ?? [])),
			])
			const copies = new Map<string, JsonNode>()
			for (const c of layers.copies) {
				const was = c.base ?? core.get(c.of)
				if (was) copies.set(c.of, filled(was))
			}
			const leftOut = layers.omitted.flatMap((id) => {
				const node = core.get(id)
				return node ? [{ node: filled(node), note: layers.forReaders?.[id] ?? null }] : []
			})
			return {
				address: s.address,
				key: s.key ?? null,
				title: s.title,
				titleCitations: s.titleCitations ?? [],
				printedNumber: s.printedNumber,
				parentAddress: s.parentAddress,
				body: s.bodyJson ?? null,
				owned: s.ownership !== 'shared',
				own,
				leftOut,
				copies,
				copyNotes: layers.forReaders ?? {},
			}
		}),
	}
}
