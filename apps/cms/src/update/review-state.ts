/**
 * Review state per block (V-1, U-5, V-2; decisions 190, 191, 193): what a pathway's blocks
 * still need before the draft publishes, read by the publish gate, the open-items page and the
 * proof sheet.
 *
 *   - PROVENANCE, by the sentence (190): each block the pathway holds of its own (an owned
 *     section's blocks; a shared section's own copies and inserts) is from the printed edition,
 *     or from the template, where every sentence of it is found there word for word; any other
 *     is "unsourced, needs review" until a Reviewer clears it, for the words it had then.
 *   - REVIEW STATES (191): needs developer, clinical or data-team review, raised by the import
 *     from the comments that ask for it or by a person; cleared by someone with that capacity
 *     (any Reviewer for developer review).
 *   - SLOT DECISIONS (193): "Nothing to add" or deferred to the next review; the block does not
 *     publish.
 */

import { and, eq } from 'drizzle-orm'
import { walkNodes } from '#/content/derived.ts'
import { publishBody } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import type { BlockReviewNeed, Capacity } from '#/db/schema.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { blockSentences, Corpus, corpusEntries, normalWords, textsOf } from './sentences.ts'

type Db = import('#/db/index.ts').Db
type SectionRow = typeof schema.sections.$inferSelect

/** A body without the blocks named, and without a container they leave empty. */
export function withoutBlocks(body: JsonNode | null, ids: ReadonlySet<string>): JsonNode | null {
	if (!body || ids.size === 0) return body
	const prune = (n: JsonNode): JsonNode | null => {
		if (typeof n.attrs?.blockId === 'string' && ids.has(n.attrs.blockId)) return null
		if (!n.content) return n
		const content = n.content.map(prune).filter((c): c is JsonNode => c !== null)
		if (content.length === 0 && n.content.length > 0 && n.type !== 'doc') return null
		return { ...n, content }
	}
	return prune(body) ?? { type: 'doc', content: [] }
}

/** Section id → the blocks whose slot is decided (nothing to add, deferred): not published. */
export async function decidedSlots(d: Db, documentId: string): Promise<Map<string, Set<string>>> {
	const rows = await d
		.select({ sectionId: schema.slotDecisions.sectionId, blockId: schema.slotDecisions.blockId })
		.from(schema.slotDecisions)
		.where(eq(schema.slotDecisions.documentId, documentId))
	const out = new Map<string, Set<string>>()
	for (const r of rows) out.set(r.sectionId, new Set([...(out.get(r.sectionId) ?? []), r.blockId]))
	return out
}

/** The blocks a pathway's section holds of its own, as they read. */
export function ownBlocks(row: SectionRow, body: JsonNode | null): JsonNode[] {
	if (row.ownership !== 'shared' || !row.coreSectionId) return body?.content ?? []
	const layers = row.layersJson
	return [
		...(layers?.copies ?? []).map((c) => c.node),
		...(layers?.inserts ?? []).flatMap((i) => i.nodes),
	]
}

/** A block's words, for clearing it: cleared for these words, flagged again if they change. */
export async function wordsHash(node: JsonNode): Promise<string> {
	const bytes = new TextEncoder().encode(normalWords(textsOf(node).join('\n')))
	const digest = await crypto.subtle.digest('SHA-256', bytes)
	return [...new Uint8Array(digest)]
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('')
		.slice(0, 32)
}

export interface BlockState {
	sectionId: string
	address: string
	title: string | null
	blockId: string
	/** Its opening words, to find it by. */
	words: string
	/** Where its words are from: the printed edition, the template, or neither. Null for a
	 *  block listed for its review alone (within one of the section's own blocks, which is
	 *  judged whole, or core's). */
	provenance: 'edition' | 'template' | 'unsourced' | null
	/** Its sentences found in neither. */
	unsourced: string[]
	/** Whether a Reviewer cleared it as unsourced, for its words as they are. */
	unsourcedCleared: boolean
	reviews: {
		id: string
		need: Exclude<BlockReviewNeed, 'unsourced'>
		note: string | null
		raisedBy: string
		raisedAt: number
		clearedBy: string | null
		clearedAt: number | null
	}[]
}

/**
 * Every block of a pathway's draft that needs something: unsourced words not cleared, or an
 * open review state. `sections` as resolved (lifecycle's resolveSections): their rows and
 * bodies; `coreBodies` what the template's sections say (the subject filled by publishBody).
 */
