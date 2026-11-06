/**
 * Core change requests per block (V-3; decision 26). The templates tell drafters: "If you
 * believe changes should be made to core content, please list these separately when
 * submitting draft OCP content. Suggestions will be considered intermittently as part of a
 * centralised review process." This is that list, kept as the drafting happens: for each block
 * of a core document, what pathways asked of it — a suggestion made on it, the pathway's own
 * copy of it (its words), or leaving it out — with how many pathways asked. For the central
 * team, every pathway's, most asked first; for a pathway, its own, the list its drafters
 * submit with their draft. A suggestion about a whole section stands for the section.
 */

import { and, count, eq, inArray, isNull } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { walkNodes } from '#/content/derived.ts'
import { parseLayers } from '#/content/layers.ts'
import type { JsonNode } from '#/content/schema.ts'
import { inGroups, schema } from '#/db/index.ts'
import { documentName } from '#/lib/labels.ts'
import { outlineOrder } from '#/lib/outline.ts'
import { OCP_NAMESPACE } from '#/lib/roles.ts'
import { documentOf, type Lifecycle, refuse, roleOn } from '#/server/lifecycle.ts'

export interface ChangeRequest {
	kind: 'suggestion' | 'copy' | 'omitted'
	pathway: { documentId: string; name: string; sectionId: string }
	/** The suggestion's words, or the pathway's own copy's; none for a block left out. */
	words: string | null
	/** A suggestion's state; none for a copy or a block left out. */
	resolved: boolean | null
}

export interface BlockRequests {
	coreSectionId: string
	address: string
	printedNumber: string | null
	title: string | null
	/** The core block asked about; null for a request about the whole section. */
	blockId: string | null
	/** Core's words as they stand (the section's title for the whole section). */
	words: string
	/** How many pathways asked. */
	pathways: number
	requests: ChangeRequest[]
}

/** The suggestions pathways made on a core document's sections that no one has answered and
 *  resolved yet, by the core section each is on, counted by thread: what waits on the core's
 *  team (the overview's map counts them per step). */
export async function openSuggestionsOnCore(
	d: Lifecycle['d'],
	coreId: string,
): Promise<Record<string, number>> {
	const pathwaySection = alias(schema.sections, 'pathway_section')
	const rows = await d
		.select({ sectionId: schema.sections.id, n: count() })
		.from(schema.comments)
		.innerJoin(pathwaySection, eq(pathwaySection.id, schema.comments.sectionId))
		.innerJoin(schema.sections, eq(schema.sections.id, pathwaySection.coreSectionId))
		.where(
			and(
				eq(schema.sections.documentId, coreId),
				eq(schema.comments.kind, 'suggestion'),
				isNull(schema.comments.replyTo),
				isNull(schema.comments.resolvedAt),
			),
		)
		.groupBy(schema.sections.id)
	return Object.fromEntries(rows.map((r) => [r.sectionId, r.n]))
}

const wordsOf = (node: JsonNode): string =>
	node.type === 'text'
		? (node.text ?? '')
		: (node.content ?? [])
				.map(wordsOf)
				.join(node.type === 'doc' || node.type === 'list' || node.type === 'box' ? ' ' : '')

/**
 * The change requests on a core document's blocks: every pathway's, for the central team
 * (`documentId` the core document); or one pathway's (`documentId` the pathway), for its team.
 */
