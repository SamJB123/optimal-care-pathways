/**
 * The document workspace's contract: what every view on a document page — the spine,
 * the section views, the margin, the toolbar, the overview, the wizard — reads from the
 * shell. Kept apart from the route module so the views depend on the contract, never on
 * the route (no import cycle), and the route provides it.
 */

import type { ToolbarItem } from '@aicolab/ui-solid/prosekit-solid'
import { createContext } from 'solid-js'
import type { GuidanceMode } from '#/content/blocks.tsx'
import type { DerivedView } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { numberLabel } from '#/lib/labels.ts'
import type { DocumentWireRow, SectionWireRow } from '#/lib/live-topics.ts'
import type { PathwayClient } from '#/lib/ocp-client.ts'
import { spineOf } from '#/lib/outline.ts'
import { ROLE_LADDER, type Role } from '#/lib/roles.ts'
import type { DocumentState, SectionChange } from '#/server/lifecycle.ts'
import type { CommentWire } from '#/server/lifecycle-fns.ts'
import type { RestingBodies } from './bodies.ts'

export type WorkspaceMode = 'edit' | 'review'
export type DiffView = 'marks' | 'clean'
/** Review mode reads the changed sections only, or the whole text with them marked. */
export type ReviewScope = 'changed' | 'everything'

/** What the toolbar can do to the table the caret is in. */
export type TableAction =
	| 'rowAbove'
	| 'rowBelow'
	| 'columnBefore'
	| 'columnAfter'
	| 'deleteRow'
	| 'deleteColumn'
	| 'deleteTable'

/** One live section editor, as the page's single toolbar and the margin drive it. */
export interface EditorControl {
	sectionId: string
	/** The toolbar's items for this editor (reactive: active marks follow the caret). */
	toolbar: () => readonly ToolbarItem[]
	canUndo: () => boolean
	canRedo: () => boolean
	undo(): void
	redo(): void
	focus(): void
	/** The body as the editor holds it now. */
	body(): JsonNode
	/** Put the caret in a block, by id, scrolled into view: where a template note asks the
	 *  pathway to write ("Fill", decision 179). False when the editor has no such block. */
	focusBlock(blockId: string): boolean
	/** Insert template content at the caret (the '/' menu, the Cite tool). */
	insert(nodes: JsonNode[]): void
	/** Apply a link, or a typed cross-reference, to the selection. */
	/** `key`: the target section's stable key, which the link follows (P-5): a Principle's
	 *  with `href`, this document's with `address`. */
	link(
		target: { href: string; key?: string | null } | { address: string; key?: string | null } | null,
	): void
	/** The selected words linked to a glossary entry by its term (V-5), or unlinked (null). */
	term(term: string | null): void
	/** Whether the caret sits in a check list, and flip that list's point-of-care flag. */
	inCheckList(): boolean
	checkListPointOfCare(): boolean
	toggleCheckListPointOfCare(): void
	/** The selected text, for a link's default wording. */
	selectedText(): string
	/** Whether the caret sits in a table, and the table edits the toolbar offers there. */
	inTable(): boolean
	tableAction(action: TableAction): void
}

/** What a comment or suggestion being written is about (V-6, L-2): one block of a section,
 *  by id, with the words selected when it was asked for (or the block's own words, shown),
 *  or the whole section when `blockId` is null. The margin's composer takes it. */
export interface CommentAnchor {
	sectionId: string
	kind: 'comment' | 'suggestion'
	blockId: string | null
	/** The words the writer had selected: kept with the comment, as an imported one keeps
	 *  the words its Word range covered. */
	quote: string | null
	/** The block's words, to say in the margin what the comment is on. */
	words: string
}

/** One change since the published version, placed in the document. */
export interface ChangeEntry {
	change: SectionChange
	section: SectionWireRow
	/** The address of the part (top-level section) it sits in. */
	part: string
}

