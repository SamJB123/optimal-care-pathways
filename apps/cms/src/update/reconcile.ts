/**
 * The reconciliation view's doors (U-2, decision 188): every passage of a pathway's printed
 * edition in its state, beside its page — placed (where), moved, covered by core (with core's
 * words beside it), not migrated (which rule, and why), dropped (why), or still to place — and
 * the template's slots the edition never filled, as gaps. Replaces the marked-up PDF and its
 * sticky notes.
 *
 * What the team decides about a passage in the draft: keep it where the migration put it,
 * move it to another section, or drop it with a reason ("the template now says this" is a
 * reason: covered by core is the migration's finding, word for word, decision 189). Moving
 * and dropping change the draft: the passage's block leaves its section (a shared section's
 * layers, an owned section's body) and, moved, follows everything the other section holds.
 * The section room is folded first and the row written as Diverge writes it (hash and all),
 * so the editor yields to it.
 */

import { and, asc, eq } from 'drizzle-orm'
import { hasLayers, type Layers, layeredBody, parseLayers } from '#/content/layers.ts'
import { publishAsFor, publishableHash, publishBody } from '#/content/publish.ts'
import type { JsonNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import type { PassageState } from '#/db/schema.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { publishSectionRows } from '#/lib/live-publish.ts'
import { ROLE_LADDER, type Role } from '#/lib/roles.ts'
import { restingBodiesOf } from '#/server/bodies.ts'
import {
	documentOf,
	foldRoom,
	type Lifecycle,
	record,
	refuse,
	resolveSections,
	roleOn,
} from '#/server/lifecycle.ts'
import { type SlotItem, slotItems } from './actions.ts'
import { textsOf } from './sentences.ts'

const atLeast = (role: Role | null, floor: Role) =>
	role !== null && ROLE_LADDER.indexOf(role) >= ROLE_LADDER.indexOf(floor)

type SectionRow = typeof schema.sections.$inferSelect
type DocumentRow = typeof schema.documents.$inferSelect

export interface PassageRow {
	id: string
	orderIndex: number
	page: number | null
	heading: string | null
	text: string
	state: PassageState
	sectionId: string | null
	blockId: string | null
	reason: string | null
	/** The central rule that leaves it out: its reason, who decided, where it is recorded. */
	rule: { why: string; decidedBy: string; recordedIn: string | null } | null
	/** Core's words that cover it, and where core says them. */
	core: { text: string; address: string; title: string | null } | null
	decidedBy: string | null
	decidedAt: number | null
}

export interface Reconciliation {
	passages: PassageRow[]
	/** The printed edition's PDF, to read a passage beside its page. */
	pdfUrl: string | null
	/** The draft's sections, for "In the draft" and "Move to", in outline order. */
	sections: { id: string; address: string; title: string | null; printedNumber: string | null }[]
	/** The template's slots still open in the draft: what the edition never filled. */
	gaps: SlotItem[]
	may: boolean
}

export async function reconciliation(
	lc: Lifecycle,
	input: { documentId: string; userId: string },
): Promise<Reconciliation> {
	const document = await documentOf(lc, input.documentId)
	const role = await roleOn(lc, input.userId, document)
	if (role === null) refuse('You are not on this pathway’s team.')
	const rows = await lc.d
		.select()
		.from(schema.migrationPassages)
		.where(eq(schema.migrationPassages.documentId, document.id))
		.orderBy(asc(schema.migrationPassages.orderIndex))
	const rules = new Map((await lc.d.select().from(schema.migrationRules)).map((r) => [r.id, r]))
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === document.slug)
	const legacy = pathway
		? (
				await lc.d
					.select({ pdfKey: schema.legacyDocuments.pdfKey })
					.from(schema.legacyDocuments)
					.where(eq(schema.legacyDocuments.slug, pathway.slug))
					.limit(1)
			)[0]
		: undefined
	// Core's blocks by id, for the words that cover a passage.
	const coreBlocks = new Map<string, { text: string; address: string; title: string | null }>()
	if (rows.some((r) => r.coreBlockId) && document.templateId) {
		const coreDoc = (
			await lc.d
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
		if (coreDoc)
			for (const s of await lc.d
				.select({
					address: schema.sections.address,
					title: schema.sections.title,
					body: schema.sections.bodyJson,
				})
				.from(schema.sections)
				.where(eq(schema.sections.documentId, coreDoc.id)))
				for (const n of publishBody(s.body ?? null, document.subject, 'pathway')?.content ?? [])
					if (typeof n.attrs?.blockId === 'string')
						coreBlocks.set(n.attrs.blockId, {
							text: textsOf(n).join(' '),
							address: s.address,
							title: s.title,
						})
	}
	const resolved = await resolveSections(lc, document.id)
	const gaps = (await slotItems(lc, document, resolved)).filter((s) => !s.decision)
	return {
		passages: rows.map((r) => {
			const rule = r.ruleId ? rules.get(r.ruleId) : undefined
			return {
				id: r.id,
				orderIndex: r.orderIndex,
				page: r.page,
				heading: r.heading,
				text: r.text,
				state: r.state,
				sectionId: r.sectionId,
				blockId: r.blockId,
				reason: r.reason,
				rule: rule
					? { why: rule.why, decidedBy: rule.decidedBy, recordedIn: rule.recordedIn }
					: null,
				core: r.coreBlockId ? (coreBlocks.get(r.coreBlockId) ?? null) : null,
				decidedBy: r.decidedBy,
				decidedAt: r.decidedAt?.getTime() ?? null,
			}
		}),
		pdfUrl: legacy?.pdfKey ? `/files/${legacy.pdfKey}` : null,
		sections: resolved
			.filter((s) => !s.row.hidden && !s.row.apparatus && !s.row.instructions)
			.map(({ row }) => ({
				id: row.id,
				address: row.address,
				title: row.title,
				printedNumber: row.printedNumber,
			})),
		gaps,
		may: atLeast(role, 'member'),
	}
}

const owns = (row: SectionRow) => row.ownership === 'owned' || !row.coreSectionId
const idOf = (n: JsonNode | undefined) =>
	typeof n?.attrs?.blockId === 'string' ? n.attrs.blockId : null

/** A body without one block, wherever it stands in it, and the block. */
function takeFrom(
	body: JsonNode | null,
	blockId: string,
): { body: JsonNode | null; node: JsonNode | null } {
	if (!body?.content) return { body, node: null }
	let node: JsonNode | null = null
	const content: JsonNode[] = []
	for (const n of body.content) {
		if (node) content.push(n)
		else if (idOf(n) === blockId) node = n
		else {
			const inner = takeFrom(n, blockId)
			if (inner.node) node = inner.node
			content.push(inner.body ?? n)
		}
	}
	return node ? { body: { ...body, content }, node } : { body, node: null }
}

/** A shared section's layers without one of the pathway's own blocks (it is in an insert). */
function takeFromLayers(
	layers: Layers,
	blockId: string,
): { layers: Layers; node: JsonNode | null } {
	let node: JsonNode | null = null
	const inserts = layers.inserts
		.map((run) => {
			if (node) return run
			const nodes: JsonNode[] = []
			for (const n of run.nodes) {
				if (node) nodes.push(n)
				else if (idOf(n) === blockId) node = n
				else {
					const inner = takeFrom(n, blockId)
					if (inner.node) node = inner.node
					nodes.push(inner.body ?? n)
				}
			}
			return { ...run, nodes }
		})
		.filter((run) => run.nodes.length > 0)
	return { layers: { ...layers, inserts }, node }
}

/** A shared section's layers with a block of the pathway's after everything it reads. */
function appendToLayers(layers: Layers, core: JsonNode | null, node: JsonNode): Layers {
	const last = layeredBody(core, layers)?.content?.at(-1)
	const lastId = idOf(last)
	const run = layers.inserts.findIndex(
		(i) => i.parent === null && i.nodes.some((n) => idOf(n) === lastId),
	)
	if (lastId && run >= 0)
		return {
			...layers,
			inserts: layers.inserts.map((i, k) => (k === run ? { ...i, nodes: [...i.nodes, node] } : i)),
		}
	const base = (core?.content ?? []).find((n) => idOf(n) === lastId) ?? null
	return {
		...layers,
		inserts: [
			...layers.inserts,
			{ parent: null, after: lastId, nodes: [node], base: { after: lastId, node: base } },
		],
	}
}

/** A section's row and core's body under it (null for an owned section). */
async function sectionOf(lc: Lifecycle, documentId: string, sectionId: string) {
	const row = (
		await lc.d
			.select()
			.from(schema.sections)
			.where(and(eq(schema.sections.id, sectionId), eq(schema.sections.documentId, documentId)))
			.limit(1)
	)[0]
	if (!row) return null
	return { row, core: (await restingBodiesOf(lc.d, [row]))[row.id]?.core ?? null }
}

/** The section's new body or layers, written as Diverge writes them: hash, author, announcement. */
async function write(
	lc: Lifecycle,
	document: DocumentRow,
	at: { row: SectionRow; core: JsonNode | null },
	change: { bodyJson: JsonNode | null } | { layersJson: Layers },
	userId: string,
) {
	const reads = 'bodyJson' in change ? change.bodyJson : layeredBody(at.core, change.layersJson)
	const updated = await lc.d
		.update(schema.sections)
		.set({
			...('bodyJson' in change
				? { bodyJson: change.bodyJson }
				: { layersJson: hasLayers(change.layersJson) ? change.layersJson : null }),
			draftHash: await publishableHash(reads, document.subject, publishAsFor(document.kind)),
			updatedAt: new Date(),
			updatedBy: userId,
		})
		.where(eq(schema.sections.id, at.row.id))
		.returning()
	void publishSectionRows(document.id, updated)
}

export async function decidePassage(
	lc: Lifecycle,
	input: {
		documentId: string
		passageId: string
		action: 'keep' | 'drop' | 'move'
		toSectionId: string | null
		reason: string | null
		userId: string
	},
) {
	const document = await documentOf(lc, input.documentId)
	if (!atLeast(await roleOn(lc, input.userId, document), 'member'))
		refuse('Only a drafter or above may place the printed edition’s passages.')
	const passage = (
		await lc.d
			.select()
			.from(schema.migrationPassages)
			.where(
				and(
					eq(schema.migrationPassages.id, input.passageId),
					eq(schema.migrationPassages.documentId, document.id),
				),
			)
			.limit(1)
	)[0]
	if (!passage) refuse('That passage is not this pathway’s.')
	const reason = input.reason?.trim() || null
	if (input.action === 'drop' && !reason) refuse('A passage dropped needs its reason.')
	const decided = { decidedBy: input.userId, decidedAt: new Date() }
	if (input.action === 'keep') {
		if (!passage.blockId) refuse('That passage is not in the draft to keep.')
		await lc.d
			.update(schema.migrationPassages)
			.set({ state: 'placed', reason, ...decided })
			.where(eq(schema.migrationPassages.id, passage.id))
		await record(lc, document.id, 'passage.kept', input.userId, { passageId: passage.id })
		return
	}
	// Dropped or moved: the passage's block leaves its section. What the room holds
	// live is folded first, so the change is made to what the drafters see.
	if (!passage.sectionId || !passage.blockId) refuse('That passage is not in the draft.')
	await foldRoom(lc, document.id)
	const from = await sectionOf(lc, document.id, passage.sectionId)
	if (!from) refuse('The passage’s section is no longer in the draft.')
	const taken = owns(from.row)
		? (() => {
				const t = takeFrom(from.row.bodyJson ?? null, passage.blockId)
				return { node: t.node, change: { bodyJson: t.body } }
			})()
		: (() => {
				const t = takeFromLayers(parseLayers(from.row.layersJson), passage.blockId)
				return { node: t.node, change: { layersJson: t.layers } }
			})()
	if (!taken.node) refuse('That passage’s block is no longer in its section: it was edited away.')
	if (input.action === 'move') {
		if (!input.toSectionId) refuse('Say which section the passage moves to.')
		if (input.toSectionId === from.row.id) refuse('The passage is already in that section.')
		const to = await sectionOf(lc, document.id, input.toSectionId)
		if (!to) refuse('That section is not in this draft.')
		const node = taken.node
		const added = owns(to.row)
			? {
					bodyJson: {
						...(to.row.bodyJson ?? { type: 'doc' }),
						content: [...(to.row.bodyJson?.content ?? []), node],
					},
				}
			: {
					layersJson: appendToLayers(parseLayers(to.row.layersJson), to.core, node),
				}
		await write(lc, document, from, taken.change, input.userId)
		await write(lc, document, to, added, input.userId)
		await lc.d
			.update(schema.migrationPassages)
			.set({ state: 'moved', sectionId: to.row.id, reason, ...decided })
			.where(eq(schema.migrationPassages.id, passage.id))
		await record(lc, document.id, 'passage.moved', input.userId, {
			passageId: passage.id,
			from: from.row.address,
			to: to.row.address,
		})
		return
	}
	await write(lc, document, from, taken.change, input.userId)
	await lc.d
		.update(schema.migrationPassages)
		.set({ state: 'dropped', sectionId: null, blockId: null, reason, ...decided })
		.where(eq(schema.migrationPassages.id, passage.id))
	await record(lc, document.id, 'passage.dropped', input.userId, {
		passageId: passage.id,
		from: from.row.address,
	})
}
