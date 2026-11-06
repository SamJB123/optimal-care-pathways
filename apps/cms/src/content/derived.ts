/**
 * Views derived from a document's bodies at render time, never stored (decisions 15 and
 * 50): the citation numbers — first-cited order across the document, so a reference can
 * never carry a stale number — and the snapshot of optimal timeframes, read off the
 * `timeframe` boxes of the steps. Pure functions over the JSON bodies; the server
 * computes them for a page load and the client re-uses them when it renders a body.
 */

import { inQrgPart } from '#/template/templates.ts'
import type { BlockTarget } from './block-refs.ts'
import type { SectionNote } from './notes.ts'
import { citationAsSet, type JsonNode } from './schema.ts'
import type { PrincipleAddresses } from './typed-links.ts'

export interface TimeframeRow {
	stepNumber: number | null
	/** The section the box sits in, as printed ("2.3 Initial referral"). */
	section: string
	address: string
	carePoint: string
	/** One entry per statement, each the statement's alternatives: a paragraph is one
	 *  statement of one alternative, a `variants` block one statement of several. */
	statements: string[][]
}

/** One box of the pathway map (decisions 63, 72, 74): a step's section with what the
 *  map shows of it, or a note the template draws. */
export interface PathwayMapNodeView {
	id: string
	kind: 'step' | 'note'
	label: string
	/** The step number as printed; none for a note. */
	badge: string | null
	column: number
	row: number
	rowSpan: number
	/** The step's top-level section address (its part on the step page); none for a note. */
	address: string | null
	/** Open guidance boxes and placeholders left in the step's OWNED sections. */
	openItems: number
	/** The step's care points, from its timeframe boxes. */
	carePoints: string[]
	/** The latest `updated_at` across the step's sections. */
	updatedAt: number | null
}

export interface PathwayMapView {
	documentId: string
	nodes: PathwayMapNodeView[]
	edges: {
		from: string
		to: string
		route: 'down' | 'side' | 'elbow'
		kind?: 'arrow' | 'both' | 'line'
	}[]
	rail: { label: string; items: { label: string; address: string; partAddress: string }[] }
	footer: {
		label: string
		/** The Principles core document's principle sections, as cards. */
		documentId: string | null
		items: { label: string; address: string; icon: string | null }[]
	}
	caption: string
}

/** The document's sections as its cross-references (`sectionRef`) read them: a key finds
 *  its section's address, an address its number and title as they stand now. */
export interface SectionLabels {
	byKey: Record<string, string>
	byAddress: Record<string, { number: string | null; title: string | null }>
}

/** What a rendered body needs beyond its own JSON. */
export interface DerivedView {
	/** Reference id → number, in first-cited order. */
	referenceNumbers: Record<string, number>
	timeframes: TimeframeRow[]
	/** The steps map, when the document's template declares one (decision 72). */
	map: PathwayMapView | null
	sections: SectionLabels
	/** The pathway this reading belongs to, by slug: the page's own, or the pathway the
	 *  reader came from to a shared document such as the Principles (decision 178). */
	pathway?: string | null
	/** How the document prints its citations (V-8, decision 185): numbered endnotes unless
	 *  its template revision says author–date, when each citation prints its reference's
	 *  label ("Hayes et al. 2019a") from `referenceLabels`; one without a label keeps its
	 *  number. */
	citationStyle?: 'numbered' | 'author-date'
	referenceLabels?: Record<string, string>
	/** The blocks the document's references show (L-8), by id, where a body still holds its
	 *  references (the workspace); a resolved body (a reader's, the API's) shows the words. */
	blocks?: Record<string, BlockTarget>
	/** The document the view is of, where it is a draft's (the workspace): what a reference
	 *  the view lacks the block of reads it from. */
	documentId?: string
	/** The Principles' population panels (P-4), by the note each stands in place of: every
	 *  published population pathway's considerations for that principle. */
	panels?: Record<string, PopulationConsideration[]>
	/** The Principles' sections by key (P-5): where a link to a Principle goes as they stand
	 *  now; without it, a link goes where it was written to. */
	principles?: PrincipleAddresses | null
	/** The blocks a cross-reference lands on (P-5), by id: each draws an anchor. */
	anchors?: readonly string[]
	/** The document's glossary by term (V-5): where a term link goes, and what it says. */
	glossary?: Record<string, { blockId: string | null; definition: string }>
	/** In a pathway's workspace, where each guide timeframe box draws its words from (Q-2), by
	 *  the box's block id: the section of the pathway that holds its timeframe. */
	drawnFrom?: Record<string, { address: string; title: string | null }>
}