export async function blockStates(input: {
	d: Db
	document: typeof schema.documents.$inferSelect
	sections: readonly { row: SectionRow; body: JsonNode | null; core: JsonNode | null }[]
	allReviews?: boolean
}): Promise<BlockState[]> {
	const { d, document } = input
	if (document.kind !== 'pathway') return []
	// The printed edition's words, and the template's (every core section's, subject filled).
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === document.slug)
	const legacy = pathway
		? (
				await d
					.select({ id: schema.legacyDocuments.id })
					.from(schema.legacyDocuments)
					.where(eq(schema.legacyDocuments.slug, pathway.slug))
					.limit(1)
			)[0]
		: undefined
	const edition = new Corpus(
		legacy
			? (
					await d
						.select({ body: schema.legacySections.bodyJson })
						.from(schema.legacySections)
						.where(eq(schema.legacySections.documentId, legacy.id))
				).flatMap((r) => corpusEntries(r.body ?? null))
			: [],
	)
	const coreDoc = document.templateId
		? (
				await d
					.select({ id: schema.documents.id })
					.from(schema.documents)
					.where(
						and(
							eq(schema.documents.kind, 'core'),
							eq(schema.documents.templateId, document.templateId),
						),
					)
					.limit(1)
			)[0]
		: undefined
	const template = new Corpus(
		coreDoc
			? (
					await d
						.select({ body: schema.sections.bodyJson })
						.from(schema.sections)
						.where(eq(schema.sections.documentId, coreDoc.id))
				).flatMap((r) => corpusEntries(publishBody(r.body ?? null, document.subject, 'pathway')))
			: [],
	)
	const reviews = await d
		.select()
		.from(schema.blockReviews)
		.where(eq(schema.blockReviews.documentId, document.id))
	const reviewsOf = new Map<string, (typeof reviews)[number][]>()
	for (const r of reviews) reviewsOf.set(r.blockId, [...(reviewsOf.get(r.blockId) ?? []), r])
	const out: BlockState[] = []
	const reviewOf = (r: (typeof reviews)[number]): BlockState['reviews'][number] => ({
		id: r.id,
		need: r.need as Exclude<BlockReviewNeed, 'unsourced'>,
		note: r.note,
		raisedBy: r.raisedBy,
		raisedAt: r.raisedAt?.getTime() ?? 0,
		clearedBy: r.clearedBy,
		clearedAt: r.clearedAt?.getTime() ?? null,
	})
	for (const s of input.sections) {
		if (s.row.hidden || s.row.apparatus) continue
		const listed = new Set<string>()
		// A block shown by reference (L-8) is judged where it stands, never again where it is shown.
		const references = new Set(
			ownBlocks(s.row, s.row.bodyJson ?? null)
				.filter((n) => n.type === 'blockRef')
				.flatMap((n) => (typeof n.attrs?.blockId === 'string' ? [n.attrs.blockId] : [])),
		)
		for (const node of ownBlocks(s.row, s.body)) {
			const blockId = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null
			if (!blockId || references.has(blockId)) continue
			const sentences = blockSentences(
				publishBody({ type: 'doc', content: [node] }, document.subject, 'pathway') ?? node,
			)
			const notFound = sentences.filter((x) => !edition.has(x) && !template.has(x))
			const provenance: BlockState['provenance'] =
				sentences.length === 0 || notFound.length > 0
					? sentences.length === 0
						? 'template'
						: 'unsourced'
					: sentences.every((x) => edition.has(x))
						? 'edition'
						: 'template'
			const mine = reviewsOf.get(blockId) ?? []
			const hash = provenance === 'unsourced' ? await wordsHash(node) : null
			const unsourcedCleared = mine.some(
				(r) => r.need === 'unsourced' && r.clearedAt !== null && r.contentHash === hash,
			)
			const open = mine.filter(
				(r) => r.need !== 'unsourced' && (input.allReviews || r.clearedAt === null),
			)
			if (!((provenance === 'unsourced' && !unsourcedCleared) || open.length > 0)) continue
			listed.add(blockId)
			out.push({
				sectionId: s.row.id,
				address: s.row.address,
				title: s.row.title,
				blockId,
				words: textsOf(node).join(' ').slice(0, 160),
				provenance,
				unsourced: notFound,
				unsourcedCleared,
				reviews: open.map(reviewOf),
			})
		}
		// A review is of the block its comment or its person named, wherever that block stands:
		// a list item or a table cell within one, or a block of core's. Each one open is listed
		// (and counted by the gate) though its block is not one of the section's own.
		const rest = reviews.filter(
			(r) =>
				r.sectionId === s.row.id &&
				r.need !== 'unsourced' &&
				(input.allReviews || r.clearedAt === null) &&
				!listed.has(r.blockId),
		)
		if (rest.length === 0) continue
		const nodes = new Map<string, JsonNode>()
		if (s.body)
			walkNodes(s.body, (n) => {
				if (typeof n.attrs?.blockId === 'string') nodes.set(n.attrs.blockId, n)
			})
		for (const blockId of new Set(rest.map((r) => r.blockId))) {
			const node = nodes.get(blockId)
			out.push({
				sectionId: s.row.id,
				address: s.row.address,
				title: s.row.title,
				blockId,
				words: node
					? textsOf(node).join(' ').slice(0, 160)
					: 'The block this review is of is no longer in the section.',
				provenance: null,
				unsourced: [],
				unsourcedCleared: false,
				reviews: rest.filter((r) => r.blockId === blockId).map(reviewOf),
			})
		}
	}
	return out
}

/** The capacities a person holds on the pathway's team (decision 191). */
export async function capacitiesOf(d: Db, orgId: string, userId: string): Promise<Set<Capacity>> {
	const rows = await d
		.select({ capacity: schema.teamCapacities.capacity })
		.from(schema.teamCapacities)
		.where(and(eq(schema.teamCapacities.orgId, orgId), eq(schema.teamCapacities.userId, userId)))
	return new Set(rows.map((r) => r.capacity))
}
