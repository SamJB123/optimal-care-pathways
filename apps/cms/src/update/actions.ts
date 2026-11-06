/**
 * The doors over a pathway's review states, slot decisions and review capacities (V-1, V-2,
 * U-5; decisions 190, 191, 193), as plain functions over the lifecycle's bindings.
 */

import { and, eq } from 'drizzle-orm'
import { blockingPlaceholders, publishBody } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import type { Capacity } from '#/db/schema.ts'
import { OCP_NAMESPACE, ROLE_LADDER, type Role } from '#/lib/roles.ts'
import {
	documentOf,
	type Lifecycle,
	type ResolvedSection,
	record,
	refuse,
	resolveSections,
	roleOn,
} from '#/server/lifecycle.ts'
import {
	type BlockState,
	blockStates,
	capacitiesOf,
	ownBlocks,
	withoutBlocks,
	wordsHash,
} from './review-state.ts'
import { textsOf } from './sentences.ts'

const atLeast = (role: Role | null, floor: Role) =>
	role !== null && ROLE_LADDER.indexOf(role) >= ROLE_LADDER.indexOf(floor)

async function isCentral(lc: Lifecycle, userId: string): Promise<boolean> {
	const central = await lc.centralOrgId()
	return (
		central !== null &&
		(await lc.auth.getOrgMembershipById(userId, central, OCP_NAMESPACE)) !== null
	)
}

export interface SlotItem {
	sectionId: string
	address: string
	title: string | null
	blockId: string
	words: string
	decision: {
		kind: 'nothing' | 'deferred'
		reason: string | null
		decidedBy: string
		decidedAt: number
	} | null
}

export interface OpenItems {
	blocks: BlockState[]
	slots: SlotItem[]
	/** What the reader may do here. */
	may: {
		raise: boolean
		clearDeveloper: boolean
		clearClinical: boolean
		clearData: boolean
		clearUnsourced: boolean
		decide: boolean
	}
	capacities: Capacity[]
}

/** A placeholder still standing in a block as it would publish: a slot not yet filled, counted
 *  as the publish gate counts it (the subject's fills itself). */
const hasSlot = (node: JsonNode, subject: string) =>
	blockingPlaceholders(publishBody({ type: 'doc', content: [node] }, subject, 'pathway')) > 0

/** Everything a pathway's blocks still need, and its slots, open and decided. */
export async function openItems(
	lc: Lifecycle,
	input: { documentId: string; userId: string },
): Promise<OpenItems> {
	const document = await documentOf(lc, input.documentId)
	const role = await roleOn(lc, input.userId, document)
	if (role === null) refuse('You are not on this pathway’s team.')
	const resolved = await resolveSections(lc, document.id)
	const blocks = await blockStates({ d: lc.d, document, sections: resolved })
	const slots = await slotItems(lc, document, resolved)
	const capacities = await capacitiesOf(lc.d, document.orgId, input.userId)
	return {
		blocks,
		slots,
		capacities: [...capacities],
		may: {
			raise: atLeast(role, 'member'),
			decide: atLeast(role, 'member'),
			clearDeveloper: atLeast(role, 'admin') || capacities.has('developer'),
			clearClinical: capacities.has('clinical'),
			clearData: capacities.has('data'),
			clearUnsourced: atLeast(role, 'admin'),
		},
	}
}

/** A pathway's slots, open and decided, in outline order (the reconciliation's gaps are the
 *  open ones: what the printed edition never filled). */