/** One population pathway's considerations for a principle, as its panel lists them (P-4). */
export interface PopulationConsideration {
	slug: string
	/** The pathway, as the library names it ("Older people with cancer"). */
	title: string
	/** Its section's address and its link on the pathway's published page. */
	address: string
	href: string
	body: JsonNode | null
}

/** The author–date label a citation prints, when the document prints author–date. */
export const authorDateOf = (derived: DerivedView, referenceId: string): string | null =>
	derived.citationStyle === 'author-date' ? (derived.referenceLabels?.[referenceId] ?? null) : null

export const emptyDerived = (): DerivedView => ({
	referenceNumbers: {},
	timeframes: [],
	map: null,
	sections: { byKey: {}, byAddress: {} },
})

/** The labels of a document's sections, from its rows (live or as published). */
export function sectionLabels(
	rows: readonly {
		key?: string | null
		address: string
		printedNumber: string | null
		title: string | null
	}[],
): SectionLabels {
	const labels: SectionLabels = { byKey: {}, byAddress: {} }
	for (const r of rows) {
		if (r.key) labels.byKey[r.key] = r.address
		labels.byAddress[r.address] = { number: r.printedNumber, title: r.title }
	}
	return labels
}

/** A `sectionRef` node's attributes, read off its JSON. */
export const sectionRefAttrs = (
	node: JsonNode,
): { key: string; address: string; form: 'number' | 'label' } => ({
	key: typeof node.attrs?.key === 'string' ? node.attrs.key : '',
	address: typeof node.attrs?.address === 'string' ? node.attrs.address : '',
	form: node.attrs?.form === 'number' ? 'number' : 'label',
})

/**
 * What a cross-reference prints and where it goes: its section found by key (else by the
 * address it was written with), its number and title as they stand. "Step 7: End-of-life
 * care" or "6.8 Advance care planning"; the number alone is "7" or "6.8". Unfound, it
 * prints the address it was written with, as a citation without its reference prints '?'.
 */
export function sectionRefText(
	labels: SectionLabels,
	ref: { key: string; address: string; form: 'number' | 'label' },
): { address: string; text: string; found: boolean } {
	const address = (ref.key && labels.byKey[ref.key]) || ref.address
	const section = labels.byAddress[address]
	if (!section) return { address, text: ref.address, found: false }
	const printed = section.number ?? ''
	const step = /^Step\s+(\d+)$/i.exec(printed)
	if (ref.form === 'number')
		return { address, text: step?.[1] ?? (printed || address), found: true }
	const title = section.title ?? ''
	const text = step ? `${printed}: ${title}` : [printed, title].filter(Boolean).join(' ')
	return { address, text: text || address, found: true }
}

/** Open items in a body (decision 24, 74): guidance not ticked done, placeholders left,
 *  and alternatives the template offered that no one has chosen between. */
export function openItemsIn(body: JsonNode | null, notes?: readonly SectionNote[] | null): number {
	// The template's notes not yet ticked (decision 177), then what the body itself holds
	// open.
	let count = (notes ?? []).filter((n) => !n.inline && !n.done).length
	if (!body) return count
	walkNodes(body, (n) => {
		if (n.type === 'guidance' && n.attrs?.done !== true) count++
		else if (n.type === 'text' && n.marks?.some((m) => m.type === 'placeholder')) count++
		else if (n.type === 'variants') count++
	})
	return count
}

/** Choices still to make: each `variants` group is a set of alternatives ("Or" rows) of
 *  which the author keeps one; while the group stands, the choice is open. */
export function openChoicesIn(body: JsonNode | null): number {
	if (!body) return 0
	let count = 0
	walkNodes(body, (n) => {
		if (n.type === 'variants') count++
	})
	return count
}

export interface MapSectionInput {
	id: string
	parentId: string | null
	address: string
	title: string | null
	printedNumber: string | null
	stepNumber: number | null
	ownership: 'shared' | 'owned'
	updatedAt: number | null
	/** The RESOLVED body (a shared section's core body). */
	body: JsonNode | null
	/** A section's own notes (decision 177): what it still has to work through. */
	notes?: readonly SectionNote[] | null
}

export interface MapTopologyInput {
	steps: readonly { step: number; column: number; row: number; rowSpan?: number }[]
	notes: readonly { id: string; label: string; column: number; row: number }[]
	edges: readonly PathwayMapView['edges'][number][]
	rail: { label: string; sectionSuffix: string }
	footer: { label: string }
	caption: string
}

/**
 * The pathway map read off a document's sections (decisions 72, 74): each step node
 * carries its section's title, its subtree's open items and care points and its latest
 * change; the rail lists each step's own section on the rail's subject; the footer's
 * cards are the Principles document's principle sections.
 */
