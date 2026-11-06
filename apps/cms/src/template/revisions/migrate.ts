/**
 * Documents moving to a new template revision (T-4, T-5; decision 12), planned from the
 * reviewed section map (T-3). Pure: given the sections as they stand and the new revision as
 * the seed maps it with the map, the SQL that moves them — the gate past the fixed numbered
 * spine opened first and shut last, in the one batch — and a report per section.
 *
 * THE CORE DOCUMENT (T-4) takes the new revision as its draft: a section the map continues
 * keeps its row, id and key and takes its new place, heading and the new revision's words; a
 * new one is added; a removed one is hidden (never deleted: earlier editions read it). The
 * central team reviews each section's change against the published edition and publishes:
 * that diff is the change report. A PATHWAY WITH AN UPDATE UNDER WAY (T-5) follows: its shared
 * sections take core's new places, a new core section is added to it, a removed one hidden,
 * and its report names each of its fills, copies, insertions and omissions whose core block
 * the new revision no longer has. A pathway with no update under way has nothing to move:
 * its next update starts on the new revision.
 */

import type { JsonNode } from '#/content/schema.ts'
import type { SectionRow } from '../rows.ts'
import { type SectionMap, sectionMapProblems } from './section-map.ts'

/** A section row as it stands. */
export interface StandingSection {
	id: string
	key: string | null
	address: string
	title: string | null
	printedNumber: string | null
	parentId: string | null
	orderIndex: number
	canonical: boolean
	hidden: boolean
	bodyJson: JsonNode | null
	coreSectionId?: string | null
	layersJson?: {
		copies?: { of: string; kind: string }[]
		omitted?: string[]
		inserts?: { parent: string | null; after: string | null }[]
	} | null
}

export interface SectionChange {
	address: string
	/** Its address before, where it had one. */
	was: string | null
	title: string | null
	change: 'new' | 'removed' | 'renumbered' | 'retitled' | 'reworded' | 'unchanged'
}

const q = (value: string | number | boolean | null): string =>
	value === null
		? 'NULL'
		: typeof value === 'number'
			? String(value)
			: typeof value === 'boolean'
				? value
					? '1'
					: '0'
				: `'${value.replace(/'/g, "''")}'`

const json = (value: unknown): string | null => (value == null ? null : JSON.stringify(value))

const wordsOf = (node: JsonNode | null | undefined): string =>
	!node
		? ''
		: node.type === 'text'
			? (node.text ?? '')
			: (node.content ?? []).map(wordsOf).join(' ')

const blockIdsOf = (node: JsonNode | null | undefined, out = new Set<string>()): Set<string> => {
	if (!node) return out
	if (typeof node.attrs?.blockId === 'string') out.add(node.attrs.blockId)
	for (const c of node.content ?? []) blockIdsOf(c, out)
	return out
}

const gateOpen = (to: string, at: number) =>
	`INSERT INTO template_migration_gate (id, to_template_id, opened_at) VALUES ('open', ${q(to)}, ${at});`
const GATE_SHUT = 'DELETE FROM template_migration_gate;'

/** A removed section's address from here on: out of the new revision's way, and saying when
 *  it went. Earlier editions keep the address they printed it at. */
const retired = (revision: string, address: string) => `retired/${revision}/${address}`

/** The core section after the move, by key: what a pathway's shared sections follow. */
export interface MovedCore {
	id: string
	key: string
	address: string
	title: string | null
	printedNumber: string | null
	orderIndex: number
	parentId: string | null
	canonical: boolean
	blockIds: Set<string>
	removed: boolean
	added: boolean
}

/**
 * The core document's move (T-4). Refuses while the map has problems. `next`: the new
 * revision's rows as the seed maps them with the map; `newId`: a new section's row id.
 */