export async function slotItems(
	lc: Lifecycle,
	document: typeof schema.documents.$inferSelect,
	resolved: readonly ResolvedSection[],
): Promise<SlotItem[]> {
	const decisions = await lc.d
		.select()
		.from(schema.slotDecisions)
		.where(eq(schema.slotDecisions.documentId, document.id))
	const decidedBy = new Map(decisions.map((d) => [`${d.sectionId} ${d.blockId}`, d]))
	const slots: SlotItem[] = []
	for (const s of resolved) {
		if (s.row.hidden || s.row.apparatus || !s.body) continue
		const decidedHere = new Set(
			decisions.filter((d) => d.sectionId === s.row.id).map((d) => d.blockId),
		)
		const push = (
			node: JsonNode,
			blockId: string,
			decision: (typeof decisions)[number] | undefined,
		) =>
			slots.push({
				sectionId: s.row.id,
				address: s.row.address,
				title: s.row.title,
				blockId,
				words: textsOf(node).join(' ').slice(0, 160),
				decision: decision
					? {
							kind: decision.kind,
							reason: decision.reason,
							decidedBy: decision.decidedBy,
							decidedAt: decision.decidedAt?.getTime() ?? 0,
						}
					: null,
			})
		// In reading order. A slot decided is the block its decision names, wherever it stands
		// (a row of a box, a cell of a table); a slot open is a top-level block still holding a
		// placeholder, its decided blocks aside.
		const visit = (node: JsonNode, top: boolean) => {
			const blockId = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null
			const decision = blockId ? decidedBy.get(`${s.row.id} ${blockId}`) : undefined
			if (blockId && decision) {
				push(node, blockId, decision)
				return
			}
			// The block as it stands with its decided slots out.
			const rest = top
				? withoutBlocks({ type: 'doc', content: [node] }, decidedHere)?.content?.[0]
				: undefined
			if (blockId && rest && hasSlot(rest, document.subject)) push(node, blockId, undefined)
			if (decidedHere.size > 0) for (const child of node.content ?? []) visit(child, false)
		}
		for (const node of s.body.content ?? []) visit(node, true)
	}
	return slots
}

/** A person asks for a review of a block (decision 191). */
export async function raiseReview(
	lc: Lifecycle,
	input: {
		documentId: string
		sectionId: string
		blockId: string
		need: 'developer' | 'clinical' | 'data'
		note: string | null
		userId: string
	},
) {
	const document = await documentOf(lc, input.documentId)
	if (!atLeast(await roleOn(lc, input.userId, document), 'member'))
		refuse('Only a drafter or above may ask for a review.')
	await lc.d.insert(schema.blockReviews).values({
		id: crypto.randomUUID(),
		documentId: document.id,
		sectionId: input.sectionId,
		blockId: input.blockId,
		need: input.need,
		note: input.note,
		source: 'person',
		raisedBy: input.userId,
	})
	await record(lc, document.id, 'review.raised', input.userId, { need: input.need })
}

/** Clear a block's review state: clinical and data-team review only by someone with that
 *  capacity, developer review by any Reviewer or an OCP developer (decision 191). */
export async function clearReview(
	lc: Lifecycle,
	input: { documentId: string; reviewId: string; userId: string },
) {
	const document = await documentOf(lc, input.documentId)
	const review = (
		await lc.d
			.select()
			.from(schema.blockReviews)
			.where(
				and(
					eq(schema.blockReviews.id, input.reviewId),
					eq(schema.blockReviews.documentId, document.id),
				),
			)
			.limit(1)
	)[0]
	if (!review) refuse('That review state is not on this pathway.')
	const capacities = await capacitiesOf(lc.d, document.orgId, input.userId)
	const role = await roleOn(lc, input.userId, document)
	const allowed =
		review.need === 'developer'
			? atLeast(role, 'admin') || capacities.has('developer')
			: review.need === 'clinical' || review.need === 'data'
				? capacities.has(review.need)
				: atLeast(role, 'admin')
	if (!allowed)
		refuse(
			review.need === 'clinical'
				? 'Only a clinical reviewer on this pathway’s team may clear clinical review.'
				: review.need === 'data'
					? 'Only the data team may clear data-team review.'
					: 'Only a reviewer or an OCP developer may clear developer review.',
		)
	await lc.d
		.update(schema.blockReviews)
		.set({ clearedBy: input.userId, clearedAt: new Date() })
		.where(eq(schema.blockReviews.id, review.id))
	await record(lc, document.id, 'review.cleared', input.userId, { need: review.need })
}