export function pathwayMapView(input: {
	documentId: string
	topology: MapTopologyInput
	sections: MapSectionInput[]
	principles: {
		documentId: string
		sections: { address: string; title: string | null; icon: string | null }[]
	} | null
}): PathwayMapView {
	const { topology, sections } = input
	const byParent = new Map<string | null, MapSectionInput[]>()
	for (const s of sections) {
		const list = byParent.get(s.parentId) ?? []
		list.push(s)
		byParent.set(s.parentId, list)
	}
	const subtree = (root: MapSectionInput): MapSectionInput[] => {
		const out: MapSectionInput[] = []
		const walk = (node: MapSectionInput) => {
			out.push(node)
			for (const child of byParent.get(node.id) ?? []) walk(child)
		}
		walk(root)
		return out
	}
	const stepRoot = (step: number) =>
		sections.find((s) => s.parentId === null && s.stepNumber === step) ?? null
	const nodes: PathwayMapNodeView[] = topology.steps.map((placement) => {
		const root = stepRoot(placement.step)
		const tree = root ? subtree(root) : []
		const carePoints: string[] = []
		for (const s of tree) {
			if (!s.body) continue
			walkNodes(s.body, (n) => {
				if (n.type !== 'timeframe') return
				const [carePoint] = n.content ?? []
				if (carePoint?.type === 'carePoint') {
					const text = inlineText(carePoint)
					if (text) carePoints.push(text)
				}
			})
		}
		return {
			id: `step-${placement.step}`,
			kind: 'step',
			label: root?.title ?? `Step ${placement.step}`,
			badge: String(placement.step),
			column: placement.column,
			row: placement.row,
			rowSpan: placement.rowSpan ?? 1,
			address: root?.address ?? null,
			openItems: tree.reduce(
				(n, s) => n + (s.ownership === 'owned' ? openItemsIn(s.body, s.notes) : 0),
				0,
			),
			carePoints,
			updatedAt: tree.reduce<number | null>(
				(latest, s) =>
					s.updatedAt !== null && (latest === null || s.updatedAt > latest) ? s.updatedAt : latest,
				null,
			),
		}
	})
	for (const note of topology.notes) {
		nodes.push({
			id: note.id,
			kind: 'note',
			label: note.label,
			badge: null,
			column: note.column,
			row: note.row,
			rowSpan: 1,
			address: null,
			openItems: 0,
			carePoints: [],
			updatedAt: null,
		})
	}
	const railItems = topology.steps.flatMap((placement) => {
		const root = stepRoot(placement.step)
		const own = root
			? sections.find(
					(s) =>
						s.parentId === root.id &&
						s.address === `${root.address}/${topology.rail.sectionSuffix}`,
				)
			: null
		return root && own
			? [
					{
						label: `Step ${placement.step}: ${root.title ?? root.address}`,
						address: own.address,
						partAddress: root.address,
					},
				]
			: []
	})
	return {
		documentId: input.documentId,
		nodes,
		edges: [...topology.edges],
		rail: { label: topology.rail.label, items: railItems },
		footer: {
			label: topology.footer.label,
			documentId: input.principles?.documentId ?? null,
			items: (input.principles?.sections ?? []).map((s) => ({
				label: s.title ?? s.address,
				address: s.address,
				icon: s.icon,
			})),
		},
		caption: topology.caption,
	}
}

export function walkNodes(node: JsonNode, visit: (n: JsonNode) => void): void {
	visit(node)
	for (const child of node.content ?? []) walkNodes(child, visit)
}

/** The plain text of a node's inline content: marks dropped, atoms skipped, and with
 *  them the superscript separators between citations ("^,^"). */
export function inlineText(node: JsonNode): string {
	let out = ''
	walkNodes(node, (n) => {
		if (n.type === 'text' && !n.marks?.some((m) => m.type === 'superscript')) out += n.text ?? ''
		else if (n.type === 'hardBreak') out += ' '
	})
	return out.replace(/\s+/g, ' ').trim()
}

/** Reference ids numbered by first citation across bodies given in reading order. */
/** A section as its citations count: the heading's own markers first, then the body —
 *  the order the page numbers them in, and so the order every numbering reads them in
 *  (the workspace, the reference list, publish, the published page, the exports). */
export function citedBody(
	titleCitations: readonly string[] | null,
	body: JsonNode | null,
): JsonNode | null {
	if (!titleCitations || titleCitations.length === 0) return body
	return {
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: titleCitations.map((id) => ({ type: 'citation', attrs: { referenceId: id } })),
			},
			...(body?.content ?? []),
		],
	}
}