/** A change that needs the reader next, where the review stands: while a review is open,
 *  one it covers and nobody has decided; once it is decided, one sent back for changes;
 *  with no review, every change. */
export const needsAttention = (
	entry: Pick<ChangeEntry, 'change'>,
	review: DocumentState['review'],
): boolean => {
	const pinned = entry.change.decision
	if (!review) return true
	if (review.decision === null) return pinned !== null && pinned.decision === null
	return pinned?.decision === 'changes_requested'
}

/** What waits in one step of the pathway map: its changes, as the review stands, and its
 *  open threads. A count and the lines that explain it. */
export interface StepAttention {
	count: number
	lines: string[]
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * What waits in each part of a document (the overview's map, by its step's part address):
 * the same signal on every document, core or pathway.
 *   - Its changes, where the review stands: while a review is open, those it covers that no
 *     one has decided, and those made since it was asked for; once it is decided, those sent
 *     back; with no review, every change since the published edition (or, before one, every
 *     section the first edition has to review). An approved change waits on no one.
 *   - Its open threads: comments and suggestions not resolved, by their first comment.
 *   - On a core document, the suggestions pathways made on its shared text, not yet answered.
 * Template notes left unticked and placeholders are not counted: on a core they are the
 * template's instructions and slots for every pathway, and on a pathway the Open items page
 * and the publish gate say what blocks.
 */
export function stepAttention(input: {
	sections: readonly Pick<SectionWireRow, 'id' | 'parentId' | 'address'>[]
	changes: readonly Pick<ChangeEntry, 'change' | 'part'>[]
	review: DocumentState['review']
	/** Whether the document has published an edition, or has a printed one before it. */
	edition: 'published' | 'printed' | 'none'
	comments: readonly Pick<CommentWire, 'sectionId' | 'kind' | 'replyTo' | 'resolvedAt'>[]
	/** Open pathway suggestions by the core section they are on (a core document's). */
	pathwaySuggestions?: Readonly<Record<string, number>>
}): Map<string, StepAttention> {
	const byId = new Map(input.sections.map((s) => [s.id, s]))
	const partOf = (sectionId: string): string | null => {
		let at = byId.get(sectionId)
		while (at?.parentId) {
			const parent = byId.get(at.parentId)
			if (!parent) break
			at = parent
		}
		return at?.address ?? null
	}
	type Tally = {
		waiting: number
		uncovered: number
		comments: number
		suggestions: number
		fromPathways: number
	}
	const tallies = new Map<string, Tally>()
	const tally = (part: string): Tally => {
		let t = tallies.get(part)
		if (!t) {
			t = { waiting: 0, uncovered: 0, comments: 0, suggestions: 0, fromPathways: 0 }
			tallies.set(part, t)
		}
		return t
	}
	const review = input.review
	for (const entry of input.changes) {
		if (needsAttention(entry, review)) tally(entry.part).waiting++
		else if (review?.decision === null && entry.change.decision === null)
			tally(entry.part).uncovered++
	}
	for (const c of input.comments) {
		if (c.replyTo || c.resolvedAt !== null) continue
		const part = partOf(c.sectionId)
		if (!part) continue
		if (c.kind === 'suggestion') tally(part).suggestions++
		else tally(part).comments++
	}
	for (const [sectionId, n] of Object.entries(input.pathwaySuggestions ?? {})) {
		const part = partOf(sectionId)
		if (part && n > 0) tally(part).fromPathways += n
	}
	const waitingWords = (n: number): string => {
		if (review?.decision === null) return `${counted(n, 'change', 'changes')} waiting on review`
		if (review?.decision === 'changes_requested')
			return `${counted(n, 'change', 'changes')} sent back for changes`
		if (input.edition === 'published')
			return `${counted(n, 'change', 'changes')} since the published edition`
		return `${counted(n, 'section', 'sections')} to review for the ${input.edition === 'printed' ? 'next' : 'first'} edition`
	}
	const out = new Map<string, StepAttention>()
	for (const [part, t] of tallies) {
		const lines = [
			t.waiting > 0 ? waitingWords(t.waiting) : '',
			t.uncovered > 0
				? `${counted(t.uncovered, 'change', 'changes')} since the review was asked for`
				: '',
			t.comments > 0 ? counted(t.comments, 'open comment', 'open comments') : '',
			t.suggestions > 0 ? counted(t.suggestions, 'open suggestion', 'open suggestions') : '',
			t.fromPathways > 0
				? `${counted(t.fromPathways, 'suggestion from a pathway', 'suggestions from pathways')} to answer`
				: '',
		].filter((l) => l !== '')
		const count = t.waiting + t.uncovered + t.comments + t.suggestions + t.fromPathways
		if (count > 0) out.set(part, { count, lines })
	}
	return out
}

/** Who else is in the document, and where. */
export interface PresenceEntry {
	userId: string
	name: string
	/** The section they are in, when they are in one. */
	sectionId: string | null
}

/** What every view on the page needs: the outline, the room, the role, where the document
 *  stands in its lifecycle, and where the reader is. */
export interface DocumentWorkspace {
	documentId: string
	document: DocumentWireRow
	/** The caller's role on the document (a central member is at least a reviewer). */
	role: Role
	sections: () => SectionWireRow[]
	client: () => PathwayClient | null
	/** The resting bodies this page knows (lifecycle/bodies.ts): primed by the part on
	 *  stage, read by every section view and the margin. */
	bodies: RestingBodies
	/** Citation numbers and the timeframe snapshot, as of the page load (decision 15, 50). */
	derived: DerivedView
	state: () => DocumentState
	refreshState: () => Promise<void>
	comments: () => CommentWire[]
	refreshComments: () => Promise<void>
	/** Editing, or reading the changes since the published version (decision 108). */
	mode: () => WorkspaceMode
	setMode: (mode: WorkspaceMode) => void
	/** Into review mode; from anywhere but a part, at the first change that needs
	 *  attention. */
	startReview: () => void
	reviewScope: () => ReviewScope
	setReviewScope: (scope: ReviewScope) => void
	/** The changes in reading order, each with the part it sits in. */
	changeOrder: () => ChangeEntry[]
	/** To the next (1) or previous (-1) change that needs attention (`needsAttention`),
	 *  from the section the margin is on, wrapping; J and K. False when there is none. */
	goToChange: (direction: 1 | -1) => boolean
	/** The section the margin is about: the one pinned by a click, else the one at the
	 *  reading line. */
	focused: () => string | null
	/** Pin the margin to a section (a click into it); null follows the reading again. */
	focus: (sectionId: string | null) => void
	pinned: () => string | null
	/** The section at the reading line as the page scrolls. */
	setReading: (sectionId: string | null) => void
	diffView: () => DiffView
	setDiffView: (view: DiffView) => void
	openPublish: () => void
	/** Open the "Ask for review" sheet. */
	openRequestReview: () => void
	/** Guidance on this document: in place (a core template) or in the margin (a pathway). */
	guidance: GuidanceMode
	/** Hidden sections shown struck through (the spine's switch), or left out. */
	showHidden: () => boolean
	setShowHidden: (show: boolean) => void
	/** The live editors on the page, and the one the toolbar acts on. */
	editors: {
		register(control: EditorControl): () => void
		get(sectionId: string): EditorControl | undefined
		active: () => EditorControl | null
		activate(sectionId: string): void
	}
	presence: () => PresenceEntry[]
	/** The reader's own name, for "Done · name · date". */
	selfName: () => string
	/** A comment or suggestion asked for from the text (the toolbar's Comment and Suggest):
	 *  the margin opens on its section with the composer on that block. */
	commentOn: () => CommentAnchor | null
	setCommentOn: (anchor: CommentAnchor | null) => void
}

/** Default-less: the context IS the provider, and reading it outside one throws. */
export const DocumentContext = createContext<DocumentWorkspace>()

export const atLeast = (role: Role, floor: Role): boolean =>
	ROLE_LADDER.indexOf(role) >= ROLE_LADDER.indexOf(floor)

/** A part of the document as the spine shows it: a top-level section and its subtree. */
export interface Part {
	key: string
	label: string
	root: SectionWireRow
}

/** The heading of a section as the page sets it. */
export const sectionLabel = (
	s: Pick<SectionWireRow, 'printedNumber' | 'title' | 'address'>,
): string =>
	s.printedNumber
		? `${numberLabel(s.printedNumber)} ${s.title ?? ''}`.trim()
		: (s.title ?? s.address)

/** The document's parts in reading order. Apparatus (the cover banner, the contents page)
 *  is never a part; a hidden part is one only while hidden sections are shown. */
export function partsOf(sections: SectionWireRow[], showHidden = false): Part[] {
	return spineOf(sections, (s) => !s.apparatus && (showHidden || !s.hidden))
		.flatMap((band) => band.roots)
		.map((root) => ({ key: root.address, label: sectionLabel(root), root }))
}

/**
 * A section's standing, in the spine's marks (decisions U9, U13, 186): which content is
 * shared and which is the pathway's to tailor.
 *   - In a core template, what each pathway gets: shared core content every pathway reads
 *     as written (○), a scaffold each pathway writes its own (◑, the template hands it over:
 *     its notes, a slot, a developer box), or the template's instructions to authors (◇).
 *   - In a pathway: shared core content read as written (○); shared content this pathway
 *     changed, by taking its own copy of blocks or of the whole section, adding its own or
 *     leaving core's out (◐, Diverge); the pathway's own (●), a section the template hands it
 *     to write or one its team added.
 */
export type SectionMark = 'shared' | 'diverged' | 'owned' | 'scaffold' | 'instructions'
export const markOf = (
	s: Pick<
		SectionWireRow,
		'ownership' | 'coreSectionId' | 'pathwayOwnership' | 'instructions' | 'layers'
	>,
	kind: 'core' | 'pathway',
): SectionMark => {
	if (s.instructions) return 'instructions'
	if (kind === 'core') return s.pathwayOwnership === 'owned' ? 'scaffold' : 'shared'
	if (s.ownership === 'owned') return s.coreSectionId ? 'diverged' : 'owned'
	if (s.pathwayOwnership === 'owned') return 'owned'
	return s.layers ? 'diverged' : 'shared'
}
export const MARK_GLYPH: Record<SectionMark, string> = {
	shared: '○',
	diverged: '◐',
	owned: '●',
	scaffold: '◑',
	instructions: '◇',
}
export const MARK_WORDS: Record<SectionMark, string> = {
	shared: 'Shared: every pathway reads it as written',
	diverged: 'Shared content this pathway has changed: its own copy, additions or blocks left out',
	owned: 'This pathway’s own: written for it',
	scaffold: 'A scaffold: each pathway writes its own',
	instructions: 'Instructions to the people writing a pathway',
}
/** The marks a document's key explains, in order. */
export const MARKS_OF: Record<'core' | 'pathway', readonly SectionMark[]> = {
	core: ['shared', 'scaffold', 'instructions'],
	pathway: ['shared', 'diverged', 'owned'],
}

/** What a pathway did to a section over core, beside its mark (L-5): "● 3 written · ◐ 1 own
 *  copy · ⊘ 2 left out". Empty when it reads core as it is. */
export function layerWords(s: Pick<SectionWireRow, 'layers'>): string {
	const l = s.layers
	if (!l) return ''
	return [
		l.written > 0 ? `● ${l.written} written` : '',
		l.copies > 0 ? `◐ ${l.copies} own ${l.copies === 1 ? 'copy' : 'copies'}` : '',
		l.omitted > 0 ? `⊘ ${l.omitted} left out` : '',
	]
		.filter(Boolean)
		.join(' · ')
}