/** A Reviewer clears a block's unsourced words (decision 190), for the words it has now. */
export async function clearUnsourced(
	lc: Lifecycle,
	input: { documentId: string; sectionId: string; blockId: string; userId: string },
) {
	const document = await documentOf(lc, input.documentId)
	if (!atLeast(await roleOn(lc, input.userId, document), 'admin'))
		refuse('Only a reviewer or above may clear unsourced words.')
	const section = (await resolveSections(lc, document.id)).find((s) => s.row.id === input.sectionId)
	const node = section
		? ownBlocks(section.row, section.body).find((n) => n.attrs?.blockId === input.blockId)
		: undefined
	if (!node) refuse('That block is not the pathway’s own.')
	await lc.d.insert(schema.blockReviews).values({
		id: crypto.randomUUID(),
		documentId: document.id,
		sectionId: input.sectionId,
		blockId: input.blockId,
		need: 'unsourced',
		source: 'person',
		contentHash: await wordsHash(node),
		raisedBy: input.userId,
		clearedBy: input.userId,
		clearedAt: new Date(),
	})
	await record(lc, document.id, 'unsourced.cleared', input.userId, {})
}

/** A slot's decision (decision 193): nothing to add, or deferred with a reason; or undone. */
export async function decideSlot(
	lc: Lifecycle,
	input: {
		documentId: string
		sectionId: string
		blockId: string
		kind: 'nothing' | 'deferred' | null
		reason: string | null
		userId: string
	},
) {
	const document = await documentOf(lc, input.documentId)
	if (!atLeast(await roleOn(lc, input.userId, document), 'member'))
		refuse('Only a drafter or above may decide a slot.')
	await lc.d
		.delete(schema.slotDecisions)
		.where(
			and(
				eq(schema.slotDecisions.sectionId, input.sectionId),
				eq(schema.slotDecisions.blockId, input.blockId),
			),
		)
	if (input.kind === null) return
	if (input.kind === 'deferred' && !input.reason?.trim())
		refuse('A slot deferred to the next review needs its reason.')
	await lc.d.insert(schema.slotDecisions).values({
		id: crypto.randomUUID(),
		documentId: document.id,
		sectionId: input.sectionId,
		blockId: input.blockId,
		kind: input.kind,
		reason: input.reason?.trim() || null,
		decidedBy: input.userId,
	})
	await record(lc, document.id, 'slot.decided', input.userId, { kind: input.kind })
}

/** A person's review capacity on the pathway's team, set by its lead or the central team. */
export async function setCapacity(
	lc: Lifecycle,
	input: { documentId: string; userId: string; capacity: Capacity; on: boolean; actorId: string },
) {
	const document = await documentOf(lc, input.documentId)
	const role = await roleOn(lc, input.actorId, document)
	if (role !== 'owner' && !(await isCentral(lc, input.actorId)))
		refuse('Only the pathway’s lead or the central team may give review capacities.')
	await lc.d
		.delete(schema.teamCapacities)
		.where(
			and(
				eq(schema.teamCapacities.orgId, document.orgId),
				eq(schema.teamCapacities.userId, input.userId),
				eq(schema.teamCapacities.capacity, input.capacity),
			),
		)
	if (input.on)
		await lc.d.insert(schema.teamCapacities).values({
			orgId: document.orgId,
			userId: input.userId,
			capacity: input.capacity,
			grantedBy: input.actorId,
		})
}

/** Everyone's capacities on the pathway's team, by user id, and whether the reader may give
 *  them (its lead or the central team). */
export async function teamCapacities(
	lc: Lifecycle,
	input: { documentId: string; userId: string },
): Promise<{ byUser: Record<string, Capacity[]>; may: boolean }> {
	const document = await documentOf(lc, input.documentId)
	const role = await roleOn(lc, input.userId, document)
	if (role === null) refuse('You are not on this pathway’s team.')
	const rows = await lc.d
		.select()
		.from(schema.teamCapacities)
		.where(eq(schema.teamCapacities.orgId, document.orgId))
	const byUser: Record<string, Capacity[]> = {}
	for (const r of rows) byUser[r.userId] = [...(byUser[r.userId] ?? []), r.capacity]
	return { byUser, may: role === 'owner' || (await isCentral(lc, input.userId)) }
}