export function citationNumbers(bodies: (JsonNode | null)[]): Record<string, number> {
	const numbers: Record<string, number> = {}
	let next = 1
	for (const body of bodies) {
		if (!body) continue
		walkNodes(body, (n) => {
			// A citation its drafters typed or lettered prints as they set it, numbered by no one
			// (decision 187).
			const id = n.type === 'citation' && !citationAsSet(n.attrs) ? n.attrs?.referenceId : undefined
			if (typeof id === 'string' && !(id in numbers)) numbers[id] = next++
		})
	}
	return numbers
}

/** The step a published section belongs to, read off its address: a step's address is
 *  its number ("2"), its parts' open with it ("2.3.1", "2/quick-reference-guide"). A
 *  frozen section keeps no step number of its own. */
export const stepNumberOfAddress = (address: string): number | null => {
	const head = /^(\d+)(?:[./]|$)/.exec(address)?.[1]
	return head ? Number(head) : null
}

/** The snapshot's rows as one short fingerprint (FNV-1a over their words): what a pathway's
 *  own copy of the snapshot remembers, to tell when the step timeframes changed (Q-5). */
export function snapshotFingerprint(rows: readonly TimeframeRow[]): string {
	const text = JSON.stringify(rows.map((r) => [r.stepNumber, r.carePoint, r.statements]))
	let hash = 0x811c9dc5
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i)
		hash = Math.imul(hash, 0x01000193) >>> 0
	}
	return hash.toString(16).padStart(8, '0')
}

/** The derived snapshot as a table of its rows as they stand (Q-5; decision 169): a
 *  pathway's own copy, to reword and add rows to, as colorectal did. The columns are the
 *  snapshot's; each statement a paragraph, its alternatives joined by "or". */
export function snapshotTable(rows: readonly TimeframeRow[]): JsonNode {
	const cell = (type: 'tableCell' | 'tableHeaderCell', words: string[]): JsonNode => ({
		type,
		content: (words.length > 0 ? words : ['']).map((w) => ({
			type: 'paragraph',
			...(w ? { content: [{ type: 'text', text: w }] } : {}),
		})),
	})
	const stepOf = (r: TimeframeRow) => (r.stepNumber !== null ? `Step ${r.stepNumber}` : r.section)
	return {
		type: 'table',
		attrs: { snapshot: snapshotFingerprint(rows) },
		content: [
			{
				type: 'tableRow',
				content: [
					cell('tableHeaderCell', ['Pathway step']),
					cell('tableHeaderCell', ['Care point']),
					cell('tableHeaderCell', ['Timeframe']),
				],
			},
			...rows.map(
				(r, i): JsonNode => ({
					type: 'tableRow',
					content: [
						cell('tableCell', [i > 0 && stepOf(rows[i - 1] ?? r) === stepOf(r) ? '' : stepOf(r)]),
						cell('tableCell', [r.carePoint]),
						cell(
							'tableCell',
							r.statements.map((alternatives) => alternatives.join(' or ')),
						),
					],
				}),
			),
		],
	}
}

/** The fingerprint a body's own copy of the snapshot was taken at, if it holds one. */
export function snapshotCopyIn(body: JsonNode | null | undefined): string | null {
	let found: string | null = null
	if (body)
		walkNodes(body, (n) => {
			if (n.type === 'table' && typeof n.attrs?.snapshot === 'string') found = n.attrs.snapshot
		})
	return found
}

/** The timeframe boxes of a document's sections, in reading order. */
export function timeframeRows(
	sections: {
		stepNumber: number | null
		address: string
		printedNumber: string | null
		title: string | null
		body: JsonNode | null
	}[],
): TimeframeRow[] {
	const rows: TimeframeRow[] = []
	for (const s of sections) {
		// The guide's boxes repeat, or are drawn from, the steps' (Q-2): the snapshot is the
		// steps' alone.
		if (!s.body || inQrgPart(s.address)) continue
		walkNodes(s.body, (n) => {
			if (n.type !== 'timeframe') return
			const [carePoint, ...rest] = n.content ?? []
			const statements: string[][] = []
			for (const block of rest) {
				const alternatives = (block.type === 'variants' ? (block.content ?? []) : [block])
					.map(inlineText)
					.filter((t) => t !== '')
				if (alternatives.length > 0) statements.push(alternatives)
			}
			rows.push({
				stepNumber: s.stepNumber,
				section: [s.printedNumber, s.title].filter(Boolean).join(' '),
				address: s.address,
				carePoint: carePoint?.type === 'carePoint' ? inlineText(carePoint) : '',
				statements,
			})
		})
	}
	return rows
}