export async function coreChangeRequests(
	lc: Lifecycle,
	input: { documentId: string; userId: string },
): Promise<{ core: { documentId: string; name: string }; blocks: BlockRequests[] }> {
	const document = await documentOf(lc, input.documentId)
	let coreId = document.id
	let only: string | null = null
	if (document.kind === 'core') {
		const central = await lc.centralOrgId()
		const member = central
			? await lc.auth.getOrgMembershipById(input.userId, central, OCP_NAMESPACE)
			: null
		if (!member)
			refuse('Only members of the central organisation may read every pathway’s requests.')
	} else {
		if (!(await roleOn(lc, input.userId, document)))
			refuse('You are not a member of this document.')
		only = document.id
		const shared = (
			await lc.d
				.select({ coreSectionId: schema.sections.coreSectionId })
				.from(schema.sections)
				.where(
					and(eq(schema.sections.documentId, document.id), eq(schema.sections.ownership, 'shared')),
				)
				.limit(1)
		)[0]?.coreSectionId
		const core = shared
			? (
					await lc.d
						.select({ documentId: schema.sections.documentId })
						.from(schema.sections)
						.where(eq(schema.sections.id, shared))
						.limit(1)
				)[0]
			: undefined
		if (!core) return { core: { documentId: '', name: '' }, blocks: [] }
		coreId = core.documentId
	}
	const coreDoc = await documentOf(lc, coreId)
	const coreSections = outlineOrder(
		await lc.d
			.select({
				id: schema.sections.id,
				parentId: schema.sections.parentId,
				orderIndex: schema.sections.orderIndex,
				address: schema.sections.address,
				printedNumber: schema.sections.printedNumber,
				title: schema.sections.title,
				bodyJson: schema.sections.bodyJson,
			})
			.from(schema.sections)
			.where(eq(schema.sections.documentId, coreId)),
	)
	// Every core block's words and place, in reading order.
	const blocks = new Map<string, { sectionId: string; words: string; order: number }>()
	let order = 0
	for (const s of coreSections)
		if (s.bodyJson)
			walkNodes(s.bodyJson, (n) => {
				const id = n.attrs?.blockId
				if (typeof id === 'string' && !blocks.has(id))
					blocks.set(id, { sectionId: s.id, words: wordsOf(n).trim(), order: order++ })
			})
	const sectionIds = coreSections.map((s) => s.id)
	const pathwaySections = await inGroups(sectionIds, (group) =>
		lc.d
			.select({
				id: schema.sections.id,
				coreSectionId: schema.sections.coreSectionId,
				layersJson: schema.sections.layersJson,
				documentId: schema.documents.id,
				kind: schema.documents.kind,
				audience: schema.documents.audience,
				subject: schema.documents.subject,
			})
			.from(schema.sections)
			.innerJoin(schema.documents, eq(schema.documents.id, schema.sections.documentId))
			.where(inArray(schema.sections.coreSectionId, group)),
	)
	const mine = pathwaySections.filter((s) => only === null || s.documentId === only)
	const groups = new Map<
		string,
		{ coreSectionId: string; blockId: string | null; requests: ChangeRequest[] }
	>()
	const add = (coreSectionId: string, blockId: string | null, request: ChangeRequest) => {
		const key = `${coreSectionId} ${blockId ?? ''}`
		const group = groups.get(key) ?? { coreSectionId, blockId, requests: [] }
		group.requests.push(request)
		groups.set(key, group)
	}
	for (const s of mine) {
		if (!s.coreSectionId) continue
		const pathway = { documentId: s.documentId, name: documentName(s), sectionId: s.id }
		const layers = parseLayers(s.layersJson)
		for (const c of layers.copies)
			if (c.kind === 'copy' && blocks.has(c.of))
				add(s.coreSectionId, c.of, {
					kind: 'copy',
					pathway,
					words: wordsOf(c.node).trim(),
					resolved: null,
				})
		for (const id of layers.omitted)
			if (blocks.has(id))
				add(s.coreSectionId, id, { kind: 'omitted', pathway, words: null, resolved: null })
	}
	const bySection = new Map(mine.map((s) => [s.id, s]))
	const suggestions =
		mine.length > 0
			? await inGroups(
					mine.map((s) => s.id),
					(group) =>
						lc.d
							.select({
								sectionId: schema.comments.sectionId,
								body: schema.comments.body,
								anchor: schema.comments.anchor,
								resolvedAt: schema.comments.resolvedAt,
							})
							.from(schema.comments)
							.where(
								and(
									eq(schema.comments.kind, 'suggestion'),
									inArray(schema.comments.sectionId, group),
								),
							),
				)
			: []
	for (const c of suggestions) {
		const s = bySection.get(c.sectionId)
		if (!s?.coreSectionId) continue
		add(s.coreSectionId, c.anchor && blocks.has(c.anchor) ? c.anchor : null, {
			kind: 'suggestion',
			pathway: { documentId: s.documentId, name: documentName(s), sectionId: s.id },
			words: c.body,
			resolved: c.resolvedAt !== null,
		})
	}
	const sectionOf = new Map(coreSections.map((s, i) => [s.id, { ...s, index: i }]))
	const out: BlockRequests[] = [...groups.values()].flatMap((g) => {
		const section = sectionOf.get(g.coreSectionId)
		if (!section) return []
		return [
			{
				coreSectionId: g.coreSectionId,
				address: section.address,
				printedNumber: section.printedNumber,
				title: section.title,
				blockId: g.blockId,
				words: g.blockId
					? (blocks.get(g.blockId)?.words ?? '')
					: (section.title ?? section.address),
				pathways: new Set(g.requests.map((r) => r.pathway.documentId)).size,
				requests: g.requests.sort((a, b) => a.pathway.name.localeCompare(b.pathway.name)),
			},
		]
	})
	const place = (b: BlockRequests) =>
		b.blockId
			? (blocks.get(b.blockId)?.order ?? 0)
			: (sectionOf.get(b.coreSectionId)?.index ?? 0) - 0.5
	out.sort((a, b) => b.pathways - a.pathways || place(a) - place(b))
	return { core: { documentId: coreDoc.id, name: documentName(coreDoc) }, blocks: out }
}

const KIND_WORDS: Record<ChangeRequest['kind'], string> = {
	suggestion: 'Suggested change',
	copy: 'Own copy (its words)',
	omitted: 'Left out',
}

/** The list as a spreadsheet (CSV): one row per request, most asked first. */
export function changeRequestsCsv(blocks: readonly BlockRequests[]): string {
	const cell = (value: string | number | null) => {
		const text = value === null ? '' : String(value)
		return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
	}
	const rows = [
		['Section', 'Core words', 'Pathways asking', 'Pathway', 'Request', 'Their words', 'Status'],
		...blocks.flatMap((b) =>
			b.requests.map((r) => [
				[b.printedNumber, b.title ?? b.address].filter(Boolean).join(' '),
				b.words,
				b.pathways,
				r.pathway.name,
				KIND_WORDS[r.kind],
				r.words,
				r.resolved === null ? '' : r.resolved ? 'Resolved' : 'Open',
			]),
		),
	]
	return `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`
}