export function planCoreMigration(input: {
	map: SectionMap
	documentId: string
	now: readonly StandingSection[]
	next: readonly SectionRow[]
	newId: (address: string) => string
	at: number
}): { statements: string[]; changes: SectionChange[]; moved: MovedCore[] } {
	const problems = sectionMapProblems(input.map, {
		from: input.now.flatMap((s) => (s.key ? [{ key: s.key, address: s.address }] : [])),
		to: input.next,
	})
	if (problems.length > 0)
		throw new Error(`The section map is not whole; nothing moved:\n${problems.join('\n')}`)
	const byKey = new Map(input.now.flatMap((s) => (s.key ? [[s.key, s] as const] : [])))
	// Each new row's id in the database: the standing row it continues, else a new one.
	const idOf = new Map<string, string>()
	for (const r of input.next)
		idOf.set(r.id, (r.key ? byKey.get(r.key)?.id : undefined) ?? input.newId(r.address))
	const statements = [gateOpen(input.map.to, input.at)]
	// An address is one section's in its document: each section that moves or goes steps out
	// of the others' way first.
	const removedKeys = new Set(input.map.removed.map((r) => r.key))
	for (const s of input.now) {
		const row = s.key ? input.next.find((r) => r.key === s.key) : undefined
		if ((s.key && removedKeys.has(s.key)) || (row && row.address !== s.address))
			statements.push(
				`UPDATE sections SET address = ${q(`~moving/${s.id}`)} WHERE id = ${q(s.id)};`,
			)
	}
	const changes: SectionChange[] = []
	const moved: MovedCore[] = []
	for (const r of input.next) {
		const standing = r.key ? byKey.get(r.key) : undefined
		const id = idOf.get(r.id) ?? r.id
		const parentId = r.parentId ? (idOf.get(r.parentId) ?? null) : null
		const columns = {
			parent_id: parentId,
			address: r.address,
			key: r.key,
			source: r.source,
			canonical: r.canonical,
			printed_number: r.printedNumber,
			title: r.title,
			heading_level: r.headingLevel,
			order_index: r.orderIndex,
			step_number: r.stepNumber,
			pathway_ownership: r.pathwayOwnership,
			apparatus: r.apparatus,
			instructions: r.instructions,
			hidden: false,
			body_json: json(r.bodyJson),
			notes_json: json(r.notes),
			icon: r.icon,
			title_citations: json(r.titleCitations),
			updated_at: input.at,
		}
		if (standing)
			statements.push(
				`UPDATE sections SET ${Object.entries(columns)
					.map(([k, v]) => `${k} = ${q(v)}`)
					.join(', ')} WHERE id = ${q(standing.id)};`,
			)
		else
			statements.push(
				`INSERT INTO sections (id, document_id, ownership, ${Object.keys(columns).join(', ')}) VALUES (${q(id)}, ${q(input.documentId)}, 'owned', ${Object.values(columns).map(q).join(', ')});`,
			)
		changes.push({
			address: r.address,
			was: standing?.address ?? null,
			title: r.title,
			change: !standing
				? 'new'
				: standing.address !== r.address
					? 'renumbered'
					: (standing.title ?? '') !== (r.title ?? '')
						? 'retitled'
						: wordsOf(standing.bodyJson) !== wordsOf(r.bodyJson)
							? 'reworded'
							: 'unchanged',
		})
		moved.push({
			id,
			key: r.key ?? '',
			address: r.address,
			title: r.title,
			printedNumber: r.printedNumber,
			orderIndex: r.orderIndex,
			parentId,
			canonical: r.canonical,
			blockIds: blockIdsOf(r.bodyJson),
			removed: false,
			added: !standing,
		})
	}
	for (const r of input.map.removed) {
		const standing = byKey.get(r.key)
		if (!standing) continue
		// Hidden, at an address of its own revision's: earlier editions keep the one they had.
		statements.push(
			`UPDATE sections SET hidden = 1, address = ${q(retired(input.map.from, standing.address))}, updated_at = ${input.at} WHERE id = ${q(standing.id)};`,
		)
		changes.push({
			address: standing.address,
			was: standing.address,
			title: standing.title,
			change: 'removed',
		})
		moved.push({
			id: standing.id,
			key: r.key,
			address: standing.address,
			title: standing.title,
			printedNumber: standing.printedNumber,
			orderIndex: standing.orderIndex,
			parentId: standing.parentId,
			canonical: standing.canonical,
			blockIds: new Set(),
			removed: true,
			added: false,
		})
	}
	statements.push(
		`UPDATE documents SET template_id = ${q(input.map.to)} WHERE id = ${q(input.documentId)};`,
		// Its draft moves with it (F-3); a published edition keeps the revision it was published under.
		`UPDATE versions SET template_id = ${q(input.map.to)} WHERE document_id = ${q(input.documentId)} AND status = 'draft';`,
		GATE_SHUT,
	)
	return { statements, changes, moved }
}

export interface PathwayReport {
	changes: SectionChange[]
	/** Its own work whose core block the new revision no longer has, by section. */
	anchors: { address: string; what: 'fill' | 'copy' | 'omission' | 'insertion'; block: string }[]
}

/** A pathway's draft under way following its core's move (T-5). */
export function planPathwayMove(input: {
	documentId: string
	toTemplateId: string
	sections: readonly StandingSection[]
	core: readonly MovedCore[]
	newId: (address: string) => string
	at: number
}): { statements: string[]; report: PathwayReport } {
	const own = new Map(
		input.sections.flatMap((s) => (s.coreSectionId ? [[s.coreSectionId, s] as const] : [])),
	)
	// The pathway's section standing for each core section, existing or added here.
	const idFor = new Map<string, string>()
	for (const [coreId, s] of own) idFor.set(coreId, s.id)
	for (const c of input.core)
		if (!idFor.has(c.id) && !c.removed) idFor.set(c.id, input.newId(c.address))
	const statements = [gateOpen(input.toTemplateId, input.at)]
	// Each of its sections that moves or goes steps out of the others' way first.
	for (const c of input.core) {
		const s = own.get(c.id)
		if (s && (c.removed || s.address !== c.address))
			statements.push(
				`UPDATE sections SET address = ${q(`~moving/${s.id}`)} WHERE id = ${q(s.id)};`,
			)
	}
	const report: PathwayReport = { changes: [], anchors: [] }
	for (const c of input.core) {
		const s = own.get(c.id)
		const parentId = c.parentId ? (idFor.get(c.parentId) ?? null) : null
		if (c.removed) {
			if (s) {
				statements.push(
					`UPDATE sections SET hidden = 1, address = ${q(retired(input.toTemplateId, s.address))}, updated_at = ${input.at} WHERE id = ${q(s.id)};`,
				)
				report.changes.push({
					address: s.address,
					was: s.address,
					title: s.title,
					change: 'removed',
				})
			}
			continue
		}
		if (!s) {
			statements.push(
				`INSERT INTO sections (id, document_id, parent_id, address, key, canonical, printed_number, title, order_index, ownership, core_section_id, updated_at) VALUES (${q(idFor.get(c.id) ?? '')}, ${q(input.documentId)}, ${q(parentId)}, ${q(c.address)}, ${q(c.key)}, ${q(c.canonical)}, ${q(c.printedNumber)}, ${q(c.title)}, ${c.orderIndex}, 'shared', ${q(c.id)}, ${input.at});`,
			)
			report.changes.push({ address: c.address, was: null, title: c.title, change: 'new' })
			continue
		}
		const placed =
			s.address !== c.address ||
			(s.title ?? '') !== (c.title ?? '') ||
			s.printedNumber !== c.printedNumber ||
			s.orderIndex !== c.orderIndex ||
			s.parentId !== parentId
		if (placed)
			statements.push(
				`UPDATE sections SET address = ${q(c.address)}, title = ${q(c.title)}, printed_number = ${q(c.printedNumber)}, order_index = ${c.orderIndex}, parent_id = ${q(parentId)}, key = ${q(c.key)}, updated_at = ${input.at} WHERE id = ${q(s.id)};`,
			)
		report.changes.push({
			address: c.address,
			was: s.address,
			title: c.title,
			change:
				s.address !== c.address
					? 'renumbered'
					: (s.title ?? '') !== (c.title ?? '')
						? 'retitled'
						: 'unchanged',
		})
		// Its own work on core's blocks that the new revision no longer has.
		const layers = s.layersJson
		const gone = (block: string | null | undefined) => !!block && !c.blockIds.has(block)
		for (const copy of layers?.copies ?? [])
			if (gone(copy.of))
				report.anchors.push({
					address: c.address,
					what: copy.kind === 'fill' ? 'fill' : 'copy',
					block: copy.of,
				})
		for (const block of layers?.omitted ?? [])
			if (gone(block)) report.anchors.push({ address: c.address, what: 'omission', block })
		for (const insert of layers?.inserts ?? [])
			for (const block of [insert.after, insert.parent])
				if (gone(block))
					report.anchors.push({ address: c.address, what: 'insertion', block: block ?? '' })
	}
	statements.push(
		`UPDATE documents SET template_id = ${q(input.toTemplateId)} WHERE id = ${q(input.documentId)};`,
		`UPDATE versions SET template_id = ${q(input.toTemplateId)} WHERE document_id = ${q(input.documentId)} AND status = 'draft';`,
		GATE_SHUT,
	)
	return { statements, report }
}
