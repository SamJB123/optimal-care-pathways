/**
 * Stage two: the extracted document model → the content schema, section by section, plus
 * the template, document, section and reference rows the seed writes.
 *
 * This is where the template's GRAMMAR is read off the model. From Word it is read from
 * what Word records, never from formatting (decision 176):
 *   - Cancer Australia's styles: an instruction style or the colour those styles print
 *     in, a band style, Table col head for a header cell, Body for a timeframe's care
 *     point;
 *   - Word's yellow highlight → a slot;
 *   - the icons' Office names → a box's kind (a stopwatch opens a timeframe);
 *   - table structure → a box is a table of single-cell rows under its icon's row, and a
 *     table of [icon | text] rows is a list;
 *   - Cancer Australia's typed notation: an "Or" or "Option N:" row separates alternatives.
 * Three things no metadata marks use an approved rule: instruction text outside the
 * instruction styles, sub-headings inside boxes, resource titles. Anything else no
 * metadata gives is decided per paragraph (leftovers.ts). A PDF source (the legacy
 * reader) has no styles, so its grammar stays the drawing's.
 *
 *   paragraph → paragraph (runs → text with marks; a paragraph entirely in the
 *               instruction colour → guidance)
 *   list      → list (bullet | ordered | check, nested lists inside items)
 *   table     → a box when every row is one cell (kind from its icon; rows become
 *               banner / guidance / variants / timeframe / check lists / paragraphs), or
 *               a table when rows have several columns (label cells as header cells);
 *               a mixed table is a box holding a table
 *   figure    → image (icons that head bands are consumed as the box's icon instead)
 *   footnote  → footnote atom; endnote marker → citation atom
 *
 * Sections get the addresses the CMS keys on: the printed number where there is one, the
 * step number for a step, a slug path under the parent otherwise.
 */

import { asksPathway } from '#/content/layers.ts'
import { extractNotes } from '#/content/notes.ts'
import { isSubjectPlaceholder } from '#/content/publish.ts'
import {
	BLOCK_NODE_NAMES,
	type ColorFamily,
	type JsonMark,
	type JsonNode,
	nodesAsAttr,
} from '#/content/schema.ts'
import { addressSegment } from '../../lib/outline.ts'
import { glossarySection, withTermLinks } from '../glossary.ts'
import { holdsReferences } from '../references-part.ts'
import { keyFromMap, type SectionMap } from '../revisions/section-map.ts'
import type { DocumentRow, ReferenceRow, SectionRow, SeedResult, TemplateRow } from '../rows.ts'
import { guideTemplate, mediaUrl, QRG_PART, type TemplateInfo } from '../templates.ts'
import {
	type HyperlinkOccurrence,
	type HyperlinkTargets,
	hasHyperlinkNote,
	resolveHyperlinks,
	type ShowingDocument,
	type TargetSection,
} from './hyperlinks.ts'
import { LEFTOVERS, type Leftovers, NO_LEFTOVERS } from './leftovers.ts'
import type {
	Block,
	ExtractedDocument,
	Figure,
	List,
	Paragraph,
	Section,
	Table,
	TableCell,
	TableRow,
	TextRun,
} from './model.ts'
import { plainText } from './model.ts'

export interface MapInput {
	model: ExtractedDocument
	template: TemplateInfo
	/** The central organisation that owns core content. */
	orgId: string
	/** Deterministic id for a (kind, key) pair. */
	id: (
		kind: 'template' | 'document' | 'section' | 'reference' | 'key' | 'block',
		key: string,
	) => string
	/** Where the authors' "<hyperlink to be added>" notes point (hyperlinks.ts). Without
	 *  it the notes stay as printed. */
	hyperlinks?: HyperlinkTargets
	/** For a revision after the first (T-3): the reviewed map from the revision before, by
	 *  which each section continuing an earlier one keeps its key and each new one has a key
	 *  of its own revision's. */
	sectionMap?: SectionMap
	/** The instruction colour of the template a document was written in (decision 176
	 *  addendum), for a document that is not the template itself: a redraft. Its text is
	 *  drafted, so its own instruction-styled paragraphs cannot name the colour (a redraft
	 *  keeps one resource entry in an instruction style, its title in link blue). Without it
	 *  the colour is read from the model, as a template's is. */
	instruction?: readonly string[]
	/** A guide seeded as a part of its kind's core document (Q-1, D-2): every section under
	 *  one part section at this address, marked for the point of care, with addresses, keys,
	 *  ids and reference ids of the part's own. */
	part?: { address: string; title: string; orderIndex: number }
	/** For a pathway's Word file (a redraft): the template's own model. A paragraph whose
	 *  words are still the template paragraph's (by Word id) resolves its notes as the
	 *  template's does; any other paragraph is the drafters' words, kept as they typed them
	 *  (decision 187): a cross-reference links them rather than printing in their place. */
	templateModel?: ExtractedDocument
}

/** Each paragraph's words by Word id, headings included, as Word has them. */
export function paragraphWords(model: ExtractedDocument): Map<string, string> {
	const out = new Map<string, string>()
	const blocks = (list: readonly Block[]) => {
		for (const b of list) {
			if (b.kind === 'paragraph') {
				if (b.paraId) out.set(b.paraId, plainText(b.runs))
			} else if (b.kind === 'list') for (const item of b.items) blocks(item.blocks)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) blocks(cell.blocks)
		}
	}
	const sections = (list: readonly Section[]) => {
		for (const s of list) {
			if (s.paraId) out.set(s.paraId, plainText(s.heading))
			blocks(s.blocks)
			sections(s.children)
		}
	}
	blocks(model.front)
	sections(model.sections)
	return out
}

/** The rows, and what became of each "<hyperlink to be added>" note, in section order. */
export interface MappedTemplate extends SeedResult {
	hyperlinks: (HyperlinkOccurrence & {
		address: string
		printedNumber: string | null
		title: string | null
	})[]
	/** The colour its instructions were read in (decision 176). */
	instruction: string[]
}

// ---------------------------------------------------------------------------
// Learned styles
// ---------------------------------------------------------------------------

interface Grammar {
	/** The colour of developer instruction text (decision 176): the colour the template's own
	 *  instruction styles print in (green in one template, purple in another), which its
	 *  legend declares. Empty where the source has none (a PDF, the Principles). */
	instruction: Set<string>
	/** A Word source: roles are read from its styles, Word's named highlight and its icons'
	 *  names. A PDF source (the legacy reader) has none of these. */
	word: boolean
	/** Roles decided one by one for this template issue (leftovers.ts). */
	leftovers: Leftovers
	/** Inside the template's own instructions to its developers, where the instruction colour
	 *  DEMONSTRATES the convention ("Instructions are provided in green text") rather than
	 *  marking an instruction. */
	demonstration: boolean
	/** Where each section's heading sits on its page, for resolving a PDF's internal links to
	 *  the nearest one (the legacy reader's). A Word source's links land by bookmark
	 *  (`anchors`), so a template has none. */
	headings: { page: number; y: number; address: string }[]
	/** A Word source's bookmarks, each to the address of the section that holds it: where
	 *  an internal link naming it lands. */
	anchors: Map<string, string>
	referenceId: (number: number) => string
	footnotes: ExtractedDocument['footnotes']
	/** Where a figure is served from: a Word figure's own file, or a rendered PDF figure by
	 *  page and per-page index. */
	figureSrc: (figure: Figure) => string
	stats: SeedResult['stats']
	/** Resource entries whose only address was a "<hyperlink to be added>" note. */
	notedResources: Set<JsonNode>
}

/** The box icons (decision 176). From Word, by the icon's own Office name, exactly; from a
 *  PDF, whose alt text is whatever its drawing kept, by pattern (word-bounded, so "Open" is
 *  not a pen and "backhand" is not an open hand). */
const ICONS: {
	name: string
	test: RegExp
	icon: string
	kind: JsonNode['attrs'] extends infer _ ? string : never
}[] = [
	{
		name: 'Calligraphy Pen with solid fill',
		test: /\bpen\b|pencil|calligraphy/i,
		icon: 'pen',
		kind: 'developer',
	},
	{
		name: 'Information with solid fill',
		test: /information|\binfo\b/i,
		icon: 'info',
		kind: 'resources',
	},
	{
		name: 'Right pointing backhand index with solid fill',
		test: /pointing|\bindex\b|backhand/i,
		icon: 'hand',
		kind: 'seeAlso',
	},
	{
		name: 'Stopwatch with solid fill',
		test: /stopwatch|clock|timer/i,
		icon: 'stopwatch',
		kind: 'timeframe',
	},
	{
		name: 'Clipboard Checked with solid fill',
		test: /clipboard|checklist|\btasks?\b/i,
		icon: 'clipboard',
		kind: 'actions',
	},
	{
		name: 'Chat with solid fill',
		test: /speech|comment|bubble|\bchat\b/i,
		icon: 'speech',
		kind: 'communication',
	},
	{
		name: 'Open hand with solid fill',
		test: /\bopen hand\b|\bhands\b|\bcare\b|\bheart\b|\bsupport\b/i,
		icon: 'care',
		kind: 'considerations',
	},
]

/** A Word figure is placed in a paragraph (`line`); a PDF figure is not. */
const fromWord = (figure: Figure) => figure.line !== undefined

const iconOf = (figure: Figure) =>
	ICONS.find((i) => (fromWord(figure) ? figure.alt === i.name : i.test.test(figure.alt))) ?? null

/** A box icon, not content. From Word, by its name; whether it heads a box or illustrates a
 *  table is the table's structure's to say. From a PDF, a small figure with an icon-like alt
 *  text. */
const isIcon = (figure: Figure): boolean => {
	if (!iconOf(figure)) return false
	if (fromWord(figure)) return true
	const b = figure.bbox
	if (!b) return true
	return b[2] - b[0] <= 40 && b[3] - b[1] <= 40
}

/** Two figures drawn on one line: from Word, in the same paragraph; from a PDF, on the
 *  same page with their boxes overlapping vertically by more than half the shorter one. */
const sameLine = (a: Figure, b: Figure): boolean => {
	if (a.line !== undefined && b.line !== undefined) return a.line === b.line
	if (a.page !== b.page || !a.bbox || !b.bbox) return false
	const overlap = Math.min(a.bbox[3], b.bbox[3]) - Math.max(a.bbox[1], b.bbox[1])
	return overlap > 0.5 * Math.min(a.bbox[3] - a.bbox[1], b.bbox[3] - b.bbox[1])
}

function allParagraphs(blocks: Block[], into: Paragraph[] = []): Paragraph[] {
	for (const b of blocks) {
		if (b.kind === 'paragraph') into.push(b)
		else if (b.kind === 'list') for (const item of b.items) allParagraphs(item.blocks, into)
		else if (b.kind === 'table')
			for (const row of b.rows) for (const cell of row.cells) allParagraphs(cell.blocks, into)
	}
	return into
}

function allBlocks(sections: Section[], into: Block[] = []): Block[] {
	for (const s of sections) {
		into.push(...s.blocks)
		allBlocks(s.children, into)
	}
	return into
}

/** The figures that are CONTENT (not band icons), numbered per page in document order —
 *  the numbering both the mapper's image nodes and the renderer's files use. */
export function contentFigures(model: ExtractedDocument): { figure: Figure; index: number }[] {
	const out: { figure: Figure; index: number }[] = []
	const perPage = new Map<number, number>()
	const visit = (blocks: Block[]) => {
		for (const b of blocks) {
			if (b.kind === 'figure') {
				// Every figure is rendered, band icons included: a real table keeps its icons
				// as pictures, and a box's band icon costs nothing to have on disk.
				const index = (perPage.get(b.page) ?? 0) + 1
				perPage.set(b.page, index)
				out.push({ figure: b, index })
			} else if (b.kind === 'list') for (const item of b.items) visit(item.blocks)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) visit(cell.blocks)
		}
	}
	visit(model.front)
	const sections = (list: Section[]) => {
		for (const s of list) {
			if (s.icon) visit([s.icon])
			visit(s.blocks)
			sections(s.children)
		}
	}
	sections(model.sections)
	return out
}

/** A printed colour's theme family, by hue and lightness (decision 60): the templates
 *  shade in navy, blues, greens, yellow, red and purple; grey is neutral. */
function familyOf(hex: string): ColorFamily | null {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
	if (!m) return null
	const [r, g, b] = [m[1], m[2], m[3]].map((h) => Number.parseInt(h ?? '0', 16) / 255)
	const max = Math.max(r ?? 0, g ?? 0, b ?? 0)
	const min = Math.min(r ?? 0, g ?? 0, b ?? 0)
	const l = (max + min) / 2
	const chroma = max - min
	if (l > 0.97) return null
	if (chroma < 0.06) return 'neutral'
	let hue = 0
	if (max === r) hue = (((g ?? 0) - (b ?? 0)) / chroma) % 6
	else if (max === g) hue = ((b ?? 0) - (r ?? 0)) / chroma + 2
	else hue = ((r ?? 0) - (g ?? 0)) / chroma + 4
	hue = (((hue * 60) % 360) + 360) % 360
	if (hue >= 40 && hue < 70) return 'warning'
	if (hue >= 70 && hue < 170) return 'success'
	if (hue >= 170 && hue < 250) return l < 0.35 ? 'secondary' : 'info'
	if (hue >= 250 && hue < 330) return 'accent'
	return 'error'
}

const luminance = (hex: string): number => {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
	if (!m) return 1
	const [r, g, b] = [m[1], m[2], m[3]].map((h) => Number.parseInt(h ?? '0', 16) / 255)
	return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

/** Cancer Australia's two paragraph styles for text addressed to a template's developers. */
const INSTRUCTION_STYLES = new Set(['OCP - instruction for writer', 'OCP Instruction prompts'])

/** Cancer Australia's styles for a box's title band. */
const BAND_STYLES = new Set(['White bold header', 'OCP box title'])

/** Cancer Australia's style for a table's header cells. */
const HEADER_STYLE = 'Table col head'

/**
 * The instruction colour (decision 176): the colour the template prints its instruction-
 * STYLED text in. That is its styles' own green in the cancer template; the population
 * template overrides it with purple on every run. Its legend names the colour ("Instructions
 * are provided in green text"). Weighed by characters, black aside. None where no paragraph
 * uses an instruction style (the Principles). A redraft is read in its template's (176
 * addendum): a guide's file in the guide template's.
 */
export function instructionColours(model: ExtractedDocument): Set<string> {
	const weight = new Map<string, number>()
	for (const p of allParagraphs([...model.front, ...allBlocks(model.sections)])) {
		if (!p.style || !INSTRUCTION_STYLES.has(p.style)) continue
		for (const r of p.runs) {
			const ink = r.text.trim().length
			if (ink > 0 && r.colour !== '#000000') weight.set(r.colour, (weight.get(r.colour) ?? 0) + ink)
		}
	}
	const top = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
	return new Set(top ? [top] : [])
}

// ---------------------------------------------------------------------------
// Inline content
// ---------------------------------------------------------------------------

const text = (value: string, marks: JsonMark[]): JsonNode =>
	marks.length > 0 ? { type: 'text', text: value, marks } : { type: 'text', text: value }

const ANGLE_TOKEN = /^<[^<>]+>$/

const BRACKET_PAIRS: [string, string][] = [
	['[', ']'],
	['<', '>'],
	['(', ')'],
]

/** A placeholder is one highlighted token, however the drawing broke it up:
 *   - a space between two runs highlighted in one colour is highlighted too (a
 *     placeholder wrapped over a line break has no fill under the break);
 *   - a bracket immediately outside the highlighted span, whose pair closes it, joins it
 *     ("[|xx]|" and "|[xx]|" both occur in the source; the token is "[xx]" either way). */
function normalisePlaceholders(runs: TextRun[]): SlotRun[] {
	const out = runs.map((r) => ({ ...r }))
	for (const [i, r] of out.entries()) {
		if (r.background !== null || r.text.trim() !== '') continue
		const before = out[i - 1]
		const after = out[i + 1]
		if (before && after && before.background !== null && before.background === after.background)
			r.background = before.background
	}
	// A bracket joins its token as a piece of its own, in the look Word set it in: the brackets
	// of an italic slot ("[" · "cancer type" italic · "]") are not italic.
	const opening = new Map<number, SlotRun>()
	const closing = new Map<number, SlotRun>()
	const bracket = (slot: TextRun, look: TextRun, text: string): SlotRun => ({
		...slot,
		text,
		bold: look.bold,
		italic: look.italic,
		underline: look.underline,
		subscript: look.subscript,
	})
	let i = 0
	while (i < out.length) {
		const first = out[i]
		if (!first || first.background === null || first.text.trim() === '') {
			i++
			continue
		}
		// A note marker inside the highlight ("…(ECOG) scale²⁵]") does not end the token:
		// the span runs on past it to the closing bracket.
		let end = i
		while (out[end + 1] && (out[end + 1]?.background === first.background || isNote(out[end + 1])))
			end++
		while (end > i && isNote(out[end])) end--
		const last = out[end]
		const before = out[i - 1]
		let k = end + 1
		while (out[k] && isNote(out[k])) k++
		const after = out[k]
		if (last) {
			for (const [open, close] of BRACKET_PAIRS) {
				const closes = last.text.trimEnd().endsWith(close) || after?.text.startsWith(close) === true
				let opens = first.text.startsWith(open)
				if (
					before &&
					before.background === null &&
					before.text.endsWith(open) &&
					!opens &&
					closes
				) {
					before.text = before.text.slice(0, -1)
					opening.set(i, bracket(first, before, open))
					opens = true
				}
				// The closing bracket joins only where nothing stands between: after a note
				// marker it stays where Word set it ("…(ECOG) scale³¹]").
				if (
					after &&
					k === end + 1 &&
					after.background === null &&
					after.text.startsWith(close) &&
					!last.text.trimEnd().endsWith(close) &&
					opens
				) {
					after.text = after.text.slice(1)
					last.text = last.text.trimEnd()
					closing.set(end, bracket(last, after, close))
				}
			}
		}
		i = end + 1
	}
	const bracketed: SlotRun[] = out.flatMap((r, j) => [
		...(opening.has(j) ? [opening.get(j) as SlotRun] : []),
		r,
		...(closing.has(j) ? [closing.get(j) as SlotRun] : []),
	])
	// One token: highlighted runs the drawing split (at a line break, at a glyph run
	// boundary) are the same placeholder, its label the whole token's text. Where the runs
	// differ in look (an underline on part of it: "liquid biopsy / circulating tumour DNA
	// (ctDNA)" underlined, its full stop not) each keeps its own, as Word set it; the
	// subject's placeholder ("[cancer type]") keeps its words one run, as it is filled whole.
	const merged: SlotRun[] = []
	for (const r of bracketed) {
		if (r.text === '' && r.footnote === null && r.endnote === null) continue
		const last = merged.at(-1)
		if (last && r.background !== null && samePlaceholder(last, r)) {
			const token = last.token ?? { text: last.text }
			token.text += r.text
			if (sameLook(last, r)) last.text += r.text
			else {
				last.token = token
				merged.push({ ...r, token })
			}
		} else merged.push({ ...r })
	}
	// A subject placeholder's words set in two looks are still filled whole: one run. Its
	// brackets, pieces of their own, go with the fill (publish.ts `subjectFiller`).
	const words = (text: string) => /\p{L}/u.test(text)
	const pieces: SlotRun[] = []
	for (const r of merged) {
		const last = pieces.at(-1)
		if (
			last &&
			r.token &&
			last.token === r.token &&
			isSubjectPlaceholder(r.token.text) &&
			words(last.text) &&
			words(r.text)
		) {
			last.text += r.text
			continue
		}
		pieces.push(r)
	}
	// The token is the highlighted WORDS: Word's highlight often runs on over the space
	// after them (or begins on the space before), which would put a gap between the slot
	// and its punctuation. A token's edge whitespace moves out to the plain run beside it;
	// the spaces between its pieces are its own.
	const trimmed: SlotRun[] = []
	for (const [index, r] of pieces.entries()) {
		if (r.background === null || r.text.trim() === '') {
			trimmed.push(r)
			continue
		}
		const opens = !r.token || pieces[index - 1]?.token !== r.token
		const closes = !r.token || pieces[index + 1]?.token !== r.token
		const lead = opens ? (/^\s+/.exec(r.text)?.[0] ?? '') : ''
		const trail = closes ? (/\s+$/.exec(r.text)?.[0] ?? '') : ''
		if (lead) {
			const previous = trimmed.at(-1)
			if (previous && previous.background === null) previous.text += lead
			else trimmed.push({ ...r, background: null, token: undefined, text: lead })
		}
		trimmed.push({
			...r,
			text: r.text.slice(lead.length, r.text.length - trail.length),
			...(r.token ? { token: { text: r.token.text.trim() } } : {}),
		})
		if (trail) trimmed.push({ ...r, background: null, token: undefined, text: trail })
	}
	return trimmed
}

/** A highlighted run that is one piece of a placeholder set in more than one look: the
 *  whole token's text, its label. */
type SlotRun = TextRun & { token?: { text: string } }

/** Two runs set alike: what a mark records of a run. */
const sameLook = (a: TextRun, b: TextRun): boolean =>
	a.bold === b.bold &&
	a.italic === b.italic &&
	a.underline === b.underline &&
	a.subscript === b.subscript

const isNote = (r: TextRun | undefined): boolean =>
	r !== undefined && (r.footnote !== null || r.endnote !== null)

/** Two highlighted runs of one token: the same highlight and link, neither a note. */
const samePlaceholder = (a: TextRun, b: TextRun): boolean =>
	a.background === b.background &&
	a.superscript === b.superscript &&
	JSON.stringify(a.link) === JSON.stringify(b.link) &&
	!isNote(a) &&
	!isNote(b)

function inlineOf(
	runs: TextRun[],
	g: Grammar,
	options: {
		instructionAsMark: boolean
		/** The whole paragraph is an instruction kept among content (an item of a mixed
		 *  list): every run but a slot is marked, whatever its colour. */
		allInstruction?: boolean
	},
): JsonNode[] {
	const out: JsonNode[] = []
	const readable = normalisePlaceholders(runs)
	// Closing punctuation belongs to the words before it: the full stop after a prompt is
	// the prompt's, whatever colour Word gave it, and a full stop after a slot is not a
	// prompt.
	let lastWordsInstruction = false
	for (const [index, r] of readable.entries()) {
		// The separator Word printed between two markers of one raised run ("34,35,36")
		// is the renderer's to draw: one comma, not the printed one and the drawn one.
		if (
			r.superscript &&
			/^[,–-]$/.test(r.text.trim()) &&
			out.at(-1)?.type === 'citation' &&
			isNote(readable[index + 1])
		)
			continue
		if (r.footnote !== null) {
			const note = g.footnotes[r.footnote]
			if (note) {
				g.stats.footnotes++
				const paragraphs = allParagraphs(note.blocks)
				// From Word, its words as Word sets them too: its links, for the export (181).
				const runs = paragraphs.flatMap((p, k) =>
					k === 0 || !p.runs[0] ? p.runs : [{ ...p.runs[0], text: ' ', link: null }, ...p.runs],
				)
				const sources = paragraphs.flatMap((p) => (p.paraId ? [p.paraId] : []))
				out.push({
					type: 'footnote',
					attrs: {
						text: plainText(paragraphs.flatMap((p) => p.runs)).trim(),
						...(g.word
							? {
									content: nodesAsAttr(inlineOf(runs, g, { instructionAsMark: false })),
									source: sources.length > 0 ? sources.join(' ') : null,
								}
							: {}),
					},
				})
			}
			continue
		}
		if (r.endnote !== null) {
			g.stats.citations++
			out.push({ type: 'citation', attrs: { referenceId: g.referenceId(r.endnote) } })
			continue
		}
		if (r.text === '') continue
		const marks: JsonMark[] = []
		if (r.bold) marks.push({ type: 'bold' })
		if (r.italic) marks.push({ type: 'italic' })
		if (r.underline && !r.link) marks.push({ type: 'underline' })
		if (r.superscript) marks.push({ type: 'superscript' })
		if (r.subscript) marks.push({ type: 'subscript' })
		let link = false
		let placeholder = false
		if (r.link) {
			if ('url' in r.link) {
				link = true
				marks.push({ type: 'link', attrs: { href: r.link.url } })
			} else {
				const address = linkTarget(g, r.link)
				if (address) marks.push({ type: 'sectionLink', attrs: { address } })
			}
		}
		// A slot is what the source highlights (from Word, its yellow highlight: wordRuns).
		const trimmed = r.text.trim()
		const closing = /^[\s.,;:!?)\]’”]+$/.test(r.text)
		const instructionRun: boolean = closing ? lastWordsInstruction : g.instruction.has(r.colour)
		if (r.background !== null) {
			placeholder = true
			marks.push({ type: 'placeholder', attrs: { label: r.token?.text ?? trimmed } })
		} else if (
			options.instructionAsMark &&
			!g.demonstration &&
			(options.allInstruction === true || instructionRun)
		) {
			marks.push({ type: 'instruction' })
		}
		if (!closing && trimmed !== '') lastWordsInstruction = !placeholder && instructionRun
		// A '\n' in a run is a hard line break the author typed.
		const pieces = r.text.split('\n')
		for (const [index, piece] of pieces.entries()) {
			if (index > 0) out.push({ type: 'hardBreak' })
			if (piece === '') continue
			const last = out.at(-1)
			if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks))
				last.text = `${last.text}${piece}`
			else {
				// Counted per node, not per drawn run: one link or slot however many runs drew it.
				if (link) g.stats.links++
				if (placeholder) g.stats.placeholders++
				out.push(text(piece, marks))
			}
		}
	}
	// From Word the words are kept as Word has them, spaces and all: the round trip reads
	// them back (decision 159). From a PDF, whose drawing has no runs of its own, a space
	// belongs to neither mark ("**routine surveillance: **detected", "The[ Australian…]")
	// and moves to the plain run beside it, and whitespace at the edges is the layout's.
	if (g.word) return out.filter((n) => n.type !== 'text' || (n.text ?? '') !== '')
	for (const [i, node] of out.entries()) {
		if (node.type !== 'text' || !node.text) continue
		const next = out[i + 1]
		if ((node.marks?.length ?? 0) > 0 && next?.type === 'text' && (next.marks?.length ?? 0) === 0) {
			const trail = /\s+$/.exec(node.text)?.[0]
			if (trail && node.text.trim() !== '') {
				node.text = node.text.slice(0, -trail.length)
				next.text = `${trail}${next.text ?? ''}`
			}
		}
		const previous = out[i - 1]
		if (
			(node.marks?.length ?? 0) > 0 &&
			previous?.type === 'text' &&
			(previous.marks?.length ?? 0) === 0
		) {
			const lead = /^\s+/.exec(node.text)?.[0]
			if (lead && node.text.trim() !== '') {
				node.text = node.text.slice(lead.length)
				previous.text = `${previous.text ?? ''}${lead}`
			}
		}
	}
	const first = out[0]
	if (first?.type === 'text' && first.text) first.text = first.text.replace(/^\s+/, '')
	const last = out.at(-1)
	if (last?.type === 'text' && last.text) last.text = last.text.replace(/\s+$/, '')
	return out.filter((n) => n.type !== 'text' || (n.text ?? '') !== '')
}

/** The section an internal destination points at: on its page, the heading nearest to
 *  the destination's y at or just below it (a destination names the top of its target);
 *  without a y, the first heading on the page; failing that, the last section begun
 *  before the page. */
function sectionAt(g: Grammar, page: number, y: number | null): string | null {
	const onPage = g.headings.filter((h) => h.page === page)
	if (onPage.length === 0) {
		const before = g.headings
			.filter((h) => h.page < page)
			.sort((a, b) => b.page - a.page || a.y - b.y)[0]
		return before?.address ?? null
	}
	if (y === null) return [...onPage].sort((a, b) => b.y - a.y)[0]?.address ?? null
	const below = onPage.filter((h) => h.y <= y + 20).sort((a, b) => b.y - a.y)
	return (
		(below[0] ?? [...onPage].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0])?.address ??
		null
	)
}

/** The section an internal link lands on: by bookmark from a Word source, by page and
 *  height from a PDF. */
function linkTarget(
	g: Grammar,
	link: { page: number; y: number | null } | { anchor: string },
): string | null {
	return 'anchor' in link ? (g.anchors.get(link.anchor) ?? null) : sectionAt(g, link.page, link.y)
}

const isInstructionRun = (r: TextRun, g: Grammar) =>
	r.text.trim() === '' || g.instruction.has(r.colour)

/** An author's link note in a paragraph's text, however Word split it over runs. */
const NOTE_SPAN = /<\s*(?:hyperlink\b|https?:\/\/)[^>]*>/gi

/**
 * A paragraph that is an instruction to the template's developers (decision 176):
 *   - one Cancer Australia set in an instruction style, unless none of its words is in the
 *     instruction colour (the style misapplied to real content and set back to black: the
 *     eviQ Haematology Protocols entry, an example sentence);
 *   - one in any other style whose every word is in the instruction colour (most of the
 *     templates' instructions are set this way);
 *   - one decided so (leftovers.ts).
 * What says nothing of its own counts neither way: spaces, bare punctuation, a citation or
 * note marker, and an author's link note ("<hyperlink to be added>", set in the link
 * colour inside a green instruction). Inside the template's own instructions the colour
 * only demonstrates the convention, so nothing there is an instruction of its own.
 */
const isInstructionParagraph = (p: Paragraph, g: Grammar): boolean => {
	if (g.demonstration) return false
	const decided = p.paraId ? g.leftovers.paragraphs[p.paraId] : undefined
	if (decided?.role === 'instruction') return true
	if (decided?.role === 'content') return false
	const text = p.runs.map((r) => r.text).join('')
	const notes = [...text.matchAll(NOTE_SPAN)].map((m) => [m.index, m.index + m[0].length])
	let at = 0
	const words = p.runs.filter((r) => {
		// The run's visible characters, without the spaces around them.
		const start = at + (r.text.length - r.text.trimStart().length)
		const end = at + r.text.trimEnd().length
		at += r.text.length
		const inNote = notes.some(([from, to]) => start >= (from ?? 0) && end <= (to ?? 0))
		return (
			r.text.trim() !== '' &&
			!inNote &&
			!/^[\s.,;:!?()[\]<>–—-]+$/.test(r.text) &&
			r.footnote === null &&
			r.endnote === null
		)
	})
	if (words.length === 0) return false
	const coloured = words.filter((r) => isInstructionRun(r, g)).length
	return p.style !== undefined && INSTRUCTION_STYLES.has(p.style)
		? coloured > 0
		: coloured === words.length
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const paragraphNode = (
	p: Paragraph,
	g: Grammar,
	options: { markInstruction?: boolean } = {},
): JsonNode | null => {
	const instruction = isInstructionParagraph(p, g)
	const content = inlineOf(p.runs, g, {
		instructionAsMark: options.markInstruction || !instruction,
		allInstruction: options.markInstruction === true && instruction,
	})
	// An empty Word paragraph the reader keeps holds a bookmark: where a link lands. It
	// stays a paragraph, as Word has it.
	const bookmarked = g.word && p.runs.length === 0 && (p.anchors?.length ?? 0) > 0
	if (content.length === 0 && !bookmarked) return null
	const attrs = {
		...(p.align === 'left' ? {} : { textAlign: p.align }),
		...sourceAttr([p.paraId]),
	}
	if (content.length === 0) return { type: 'paragraph', attrs }
	return Object.keys(attrs).length > 0
		? { type: 'paragraph', attrs, content }
		: { type: 'paragraph', content }
}

/** A block's provenance (decision 175): `{ source }` naming the Word paragraphs and rows it
 *  was read from by Word's own ids, or nothing where Word gave none (a PDF source). */
function sourceAttr(ids: readonly (string | undefined)[]): { source?: string } {
	const known = [...new Set(ids.filter((id): id is string => typeof id === 'string'))]
	return known.length > 0 ? { source: known.join(' ') } : {}
}

const IDENTIFIED = new Set<string>(BLOCK_NODE_NAMES)

/** A body's textblocks with the ids they were minted and their words, and whether each is
 *  its drafters' own: what a link to a topic in the section lands on (P-5). */
function textblocksOf(
	body: JsonNode,
	own: (node: JsonNode) => boolean,
): NonNullable<TargetSection['blocks']> {
	const out: { id: string; words: string; own: boolean }[] = []
	const words = (node: JsonNode): string =>
		node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(words).join('')
	const visit = (node: JsonNode) => {
		const id = node.attrs?.blockId
		if (typeof id === 'string' && (node.content ?? []).some((c) => c.type === 'text')) {
			out.push({ id, words: words(node), own: own(node) })
			return
		}
		for (const child of node.content ?? []) visit(child)
	}
	visit(body)
	return out
}

/**
 * Every block of a seeded body its identity (F-1, decision 175): an opaque id, the same on
 * every run over the same file because it is made from stable inputs only, the section's
 * key and the block's place in the section. It means nothing and nothing reads anything
 * from it. Where a block came from is its `source`, kept apart; a later template issue is
 * matched to these blocks by that (T-3), so a matched block keeps its id.
 */
export function mintBlockIds(
	body: JsonNode,
	mint: (place: number) => string,
	options: {
		/** Only blocks without an id: those a repair made after the ids were minted (an
		 *  empty paragraph where only instructions stood), leaving every other id, and the
		 *  notes anchored to them, as they are. */
		onlyMissing?: boolean
	} = {},
): JsonNode {
	let place = 0
	const visit = (node: JsonNode): JsonNode => {
		const has = typeof node.attrs?.blockId === 'string'
		const own = IDENTIFIED.has(node.type) && !(options.onlyMissing && has) ? mint(++place) : null
		const content = node.content?.map(visit)
		const out: JsonNode = own ? { ...node, attrs: { ...node.attrs, blockId: own } } : { ...node }
		if (content) out.content = content
		return out
	}
	return visit(body)
}

function listNode(list: List, g: Grammar): JsonNode[] {
	// ProseKit's flat list: each item is a `list` node; a nested list is a child node.
	const nodes: JsonNode[] = []
	// A list wholly in the instruction colour folds into guidance outside; inside a mixed
	// list an item wholly in it keeps the colour as a mark, so a purple tick row stays a
	// tick row (the page prints the prompt as one of the rows).
	const whollyInstruction = list.items.every((i) =>
		allParagraphs(i.blocks).every((p) => isInstructionParagraph(p, g)),
	)
	const leadId = (item: List['items'][number]): string | undefined => {
		const first = item.blocks[0]
		return first?.kind === 'paragraph' ? first.paraId : undefined
	}
	// Items the corrections nest under a check item (leftovers.ts `nested`): Word has them as
	// the same list's items at the same level, indented by hand.
	const under = new Map<number, number>() // item index → the index of the item it nests under
	for (const [index, item] of list.items.entries()) {
		const id = leadId(item)
		const nesting = id ? g.leftovers.nested[id] : undefined
		if (!nesting) continue
		nesting.items.forEach((want, k) => {
			const follower = list.items[index + 1 + k]
			if (!follower || leadId(follower) !== want)
				throw new Error(
					`the items nested under ${id} (leftovers.ts) no longer follow it: expected ${want} at item ${index + 1 + k}, found ${follower ? leadId(follower) : 'none'}; read the file again`,
				)
			under.set(index + 1 + k, index)
		})
	}
	const byIndex = new Map<number, JsonNode>()
	for (const [index, item] of list.items.entries()) {
		const kind =
			item.marker === 'check' || item.marker === 'cross'
				? 'check'
				: item.marker === 'number'
					? 'ordered'
					: 'bullet'
		const content: JsonNode[] = []
		let first = true
		for (const b of item.blocks) {
			if (first && b.kind === 'paragraph') {
				const p = paragraphNode(b, g, { markInstruction: !whollyInstruction })
				if (p) content.push(p)
				first = false
				continue
			}
			first = false
			content.push(...blockNodes([b], g))
		}
		if (content.length === 0) continue
		if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' })
		if (kind === 'check') g.stats.checkItems++
		// A cross-marked row ("Do not …") is a check item that says what not to do.
		const attrs: NonNullable<JsonNode['attrs']> =
			kind === 'check'
				? item.marker === 'cross'
					? { kind, pointOfCare: false, negated: true }
					: { kind, pointOfCare: false }
				: { kind }
		const node: JsonNode = { type: 'list', attrs, content }
		byIndex.set(index, node)
		const parentIndex = under.get(index)
		const parent = parentIndex === undefined ? undefined : byIndex.get(parentIndex)
		if (parent) parent.content = [...(parent.content ?? []), node]
		else nodes.push(node)
	}
	return nodes
}

/** Consecutive instruction paragraphs and instruction-only lists fold into one guidance node. */
function foldGuidance(nodes: { node: JsonNode; instruction: boolean }[], g: Grammar): JsonNode[] {
	const out: JsonNode[] = []
	for (const { node, instruction } of nodes) {
		const last = out.at(-1)
		if (instruction) {
			if (last?.type === 'guidance') last.content?.push(node)
			else {
				g.stats.guidance++
				out.push({ type: 'guidance', content: [node] })
			}
		} else out.push(node)
	}
	return out
}

/** A box's heading row: an icon row or a band. Every box begins with one. */
const isHeadingRow = (row: ClassifiedRow): boolean =>
	row.icon !== null || row.kind === 'band' || row.kind === 'icon-band'

/** Every box begins with a heading row, so a table that begins without one — an "Or", a
 *  statement, guidance, check items — directly after a box continues that box: Word saved
 *  the rows as a table of their own, butted against the first. */
function joinButtedTables(blocks: Block[], g: Grammar): Block[] {
	const out: Block[] = []
	for (const b of blocks) {
		const last = out.at(-1)
		if (b.kind === 'table' && last?.kind === 'table') {
			const first = b.rows[0] ? classifyRow(b.rows[0], g, { collapseEmpty: true }) : null
			const lastRows = last.rows.map((r) => classifyRow(r, g, { collapseEmpty: true }))
			const lastIsBox = lastRows.some(isHeadingRow) && !lastRows.every((r) => r.kind === 'columns')
			// A real table (every row in columns) stands on its own, heading row or not.
			const realTable = b.rows.every(
				(r) => classifyRow(r, g, { collapseEmpty: false }).kind === 'columns',
			)
			if (first && !isHeadingRow(first) && lastIsBox && !realTable) {
				out[out.length - 1] = { ...last, rows: [...last.rows, ...b.rows] }
				continue
			}
		}
		out.push(b)
	}
	return out
}

function blockNodes(
	blocks: Block[],
	g: Grammar,
	options: { keepIcons?: boolean } = {},
): JsonNode[] {
	const staged: { node: JsonNode; instruction: boolean }[] = []
	const joined = joinButtedTables(blocks, g)
	for (let i = 0; i < joined.length; i++) {
		const b = joined[i]
		if (!b) continue
		switch (b.kind) {
			case 'paragraph': {
				const node = paragraphNode(b, g)
				if (node) staged.push({ node, instruction: isInstructionParagraph(b, g) })
				break
			}
			case 'list': {
				const everyInstruction = b.items.every((i) =>
					allParagraphs(i.blocks).every((p) => isInstructionParagraph(p, g)),
				)
				for (const node of listNode(b, g)) staged.push({ node, instruction: everyInstruction })
				break
			}
			case 'table':
				for (const node of tableNodes(b, g)) staged.push({ node, instruction: false })
				break
			case 'figure': {
				// Figures the source drew on one line are one row. Band icons are the box's
				// own (consumed as its `icon`); in a real table an icon is a picture in a
				// cell and stays.
				const row: Figure[] = [b]
				while (i + 1 < joined.length) {
					const next = joined[i + 1]
					if (next?.kind !== 'figure' || !sameLine(b, next)) break
					row.push(next)
					i++
				}
				// A Windows metafile (the endorsers' logo) is kept: the page shows the SVG
				// extraction drew from it, the export the metafile itself (templates.ts).
				const images = row
					.filter((figure) => options.keepIcons || !isIcon(figure))
					.flatMap((figure): JsonNode[] => {
						const src = g.figureSrc(figure)
						if (!src) return []
						g.stats.figures++
						return [{ type: 'image', attrs: { src, alt: figure.alt } }]
					})
				const [first] = images
				if (!first) break
				// The paragraph the figures were all of (decision 175).
				const source = sourceAttr([row[0]?.paraId])
				staged.push({
					node:
						images.length === 1
							? { ...first, attrs: { ...first.attrs, ...source } }
							: { type: 'figureRow', ...(source.source ? { attrs: source } : {}), content: images },
					instruction: false,
				})
				break
			}
		}
	}
	return foldGuidance(staged, g)
}

// ---------------------------------------------------------------------------
// Tables: boxes and real tables
// ---------------------------------------------------------------------------

type RowKind = 'icon-band' | 'band' | 'instruction' | 'or' | 'content' | 'columns'

interface ClassifiedRow {
	row: TableRow
	kind: RowKind
	icon: (typeof ICONS)[number] | null
	/** The cells that carry content (icon-only cells removed). */
	cells: TableCell[]
	/** An instruction row that opens a numbered alternative ("Option 2: Use the copy below
	 *  if …"): the October templates' way of writing an "Or". */
	option?: number
}

/** "Option 2:", "Option 3 –": the number of the alternative an instruction row opens. */
const OPTION_ROW = /^\s*Option\s+(\d+)\b/i

/** Icons that head a box with its title ("Find out more", "See also", a checklist), unlike
 *  the pen (whose row is guidance) and the stopwatch (whose rows are care points). */
const TITLED_ICONS = new Set(['resources', 'seeAlso', 'actions', 'communication', 'considerations'])

const cellText = (cell: TableCell) =>
	plainText(allParagraphs(cell.blocks).flatMap((p) => p.runs)).trim()
const cellFigures = (cell: TableCell): Figure[] =>
	cell.blocks.flatMap((b) => (b.kind === 'figure' ? [b] : []))
const cellIsIconOnly = (cell: TableCell) =>
	cellText(cell) === '' && cellFigures(cell).length > 0 && cellFigures(cell).every(isIcon)
/** A cell printed dark with light text: how a solid tile looks (`calloutAttrs`, presentation
 *  only), and, from a PDF, which has no styles, a band. */
const cellPrintedDark = (cell: TableCell): boolean => {
	const paragraphs = allParagraphs(cell.blocks)
	if (paragraphs.length === 0 || cell.background === null) return false
	const runs = paragraphs.flatMap((p) => p.runs).filter((r) => r.text.trim() !== '')
	return (
		luminance(cell.background) < 0.45 &&
		runs.length > 0 &&
		runs.every((r) => luminance(r.colour) > 0.8)
	)
}

/** A paragraph with words in it. */
const worded = (cell: TableCell): Paragraph[] =>
	allParagraphs(cell.blocks).filter((p) => plainText(p.runs).trim() !== '')

/** A role Cancer Australia's style gives a cell's every paragraph, or one decided so. */
const cellStyled = (
	cell: TableCell,
	g: Grammar,
	styles: ReadonlySet<string>,
	role: string,
): boolean => {
	const paragraphs = worded(cell)
	return (
		paragraphs.length > 0 &&
		paragraphs.every(
			(p) =>
				(p.style !== undefined && styles.has(p.style)) ||
				(p.paraId !== undefined && g.leftovers.paragraphs[p.paraId]?.role === role),
		)
	)
}

/** A box's title band (decision 176): from Word, a cell set in a band style; from a PDF, a
 *  cell printed dark with light text. */
const cellIsBand = (cell: TableCell, g: Grammar): boolean =>
	g.word ? cellStyled(cell, g, BAND_STYLES, 'band') : cellPrintedDark(cell)

const cellIsEmpty = (cell: TableCell) => cellText(cell) === '' && cellFigures(cell).length === 0

/** In a box, an empty cell is the continuation of a cell merged from the row above (the
 *  icon cell beside a stack of statements) and is not a column of its own; in a real table
 *  an empty cell is a cell, so it is kept. */
function classifyRow(
	row: TableRow,
	g: Grammar,
	options: { collapseEmpty: boolean },
): ClassifiedRow {
	const cells = row.cells.filter(
		(c) => !cellIsIconOnly(c) && !(options.collapseEmpty && cellIsEmpty(c)),
	)
	const icons = row.cells
		.flatMap(cellFigures)
		.filter(isIcon)
		.map(iconOf)
		.filter((i): i is (typeof ICONS)[number] => i !== null)
	const icon = icons[0] ?? null
	if (cells.length === 0) return { row, kind: 'icon-band', icon, cells }
	if (cells.length >= 2) return { row, kind: 'columns', icon, cells }
	const only = cells[0]
	if (!only) return { row, kind: 'content', icon, cells }
	const paragraphs = allParagraphs(only.blocks)
	const textOnly = cellText(only)
	if (/^or$/i.test(textOnly)) return { row, kind: 'or', icon, cells }
	if (cellIsBand(only, g)) return { row, kind: icon ? 'icon-band' : 'band', icon, cells }
	if (
		paragraphs.length > 0 &&
		paragraphs.every((p) => isInstructionParagraph(p, g)) &&
		!only.blocks.some((b) => b.kind === 'list' && b.items.some((i) => i.marker === 'check'))
	) {
		const option = Number(OPTION_ROW.exec(textOnly)?.[1] ?? 0)
		return { row, kind: 'instruction', icon, cells, ...(option > 0 ? { option } : {}) }
	}
	// A box's title beside its icon ("Find out more", "See also"): from Word, the one
	// paragraph in the icon's row; from a PDF, a short light-printed line without a stop.
	const titleBesideIcon = g.word
		? only.blocks.length === 1 && paragraphs.length === 1
		: only.background !== null &&
			only.blocks.length === 1 &&
			paragraphs.length === 1 &&
			textOnly.split(/\s+/).length <= 6 &&
			!/[.!?]$/.test(textOnly)
	if (icon && TITLED_ICONS.has(icon.kind) && titleBesideIcon)
		return { row, kind: 'icon-band', icon, cells }
	return { row, kind: 'content', icon, cells }
}

const bannerNode = (cell: TableCell, g: Grammar): JsonNode => {
	const paragraphs = allParagraphs(cell.blocks)
	const source = sourceAttr(paragraphs.map((p) => p.paraId))
	return {
		type: 'banner',
		...(source.source ? { attrs: source } : {}),
		content: inlineOf(
			paragraphs.flatMap((p) => p.runs),
			g,
			{ instructionAsMark: false },
		),
	}
}

/** A real table: rows of several columns; shaded or TH label cells are header cells. */
/** `cells` picks the cells a row contributes: a box's column rows leave the band icons
 *  out (`r.cells`), a real table keeps every cell and its figures (`r.row.cells`). */
function tableNode(rows: ClassifiedRow[], g: Grammar, mode: 'box' | 'real' = 'box'): JsonNode {
	g.stats.tables++
	const source = sourceAttr(rows.map((r) => r.row.paraId))
	return {
		type: 'table',
		...(source.source ? { attrs: source } : {}),
		content: rows.map((r) => ({
			type: 'tableRow',
			// The Word row it was read from (decision 175).
			...(r.row.paraId ? { attrs: { source: r.row.paraId } } : {}),
			content: (mode === 'real' ? r.row.cells : r.cells).map((cell) => {
				const blocks = blockNodes(
					mode === 'real'
						? cell.blocks
						: cell.blocks.filter((b) => !(b.kind === 'figure' && isIcon(b))),
					g,
					{ keepIcons: mode === 'real' },
				)
				// A header cell (decision 176): from Word, one set in Table col head (Word's table
				// look marks a first row and column on every table, so it says nothing); from a
				// PDF, a shaded cell its structure tags as a header.
				const header = g.word
					? cellStyled(cell, g, new Set([HEADER_STYLE]), 'header')
					: cell.header && cell.background !== null && luminance(cell.background) < 0.97
				const background = cell.background ? familyOf(cell.background) : null
				// A cell that holds only the template's prompt (a key table's right-hand cell)
				// gets a line to write on after it: in a pathway the prompt leaves for the
				// margin, and without the line the cell has no place for the caret and no
				// height of its own.
				const promptOnly = blocks.length > 0 && blocks.every((b) => b.type === 'guidance')
				// The width Word sets the cell at, as the editor keeps a column's (px at 96 dpi, a
				// twentieth of a point each fifteenth of a pixel), shared by the columns it spans.
				const colwidth =
					g.word && cell.width
						? Array.from({ length: cell.colSpan }, () =>
								Math.round((cell.width ?? 0) / 15 / cell.colSpan),
							)
						: null
				return {
					type: header ? 'tableHeaderCell' : 'tableCell',
					attrs: {
						colspan: cell.colSpan,
						rowspan: cell.rowSpan,
						...(colwidth ? { colwidth } : {}),
						...(background ? { background } : {}),
						// Text Word turns on its side in the cell.
						...(g.word && cell.direction ? { textDirection: cell.direction } : {}),
					},
					content: blocks.length === 0 || promptOnly ? [...blocks, { type: 'paragraph' }] : blocks,
				}
			}),
		})),
	}
}

/** A sub-heading inside a box ("For people who may be at risk due to inherited factors",
 *  "Guidelines and frameworks"): a sub-band. Word's styles do not mark them (the October
 *  templates set them in five styles), so this is one of the three places a formatting
 *  rule is used (decision 176): a row of the box holding only one paragraph, all of it
 *  bold and unlinked, on a fill of its own among the box's rows. */
const isGroupHeader = (r: ClassifiedRow, rows: ClassifiedRow[], g: Grammar): boolean => {
	const cell = r.cells[0]
	if (!cell || r.kind !== 'content' || cell.background === null) return false
	// Under any heading row — a band, or an icon row (a Find out more box's grey
	// "Guidelines and frameworks" rows are its group headers).
	if (!rows.some(isHeadingRow)) return false
	// Its shade is its own: a box whose every content row is shaded (a Find out more box
	// filled pale blue) has no header among them.
	const contentRows = rows.filter((x) => x.kind === 'content' && x.cells.length === 1)
	if (contentRows.every((x) => x.cells[0]?.background === cell.background)) return false
	const paragraphs = cell.blocks.filter((b): b is Paragraph => b.kind === 'paragraph')
	if (paragraphs.length !== 1 || cell.blocks.length !== 1) return false
	const runs = paragraphs[0]?.runs ?? []
	const text = plainText(runs).trim()
	// A row with an address, linked or in an author's note ("Malnutrition screening tool
	// <hyperlink https://…>"), is an entry, never a group's name.
	if (runs.some((r) => r.link) || HYPERLINK_NOTE.test(text)) return false
	if (!g.word) return text.split(/\s+/).length <= 14 && !/[.!?]$/.test(text)
	const words = runs.filter(
		(r) => r.text.trim() !== '' && r.footnote === null && r.endnote === null,
	)
	return words.length > 0 && words.every((r) => r.bold)
}

/** Find out more / See also entries (decision 64): a paragraph's leading bold or linked
 *  text is the title, its first link the url (a section reference as `#address`, a
 *  printed "<hyperlink to be added>" as none), the rest the description. */
const linkUrl = (g: Grammar, run: TextRun): string | null => {
	if (!run.link) return null
	if ('url' in run.link) return run.link.url
	const address = linkTarget(g, run.link)
	return address ? `#${address}` : ''
}

/** A printed "<hyperlink …>" — or a bare "<https://…>" — is the author's note of a link
 *  to add (or the link's own address again); the resource's url carries what it says. */
const HYPERLINK_NOTE = /<\s*(?:hyperlink\b|https?:\/\/)/i
const isHyperlinkNote = (run: TextRun): boolean => HYPERLINK_NOTE.test(run.text)

/** The address inside a hyperlink note: a link Word set inside it ("<hyperlink:" ·
 *  "www.petermac.org/…" linked · ">"), else one typed as plain text. */
const urlInNotes = (paragraphs: Paragraph[]): string | null => {
	let inNote = false
	for (const r of paragraphs.flatMap((p) => p.runs)) {
		const open = r.text.search(/<\s*(?:hyperlink\b|https?:\/\/)/i)
		if (open >= 0) inNote = true
		if (inNote && r.link && 'url' in r.link) return r.link.url
		if (inNote && r.text.indexOf('>', Math.max(open, 0)) >= 0) inNote = false
	}
	const text = plainText(paragraphs.flatMap((p) => p.runs))
	const match = text.match(/<\s*(?:hyperlink\b[^>]*?)?(https?:\/\/[^\s>]+)/i)
	return match?.[1] ?? null
}

const nodeText = (node: JsonNode): string =>
	node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(nodeText).join('')

/** The runs without their hyperlink notes, which Word splits over several runs when the
 *  address inside is itself a link: "<hyperlink:", " ", "https://…", ">". */
function withoutHyperlinkNotes(source: TextRun[]): TextRun[] {
	// The note's opening bracket may end the run before it ("…referral <" | "hyperlink
	// <https://…>"): it belongs with the word it opens.
	const runs = source.map((r) => ({ ...r }))
	for (const [i, run] of runs.entries()) {
		const next = runs[i + 1]
		if (next && /<\s*$/.test(run.text) && /^\s*(?:hyperlink\b|https?:\/\/)/i.test(next.text)) {
			run.text = run.text.replace(/<\s*$/, '')
			next.text = `<${next.text.trimStart()}`
		}
	}
	const out: TextRun[] = []
	for (let i = 0; i < runs.length; i++) {
		const run = runs[i]
		if (!run) continue
		const open = run.text.search(HYPERLINK_NOTE)
		if (open < 0) {
			out.push(run)
			continue
		}
		const before = run.text.slice(0, open).trimEnd()
		if (before !== '') out.push({ ...run, text: before })
		let closer = run
		let from = open
		while (!closer.text.includes('>', from)) {
			const next = runs[++i]
			if (!next) return out
			closer = next
			from = 0
		}
		const after = closer.text.slice(closer.text.indexOf('>', from) + 1)
		if (after.trim() !== '') out.push({ ...closer, text: after })
	}
	return out
}

/** Whether a paragraph opens a resource entry: it leads with bold or linked text (a
 *  title). Anything else continues the entry before it. A paragraph led by a prompt to the
 *  developer ("<Delete this point if Section 1.1.3 is deleted> For information about …")
 *  is not led by a title, however Word set the prompt's first character. */
const opensResource = (p: Paragraph, g: Grammar): boolean => {
	const first = p.runs.find((r) => r.text.trim() !== '')
	return (
		first !== undefined &&
		(first.bold || first.link !== null) &&
		!isHyperlinkNote(first) &&
		!g.instruction.has(first.colour)
	)
}

/** A row that is one short plain line and not a lead-in ("Resources for practical and
 *  social support", set without its link) is an entry with no address. */
const isBareTitleRow = (blocks: Block[]): boolean => {
	const [only, ...rest] = blocks.filter(
		(b) => b.kind !== 'paragraph' || plainText(b.runs).trim() !== '',
	)
	if (!only || rest.length > 0 || only.kind !== 'paragraph') return false
	const text = plainText(withoutHyperlinkNotes(only.runs)).trim()
	return text !== '' && text.split(/\s+/).length <= 12 && !/[:.]$/.test(text)
}

/** An entry left without an address whose note was "<hyperlink to be added>" is
 *  remembered: the seed's resolver gives it the address its title names (hyperlinks.ts). */
function noteResource(node: JsonNode, paragraphs: Paragraph[], g: Grammar): JsonNode {
	// The entry's provenance, set on the node itself: the resolver knows it by identity.
	node.attrs = { ...node.attrs, ...sourceAttr(paragraphs.map((p) => p.paraId)) }
	// An address decided for the entry, where the one typed is broken (leftovers.ts).
	const lead = paragraphs[0]?.paraId
	const decided = lead !== undefined ? g.leftovers.urls[lead] : undefined
	if (decided) node.attrs = { ...node.attrs, url: decided.url }
	if (node.attrs?.url === '' && hasHyperlinkNote(plainText(paragraphs.flatMap((p) => p.runs))))
		g.notedResources.add(node)
	return node
}

/** The runs split so that one ends exactly where a decided title does (leftovers.ts), and
 *  the index of the first run after it. A title that is not there is a stale decision. */
function splitAtTitle(runs: TextRun[], title: string): { runs: TextRun[]; end: number } {
	const at = plainText(runs).indexOf(title)
	if (at < 0) throw new Error(`decided resource title not found: "${title}"`)
	const stop = at + title.length
	const out: TextRun[] = []
	let end = -1
	let seen = 0
	for (const r of runs) {
		const from = seen
		seen += r.text.length
		if (end < 0 && seen > stop && from < stop) {
			out.push(
				{ ...r, text: r.text.slice(0, stop - from) },
				{ ...r, text: r.text.slice(stop - from) },
			)
			end = out.length - 1
			continue
		}
		out.push(r)
		if (end < 0 && seen === stop) end = out.length
	}
	return { runs: out, end }
}

function resourceNode(paragraphs: Paragraph[], g: Grammar): JsonNode {
	const [lead, ...more] = paragraphs
	const decided = lead?.paraId !== undefined ? g.leftovers.titles[lead.paraId] : undefined
	const split = decided
		? splitAtTitle(
				(lead?.runs ?? []).filter(
					(r) => r.text !== '' || r.footnote !== null || r.endnote !== null,
				),
				decided.title,
			)
		: null
	const runs =
		split?.runs ??
		(lead?.runs ?? []).filter((r) => r.text !== '' || r.footnote !== null || r.endnote !== null)
	// Title = the leading run(s) that are bold or linked, stopping at a placeholder or
	// instruction token or a hyperlink note. A highlighted run that keeps the title's
	// bold or link ("Guide to Best Cancer Care for people with [cancer type]") is part of
	// the title.
	const isToken = (r: TextRun) =>
		(r.background !== null && !(r.bold || r.link !== null)) ||
		g.instruction.has(r.colour) ||
		ANGLE_TOKEN.test(r.text.trim()) ||
		isHyperlinkNote(r)
	let titleEnd = 0
	while (titleEnd < runs.length && runs[titleEnd]?.text.trim() === '') titleEnd++
	const titleStart = titleEnd
	const titled = (run: TextRun | undefined) =>
		run !== undefined && (run.bold || run.link !== null) && !isToken(run)
	while (titleEnd < runs.length) {
		const run = runs[titleEnd]
		// A space carries no weight: a plain space between two bold runs is inside the title
		// ("Australian Commission on Safety and Quality in Healthcare" · " " · "National
		// Clinical Trials Governance Framework and user guide").
		if (run?.text.trim() === '' && !titled(run)) {
			let next = titleEnd + 1
			while (runs[next]?.text.trim() === '') next++
			if (!titled(runs[next])) break
			titleEnd = next
			continue
		}
		if (!titled(run)) break
		titleEnd++
	}
	if (split) titleEnd = split.end
	// The entry's address is its title's own link, else the address its note names (decision
	// 187): a link Word set in its words ("… through the website www.myagedcare.gov.au") stays
	// on those words, and the title is not made a link Word did not make it. An entry left
	// with no address keeps any note that is not the template's "<hyperlink to be added>"
	// (which the seed resolves, decision 178): "<hyperlink to resource section>" says nothing
	// the CMS can act on, and stays as its drafters typed it.
	const titleUrl =
		runs
			.slice(titleStart, titleEnd)
			.map((r) => linkUrl(g, r))
			.find((u): u is string => u !== null) ?? null
	const entryUrl = titleUrl ?? urlInNotes(paragraphs) ?? ''
	const notes = plainText(paragraphs.flatMap((p) => p.runs)).match(/<\s*hyperlink\b[^>]*>?/gi) ?? []
	// An address the correction list decides for the entry is its address too (leftovers.ts).
	const decidedUrl = lead?.paraId !== undefined ? g.leftovers.urls[lead.paraId] : undefined
	const keepNotes = entryUrl === '' && !decidedUrl && notes.some((n) => !hasHyperlinkNote(n))
	const noteless = (list: TextRun[]) => (keepNotes ? list : withoutHyperlinkNotes(list))
	// A row set without bold or link ("Resources for practical and social support") is
	// titled by its whole line, less any note.
	if (titleEnd === titleStart) {
		const plain = withoutHyperlinkNotes(runs).filter((r) => !isToken(r))
		titleEnd = runs.length
		const ownTitle = plainText(plain).trim()
		const title = ownTitle.replace(/\s+/g, ' ')
		// A note the entry keeps follows its title, as typed.
		const line = plainText(runs)
		const at = line.indexOf(ownTitle)
		const afterTitle = keepNotes && at >= 0 ? line.slice(at + ownTitle.length).trimEnd() : ''
		const description: JsonNode[] = []
		for (const p of more) {
			const content = inlineOf(noteless(p.runs), g, { instructionAsMark: true })
			if (content.length > 0)
				description.push({ type: 'paragraph', attrs: sourceAttr([p.paraId]), content })
		}
		return noteResource(
			{
				type: 'resource',
				attrs: { title, url: entryUrl, ...(afterTitle !== '' ? { afterTitle } : {}) },
				content: description,
			},
			paragraphs,
			g,
		)
	}
	const rawTitle = plainText(runs.slice(0, titleEnd))
	const title = rawTitle.replace(/\s+/g, ' ').trim()
	const rest = runs.slice(titleEnd)
	const kept: JsonNode[] = []
	// What Word set between the title and its words, kept exactly (decision 187): the
	// punctuation and space its words open with (": ", " – ", " "); where nothing follows in
	// the title's paragraph, the title's own stop ("Surgery."). The title's own edge spaces,
	// set in its own runs, are trimmed with it (decision 45, leftovers.ts).
	const tail = inlineOf(noteless(rest), g, { instructionAsMark: true })
	const opening = tail.findIndex((n) => n.type !== 'text')
	const leadingText = (opening < 0 ? tail : tail.slice(0, opening)).map(nodeText).join('')
	const afterTitle = /^[\s.,;:–—-]*/.exec(leadingText)?.[0] ?? ''
	const words = withoutLeading(tail, afterTitle.length)
	if (words.length > 0) kept.push({ type: 'paragraph', content: words })
	for (const p of more) {
		const content = inlineOf(noteless(p.runs), g, { instructionAsMark: true })
		if (content.length > 0) kept.push({ type: 'paragraph', attrs: sourceAttr([p.paraId]), content })
	}
	return noteResource(
		{
			type: 'resource',
			attrs: { title, url: entryUrl, ...(afterTitle !== '' ? { afterTitle } : {}) },
			content: kept,
		},
		paragraphs,
		g,
	)
}

/** Inline content less its first `count` characters, which open its text. */
function withoutLeading(content: JsonNode[], count: number): JsonNode[] {
	let left = count
	const out: JsonNode[] = []
	for (const node of content) {
		if (left > 0 && node.type === 'text') {
			const text = node.text ?? ''
			if (text.length <= left) {
				left -= text.length
				continue
			}
			out.push({ ...node, text: text.slice(left) })
			left = 0
			continue
		}
		left = 0
		out.push(node)
	}
	return out
}

function boxContent(rows: ClassifiedRow[], g: Grammar, kind: string = 'plain'): JsonNode[] {
	const out: JsonNode[] = []
	let columns: ClassifiedRow[] = []
	const flushColumns = () => {
		if (columns.length > 0) {
			const rows = columns.map((r) => r.row)
			// Column rows in a box: an icon list by structure; tiles where decided (from Word)
			// or drawn so (from a PDF); otherwise a table.
			const tiled = g.word
				? layoutOf(rows, g) === 'tiles'
					? decidedLayout(tileColumns(rows, g, true), rows)
					: null
				: tileColumns(rows, g)
			out.push(...(iconRowsList(rows, g) ?? tiled ?? [tableNode(columns, g)]))
		}
		columns = []
	}
	// Resource entries: a title paragraph and the plain paragraphs that follow it, which
	// may sit in the next row when the box broke over a page.
	let entry: Paragraph[] | null = null
	const flushEntry = () => {
		if (entry) {
			g.stats.resources++
			out.push(resourceNode(entry, g))
		}
		entry = null
	}
	for (const r of rows) {
		if (r.kind === 'columns') {
			flushEntry()
			columns.push(r)
			continue
		}
		flushColumns()
		const cell = r.cells[0]
		if (!cell) continue
		if (r.kind === 'band' || r.kind === 'icon-band') {
			flushEntry()
			out.push(bannerNode(cell, g))
			continue
		}
		if (isGroupHeader(r, rows, g)) {
			flushEntry()
			const banner = bannerNode(cell, g)
			out.push({ ...banner, attrs: { ...banner.attrs, tone: 'sub' } })
			continue
		}
		// The box's heading row ("Find out more" beside its icon) is a title, not an entry.
		if ((kind === 'resources' || kind === 'seeAlso') && r.kind === 'content' && r.icon === null) {
			// Every row starts afresh (a link-less title row is an entry, a lead-in line is
			// a paragraph); within a row, plain paragraphs after a title continue it.
			flushEntry()
			for (const b of cell.blocks) {
				if (b.kind === 'list') {
					// Entries set as a bulleted list (the regional trial networks): an item
					// that leads with a title is an entry like any other row. A list nested in
					// an entry's item (the WHO ICOPE guidelines' two documents) is read the same
					// way, its entries after the one they sit under: none of its words is lost.
					const listEntries = (list: typeof b) => {
						for (const item of list.items) {
							const paragraphs = item.blocks.filter((x): x is Paragraph => x.kind === 'paragraph')
							const lead = paragraphs[0]
							flushEntry()
							if (lead && opensResource(lead, g) && !isInstructionParagraph(lead, g)) {
								entry = paragraphs
								for (const nested of item.blocks)
									if (nested.kind === 'list') {
										flushEntry()
										listEntries(nested)
									}
							} else out.push(...blockNodes([{ ...list, items: [item] }], g))
						}
					}
					listEntries(b)
					flushEntry()
					continue
				}
				const prose =
					b.kind === 'paragraph' && !isInstructionParagraph(b, g) && plainText(b.runs).trim() !== ''
				if (prose && (opensResource(b, g) || isBareTitleRow(cell.blocks))) {
					flushEntry()
					entry = [b]
				} else if (prose && entry) entry.push(b)
				else {
					flushEntry()
					out.push(...blockNodes([b], g))
				}
			}
			continue
		}
		flushEntry()
		const nodes = blockNodes(cell.blocks, g)
		for (const node of nodes) {
			const last = out.at(-1)
			// A PDF only (the published editions' layout reader, which has no numbering to
			// read): a row without a check marker after a check row ending in a colon is that
			// row's nested content ("…including:" then "[insert cancer-specific symptoms]",
			// set as a row of its own after the page break). A Word file nests what its
			// numbering nests, and what the corrections nest (`nested`), nothing else.
			const opensNested =
				!g.word &&
				last?.type === 'list' &&
				last.attrs?.kind === 'check' &&
				/:$/.test(nodeText(last).trim()) &&
				(node.type === 'paragraph' || (node.type === 'list' && node.attrs?.kind !== 'check'))
			if (opensNested && last) last.content = [...(last.content ?? []), node]
			else out.push(node)
		}
	}
	flushEntry()
	flushColumns()
	return groupResources(out)
}

/** Consecutive resource entries become one `resourceList`. */
function groupResources(nodes: JsonNode[]): JsonNode[] {
	const out: JsonNode[] = []
	for (const node of nodes) {
		const last = out.at(-1)
		if (node.type === 'resource') {
			if (last?.type === 'resourceList') last.content = [...(last.content ?? []), node]
			else out.push({ type: 'resourceList', content: [node] })
		} else out.push(node)
	}
	return out
}

/** Rows split into alternatives: at an "Or" row (dropped), and at an instruction row that
 *  opens a second or later option ("Option 2: Use the copy below if …", kept as that
 *  alternative's guidance). "Option 1" stays with what comes before it. */
function splitAlternatives(rows: ClassifiedRow[]): ClassifiedRow[][] {
	const groups: ClassifiedRow[][] = [[]]
	for (const r of rows) {
		if (r.kind === 'or') {
			const group: ClassifiedRow[] = []
			separatorOf.set(group, r)
			groups.push(group)
		} else if ((r.option ?? 0) >= 2) groups.push([r])
		else groups.at(-1)?.push(r)
	}
	return groups.filter((gr) => gr.length > 0)
}

/** The "Or" row an alternative's rows follow, by the alternative's rows. */
const separatorOf = new WeakMap<ClassifiedRow[], ClassifiedRow>()

/** An "Or" row's provenance: the row and its paragraph, by Word's ids (decision 175). */
const separatorIds = (r: ClassifiedRow | undefined): (string | undefined)[] =>
	r ? [r.row.paraId, allParagraphs(r.cells[0]?.blocks ?? [])[0]?.paraId] : []

/** An alternative: the "Or" that sets it apart from the one before it is Cancer
 *  Australia's notation for the CMS's `variants`, not a block of its own, so its Word ids
 *  are the alternative's provenance. */
const variantNode = (
	content: JsonNode[],
	separator: (string | undefined)[],
	fill = true,
): JsonNode => {
	const source = sourceAttr(separator)
	return {
		type: 'variant',
		...(source.source ? { attrs: source } : {}),
		content: content.length > 0 || !fill ? content : [{ type: 'paragraph' }],
	}
}

function timeframeNodes(rows: ClassifiedRow[], g: Grammar): JsonNode[] {
	// Each stopwatch row: a care point (the bold lead paragraph) and its statement(s);
	// "Or" rows between statements make alternatives of one care point.
	const out: JsonNode[] = []
	let current: {
		carePoint: JsonNode[]
		/** The Word paragraph the care point was read from. */
		carePointSource?: string
		alternatives: JsonNode[][]
		/** The "Or" row before each alternative after the first, and its paragraph. */
		separators: (string | undefined)[][]
		/** The Word rows the care point was read from. */
		rows: (string | undefined)[]
	} | null = null
	const flush = () => {
		if (!current) return
		g.stats.timeframes++
		const separators = current.separators
		const statements: JsonNode[] =
			current.alternatives.length > 1
				? [
						{
							type: 'variants',
							content: current.alternatives.map((blocks, i) =>
								variantNode(blocks, separators[i - 1] ?? [], false),
							),
						},
					]
				: (current.alternatives[0] ?? [{ type: 'paragraph' }])
		if (current.alternatives.length > 1) g.stats.variants++
		const pointSource = sourceAttr([current.carePointSource])
		const carePoint: JsonNode =
			current.carePoint.length > 0
				? {
						type: 'carePoint',
						...(pointSource.source ? { attrs: pointSource } : {}),
						content: current.carePoint,
					}
				: { type: 'carePoint', ...(pointSource.source ? { attrs: pointSource } : {}) }
		const empty: JsonNode[] = [{ type: 'paragraph' }]
		const source = sourceAttr(current.rows)
		out.push({
			type: 'timeframe',
			...(source.source ? { attrs: source } : {}),
			content: [carePoint, ...(statements.length > 0 ? statements : empty)],
		})
		current = null
	}
	for (const r of rows) {
		if (r.kind === 'or') {
			current?.alternatives.push([])
			current?.separators.push(separatorIds(r))
			current?.rows.push(r.row.paraId)
			continue
		}
		const cell = r.cells[0]
		if (!cell) continue
		const paragraphs = cell.blocks.filter((b): b is Paragraph => b.kind === 'paragraph')
		const lead = paragraphs[0]
		// A care point (decision 176): from Word, the row's first paragraph set in Body, its
		// statements being set in Table text; from a PDF, a bold first paragraph.
		const isLead = g.word
			? lead?.style === 'Body'
			: lead?.runs.filter((x) => x.text.trim()).every((x) => x.bold)
		if (
			isLead &&
			(r.icon?.icon === 'stopwatch' ||
				current === null ||
				current.alternatives.at(-1)?.length !== 0)
		) {
			// A new care point (a bold lead), unless we are mid-alternative awaiting a statement.
			if (!(current && current.alternatives.at(-1)?.length === 0)) {
				flush()
				// The care point keeps its marks: the template prints placeholders in it.
				current = {
					carePoint: inlineOf(lead.runs, g, { instructionAsMark: true }),
					...(lead.paraId ? { carePointSource: lead.paraId } : {}),
					alternatives: [[]],
					separators: [],
					rows: [r.row.paraId],
				}
				const rest = blockNodes(
					cell.blocks.filter((b) => b !== lead && !(b.kind === 'figure' && isIcon(b))),
					g,
				)
				current.alternatives[0]?.push(...rest)
				continue
			}
		}
		if (!current) current = { carePoint: [], alternatives: [[]], separators: [], rows: [] }
		current.rows.push(r.row.paraId)
		current.alternatives.at(-1)?.push(
			...blockNodes(
				cell.blocks.filter((b) => !(b.kind === 'figure' && isIcon(b))),
				g,
			),
		)
	}
	flush()
	return out
}

/** A real table: every row has columns and none is a band, an icon row or an "Or". */
/** A real table: rows of columns, none of them a band, an icon row, an "Or" or guidance;
 *  a row spanning the full width (a title or a note row) does not make it a box. */
const isRealTable = (table: Table, g: Grammar): boolean => {
	const kinds = table.rows.map((r) => classifyRow(r, g, { collapseEmpty: false }).kind)
	const columns = kinds.filter((k) => k === 'columns').length
	// From Word, by structure alone: no heading row (an icon's, a band, guidance, an "Or")
	// and rows of columns. From a PDF, most rows must be columns.
	const structural = kinds.every((k) => k === 'columns' || k === 'content') && columns > 0
	if (g.word) {
		// A table decided to be tiles that also has rows of one cell is a box whose column
		// rows are its tiles ("Types of Optimal Care Pathways"): not a table.
		const boxedTiles = layoutOf(table.rows, g) === 'tiles' && columns < kinds.length
		return structural && !boxedTiles
	}
	return structural && columns * 2 >= kinds.length
}

function tableNodes(table: Table, g: Grammar): JsonNode[] {
	// A table with nothing left to show (the endnote lists moved to the references) is
	// Word's layout, not content.
	if (
		!table.rows.some((row) =>
			row.cells.some((cell) => cellHasText(cell) || cellFigures(cell).length > 0),
		)
	)
		return []
	// From Word, a table whose every row is [icon | text] is a list whose items carry the
	// icon, whatever its icons are named (the Principles set box icons, the clipboard and
	// the speech bubble, as pictures in such lists). Its structure says so, not its icons:
	// a box's heading is ONE such row, its content the single-cell rows after it.
	if (g.word) {
		const listed = iconRowsList(table.rows, g, 2)
		if (listed) return listed
	}
	if (isRealTable(table, g)) {
		const iconRows = iconRowsList(table.rows, g)
		if (iconRows) return iconRows
		// From Word, a table drawn as tiles or as a diagram is decided per table (leftovers.ts,
		// decision 176): Word has no flag for a layout grid. From a PDF, the drawing decides.
		const layout = g.word ? layoutOf(table.rows, g) : undefined
		const diagram = g.word
			? layout === 'diagram'
				? decidedLayout(diagramColumns(table.rows, g, true), table.rows)
				: null
			: diagramColumns(table.rows, g)
		if (diagram) return diagram
		const tiles = g.word
			? layout === 'tiles'
				? decidedLayout(tileColumns(table.rows, g, true), table.rows)
				: null
			: tileColumns(table.rows, g)
		if (tiles) return tiles
		return [
			tableNode(
				table.rows.map((r) => classifyRow(r, g, { collapseEmpty: false })),
				g,
				'real',
			),
		]
	}

	const rows = table.rows.map((r) => classifyRow(r, g, { collapseEmpty: true }))
	// An icon row heads a box (the stopwatch heads a care point inside one), so a table
	// whose icon rows come mid-way holds that many boxes stacked in one Word table: the
	// pen row above a checklist, the See also under a Find out more, a supportive care
	// page's considerations / checklist / communication boxes.
	// A heading row is the icon and its title, and nothing else: an icon among several
	// content cells (a diagram's row) is content.
	const segments: ClassifiedRow[][] = []
	for (const r of rows) {
		const heads = r.icon !== null && r.icon.icon !== 'stopwatch' && r.row.cells.length <= 2
		if (heads || segments.length === 0) segments.push([r])
		else segments.at(-1)?.push(r)
	}
	// A pen row with nothing but instructions under it heads the box that follows
	// ("Complete the box" over a Find out more or a Key actions box, one bordered table
	// on the page): it is that box's guidance, not an empty developer box of its own.
	const merged: ClassifiedRow[][] = []
	for (const segment of segments) {
		const previous = merged.at(-1)
		const penOnly =
			previous?.every(
				(r) => r.kind === 'instruction' && (r.icon === null || r.icon.icon === 'pen'),
			) ?? false
		if (previous && penOnly) merged[merged.length - 1] = [...previous, ...segment]
		else merged.push(segment)
	}
	return merged.flatMap((segment) => boxSegmentNodes(segment, g))
}

/** One box's rows (heading row first): a timeframe box, a box with a callout stacked
 *  under it, or a plain box. */
function boxSegmentNodes(rows: ClassifiedRow[], g: Grammar): JsonNode[] {
	const icons = rows.map((r) => r.icon).filter((i): i is (typeof ICONS)[number] => i !== null)
	const stopwatch = icons.some((i) => i.icon === 'stopwatch')

	// A timeframe box: stopwatch rows (with an optional instruction row above them).
	if (stopwatch) {
		const before = rows.filter(
			(r) =>
				r.kind === 'instruction' &&
				rows.indexOf(r) < rows.findIndex((x) => x.icon?.icon === 'stopwatch'),
		)
		const rest = rows.filter((r) => !before.includes(r))
		const guidance = boxContent(before, g)
		const timeframes = timeframeNodes(rest, g)
		// The pen row and the stopwatch rows are ONE bordered developer box on the page
		// ("Complete the timeframe" over the timeframe rows): the box wraps both.
		if (before.some((r) => r.icon?.icon === 'pen')) {
			g.stats.boxes++
			return [
				{
					type: 'box',
					attrs: {
						kind: 'developer',
						icon: 'pen',
						family: '',
						...sourceAttr(rows.map((r) => r.row.paraId)),
					},
					content: [...guidance, ...timeframes],
				},
			]
		}
		return [...guidance, ...timeframes]
	}

	// Under an icon heading, the box's rows are unshaded or share the heading's colour. A
	// single content row shaded in a light colour of its own, carrying no icon, is a callout
	// that Word stacked into the same table: it becomes a box of its own beside this one.
	const heading = rows[0]
	const headingBackground = heading?.cells[0]?.background ?? null
	const shadedRows = (colour: string) =>
		rows.filter((r) => r.cells[0]?.background === colour).length
	const isCallout = (r: ClassifiedRow) => {
		const cell = r.cells[0]
		const background = cell?.background ?? null
		// From Word, only a row decided so (leftovers.ts): no Word metadata says a row
		// stacked into a box is a box of its own.
		if (g.word)
			return (
				r !== heading &&
				cell !== undefined &&
				worded(cell).some(
					(p) => p.paraId !== undefined && g.leftovers.paragraphs[p.paraId]?.role === 'callout',
				)
			)
		if (
			!heading ||
			heading.icon === null ||
			r === heading ||
			r.kind !== 'content' ||
			r.icon !== null ||
			background === null ||
			!cell
		)
			return false
		// A row that carries a prompt is the developer box's own (a fill change inside one
		// bordered table is not a second box); a short header row is a sub-band, not a
		// statement.
		if (allParagraphs(cell.blocks).some((p) => isInstructionParagraph(p, g))) return false
		if (isGroupHeader(r, rows, g)) return false
		// White is no shade: Word sets it on a Find out more box's entry rows (October).
		return (
			background !== headingBackground &&
			luminance(background) >= 0.45 &&
			luminance(background) < 0.97 &&
			shadedRows(background) === 1
		)
	}
	if (rows.some(isCallout)) {
		const out: JsonNode[] = []
		let run: ClassifiedRow[] = []
		const flush = () => {
			if (run.length > 0) out.push(...boxNodes(run, icons, g))
			run = []
		}
		for (const r of rows) {
			if (isCallout(r)) {
				flush()
				out.push(...boxNodes([r], [], g))
			} else run.push(r)
		}
		flush()
		return out
	}
	return boxNodes(rows, icons, g)
}

/** A box: its kind from the first icon; without one, a plain box when a banner heads it
 *  and a callout when it is shaded statements alone. */
function boxNodes(rows: ClassifiedRow[], icons: (typeof ICONS)[number][], g: Grammar): JsonNode[] {
	// The box's kind is its own icon's; a pen row heading it only adds guidance.
	const first = icons.find((i) => i.icon !== 'pen') ?? icons[0]
	const banded = rows.some((r) => r.kind === 'band')
	const kind = first ? first.kind : banded ? 'plain' : 'callout'
	const icon = first?.icon ?? ''
	g.stats.boxes++
	const alternatives = splitAlternatives(rows)
	let content: JsonNode[]
	if (alternatives.length > 1) {
		// The box's heading rows introduce it — the icon row(s) and any band directly under
		// them; everything after that up to the first "Or" is the first alternative, even
		// when it is only guidance on what to write.
		const firstGroup = alternatives[0] ?? []
		let introEnd = 0
		while (introEnd < firstGroup.length && firstGroup[introEnd]?.icon !== null) introEnd++
		while (introEnd < firstGroup.length && firstGroup[introEnd]?.kind === 'band') introEnd++
		const intro = firstGroup.slice(0, introEnd)
		const firstAlternative = firstGroup.slice(introEnd)
		const groups = [firstAlternative, ...alternatives.slice(1)].filter((gr) => gr.length > 0)
		g.stats.variants++
		content = [
			...boxContent(intro, g, kind),
			{
				type: 'variants',
				content: groups.map((gr) =>
					variantNode(boxContent(gr, g, kind), separatorIds(separatorOf.get(gr))),
				),
			},
		]
	} else content = boxContent(rows, g, kind)
	if (content.length === 0) return []
	// A callout keeps the shade it was printed in, as a theme family: the shade of its own
	// full-width row, never of a tile in a columns row (p.6 holds two tiles inside a
	// pale-blue box).
	const shadedCell =
		kind === 'callout' ? rows.find((r) => r.cells.length === 1)?.cells[0] : undefined
	const shade = shadedCell?.background ?? null
	const family = shade ? (familyOf(shade) ?? '') : ''
	return [
		{
			type: 'box',
			attrs: {
				...(kind === 'callout'
					? calloutAttrs(family, shadedCell)
					: { kind, icon, family, variant: 'soft' }),
				// The Word rows the box was read from: a box is a Word table, which has no id.
				...sourceAttr(rows.map((r) => r.row.paraId)),
			},
			content,
		},
	]
}

/** Rows of [icon | text] (decision 59): a list whose items carry the icon. Only when
 *  EVERY row is exactly that shape; anything else is a table. */
function iconRowsList(rows: TableRow[], g: Grammar, minItems = 1): JsonNode[] | null {
	const isSpacer = (row: TableRow) =>
		row.cells.every((cell) => !cellHasText(cell) && cellFigures(cell).length === 0)
	const live = rows.filter((row) => !isSpacer(row))
	if (live.length === 0) return null
	const items: {
		icon: Figure | null
		label: Paragraph | null
		blocks: Block[]
		/** The Word rows the item was read from: its own, the rows its icon's cell spans, and
		 *  the empty rows that set it apart from the next (decision 175). */
		rows: (string | undefined)[]
	}[] = []
	let withIcon = 0
	// Rows still covered by the last lead cell's row span continue its item (Word lays a
	// long item's list out as cells of the rows beneath).
	let covered = 0
	const spacersBefore: (string | undefined)[] = []
	for (const row of rows) {
		const last = items.at(-1)
		if (isSpacer(row)) {
			if (last) last.rows.push(row.paraId)
			else spacersBefore.push(row.paraId)
			continue
		}
		if (covered > 0 && last) {
			covered--
			last.blocks = [...last.blocks, ...row.cells.flatMap((cell) => cell.blocks)]
			last.rows.push(row.paraId)
			continue
		}
		if (row.cells.length < 2 || row.cells.length > 3) return null
		const [lead, ...restCells] = row.cells
		if (!lead) return null
		const figures = cellFigures(lead)
		const paragraphs = lead.blocks.filter((b): b is Paragraph => b.kind === 'paragraph')
		// The lead cell is the icon, or the icon with a short label under or over it, or
		// (one row of a set) nothing at all. A three-cell row keeps the label in its own
		// cell between the icon and the text.
		const labelCell = restCells.length === 2 ? restCells[0] : undefined
		const text = restCells.at(-1)
		if (!text || !cellHasText(text)) return null
		if (figures.length > 1 || lead.blocks.length - figures.length - paragraphs.length !== 0)
			return null
		if (paragraphs.length > 1 || (paragraphs[0] && wordsOf(lead) > 12)) return null
		if (figures.length === 0 && paragraphs.length > 0) return null
		let label: Paragraph | null = paragraphs[0] ?? null
		if (labelCell) {
			const labelParagraphs = labelCell.blocks.filter((b): b is Paragraph => b.kind === 'paragraph')
			if (
				label ||
				labelParagraphs.length > 1 ||
				labelParagraphs.length !== labelCell.blocks.length ||
				wordsOf(labelCell) > 12
			)
				return null
			label = labelParagraphs[0] ?? null
		}
		if (figures[0]) withIcon++
		covered = Math.max(0, lead.rowSpan - 1)
		items.push({
			icon: figures[0] ?? null,
			label,
			blocks: text.blocks,
			rows: [...spacersBefore.splice(0), row.paraId],
		})
	}
	if (withIcon * 2 < items.length || items.length < minItems) return null
	return items.map(({ icon, label, blocks, rows: read }) => {
		const content = blockNodes(blocks, g)
		if (label) {
			const lead = paragraphNode(
				{ ...label, runs: label.runs.map((r) => ({ ...r, bold: true })), align: 'left' },
				g,
			)
			if (lead) content.unshift(lead)
		}
		if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' })
		return {
			type: 'list',
			attrs: {
				kind: 'bullet',
				icon: icon ? g.figureSrc(icon) : '',
				...sourceAttr(read),
			},
			content,
		}
	})
}

const cellHasText = (cell: TableCell): boolean => cellText(cell) !== ''

/**
 * A layout diagram (decision 58): a table whose shaded cells span three or more rows is
 * a figure drawn with a table — labels down one side, a column of icon-and-name rows,
 * blocks of text down the other. It becomes `columns`: one per logical column, each a
 * stack of the cells that sit in it (a spanning shaded cell as a callout in its family);
 * a column that holds only icons folds into its neighbour as icon rows.
 */
function diagramColumns(rows: TableRow[], g: Grammar, decided = false): JsonNode[] | null {
	if (
		!decided &&
		!rows.some((row) => row.cells.some((cell) => cell.rowSpan >= 3 && cellHasText(cell)))
	)
		return null
	// Place every cell on the grid its spans describe.
	const width = Math.max(...rows.map((row) => row.cells.reduce((n, c) => n + c.colSpan, 0)))
	const occupied: boolean[][] = rows.map(() => Array.from({ length: width }, () => false))
	const placed: GridCell[] = []
	for (const [r, row] of rows.entries()) {
		let c = 0
		for (const cell of row.cells) {
			while (occupied[r]?.[c]) c++
			placed.push({ cell, c, r })
			for (let dr = 0; dr < cell.rowSpan; dr++)
				for (let dc = 0; dc < cell.colSpan; dc++) {
					const slots = occupied[r + dr]
					if (slots) slots[c + dc] = true
				}
			c += cell.colSpan
		}
	}
	// Bands: a run of rows no cell spans out of. Each band reads on its own — one cell
	// wide is a block, wider is a `columns` of the logical columns it holds.
	const bands: GridCell[][] = []
	let band: GridCell[] = []
	let reach = 0
	for (const [r] of rows.entries()) {
		if (r >= reach && band.length > 0) {
			bands.push(band)
			band = []
		}
		for (const p of placed.filter((p) => p.r === r)) {
			band.push(p)
			reach = Math.max(reach, r + p.cell.rowSpan)
		}
	}
	if (band.length > 0) bands.push(band)
	const out: JsonNode[] = []
	for (const cells of bands) {
		const live = cells.filter((p) => cellHasText(p.cell) || cellFigures(p.cell).length > 0)
		if (live.length === 0) continue
		const starts = [...new Set(live.map((p) => p.c))].sort((a, b) => a - b)
		if (starts.length === 1) {
			for (const p of live) out.push(...diagramCell(p.cell, g))
			continue
		}
		const columns: JsonNode[] = []
		for (let i = 0; i < starts.length; i++) {
			const c = starts[i] ?? 0
			const inColumn = live.filter((p) => p.c === c).sort((a, b) => a.r - b.r)
			const next = starts[i + 1]
			const iconOnly = inColumn.every(
				(p) => !cellHasText(p.cell) && cellFigures(p.cell).length === 1,
			)
			if (iconOnly && next !== undefined) {
				// A column of icons beside a column of names: one icon list.
				const names = live.filter((p) => p.c === next).sort((a, b) => a.r - b.r)
				const pairs: TableRow[] = names.map((name) => ({
					cells: [
						inColumn.find((icon) => icon.r === name.r)?.cell ?? {
							header: false,
							rowSpan: 1,
							colSpan: 1,
							background: null,
							blocks: [],
						},
						name.cell,
					],
				}))
				const list = iconRowsList(pairs, g)
				if (list) {
					columns.push({ type: 'column', content: list })
					i++
					continue
				}
			}
			const content = inColumn.flatMap((p) => diagramCell(p.cell, g))
			if (content.length > 0) columns.push({ type: 'column', content })
		}
		if (columns.length === 1) out.push(...(columns[0]?.content ?? []))
		else if (columns.length > 1) out.push({ type: 'columns', content: columns })
	}
	return out.length > 0 ? out : null
}

interface GridCell {
	cell: TableCell
	c: number
	r: number
}

/** A diagram cell's blocks: a shaded cell is a callout in its colour's family. */
function diagramCell(cell: TableCell, g: Grammar): JsonNode[] {
	const blocks = blockNodes(cell.blocks, g, { keepIcons: true })
	if (blocks.length === 0) return []
	const family = cell.background ? familyOf(cell.background) : null
	if (!family) return blocks
	g.stats.boxes++
	return [{ type: 'box', attrs: calloutAttrs(family, cell), content: blocks }]
}

/** A shaded tile's attributes: its family, and ui-solid's `solid` treatment when the
 *  source printed it dark with light text (the p.4 "Considerations for delivery" tile). */
const calloutAttrs = (
	family: string,
	cell: TableCell | undefined,
): NonNullable<JsonNode['attrs']> => ({
	kind: 'callout',
	icon: '',
	family,
	variant: cell && cellPrintedDark(cell) ? 'solid' : 'soft',
})

const wordsOf = (cell: TableCell): number =>
	allParagraphs(cell.blocks).reduce(
		(n, p) => n + plainText(p.runs).trim().split(/\s+/).filter(Boolean).length,
		0,
	)

/** A grid of tiles (decision 58): every row has the same two or more cells, and the cells
 *  are tiles — short, and mostly centred or picture-led. Each row becomes `columns`; a
 *  shaded tile is a callout box in its family. Real data tables (left-aligned prose,
 *  header rows over values) are not tiles. */
function tileColumns(rows: TableRow[], g: Grammar, decided = false): JsonNode[] | null {
	const width = rows[0]?.cells.length ?? 0
	if (width < 2 || rows.length === 0) return null
	if (!rows.every((row) => row.cells.length === width)) return null
	const cells = rows.flatMap((row) => row.cells)
	// A table decided to be tiles (leftovers.ts) is tiles; from a PDF, the drawing says so:
	// short cells, mostly centred or picture-led.
	if (decided) return tilesOf(rows, g)
	if (
		cells.some(
			(cell) =>
				wordsOf(cell) > 60 || cell.blocks.some((b) => b.kind === 'list' || b.kind === 'table'),
		)
	)
		return null
	const tileLike = cells.filter(
		(cell) =>
			cellFigures(cell).length > 0 || allParagraphs(cell.blocks).some((p) => p.align === 'center'),
	).length
	if (tileLike * 2 < cells.length) return null
	return tilesOf(rows, g)
}

/** A table's layout decided per table (leftovers.ts), by its first row's Word id. */
const layoutOf = (rows: TableRow[], g: Grammar) => {
	const first = rows[0]?.paraId
	return first !== undefined ? g.leftovers.layouts[first]?.layout : undefined
}

/** A decided layout that did not apply is a stale decision, never a silent fallback. */
function decidedLayout(nodes: JsonNode[] | null, rows: TableRow[]): JsonNode[] {
	if (!nodes) throw new Error(`decided layout does not fit table ${rows[0]?.paraId ?? '?'}`)
	return nodes
}

/** Each row a `columns`; a shaded tile a callout box in its family. */
function tilesOf(rows: TableRow[], g: Grammar): JsonNode[] {
	return rows.map(
		(row): JsonNode => ({
			type: 'columns',
			...(row.paraId ? { attrs: { source: row.paraId } } : {}),
			content: row.cells.map((cell): JsonNode => {
				const blocks = blockNodes(cell.blocks, g, { keepIcons: true })
				const content: JsonNode[] = blocks.length > 0 ? blocks : [{ type: 'paragraph' }]
				const family = cell.background ? familyOf(cell.background) : null
				if (family) {
					g.stats.boxes++
					const tile: JsonNode = { type: 'box', attrs: calloutAttrs(family, cell), content }
					return { type: 'column', content: [tile] }
				}
				return { type: 'column', content }
			}),
		}),
	)
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** A template heading as the address segment the template gives it. Exported so a rule
 *  that names a template section (the legacy import's tables) makes the address the same
 *  way, never types a copy of it. */
export const templateAddressSegment = (value: string): string =>
	addressSegment(
		value
			.toLowerCase()
			.replace(/\[[^\]]*\]/g, '')
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, ''),
	)

/** The template's family colour: the commonest non-white colour its top two heading levels
 *  are printed in (every 2026 template sets them in Cancer Australia's navy). */
function headingColourOf(model: ExtractedDocument): string | null {
	const counts = new Map<string, number>()
	const walk = (sections: ExtractedDocument['sections']) => {
		for (const s of sections) {
			if (s.level <= 2)
				for (const run of s.heading) {
					const colour = run.colour.toLowerCase()
					if (run.text.trim() && colour !== '#ffffff')
						counts.set(colour, (counts.get(colour) ?? 0) + 1)
				}
			walk(s.children)
		}
	}
	walk(model.sections)
	return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

const APPARATUS =
	/^(contents|cancer-specific-template|population-based-template|core-content|quick-reference-guide-template)$/
/** The template's instructions to its developers ("instructions-for-ocp-developers/…" in
 *  the October cancer template, "instructions-for-developers/…" in the population one):
 *  part of the template as printed, never a section of a pathway (whose drafters read it
 *  in their margin by reference). */
const INSTRUCTIONS_SUBTREE = /(^|\/)instructions-for(-ocp)?-developers(\/|$)/

/** An author's "<hyperlink to be added>" note, which the October population template puts
 *  in its principle headings: never part of a title or an address. */
const HEADING_NOTES = /\s*<\s*hyperlink[^>]*>/gi

interface Placed {
	section: Section
	address: string
	parent: Placed | null
	canonical: boolean
	stepNumber: number | null
	orderIndex: number
}

/** The title page and the contents page are not parents, though Word's outline makes them
 *  so: what follows the title at a lower level (the edition line, the instructions, the
 *  cancer template's Preface, the Principles' Contents) and what follows Contents (the
 *  population template's Preface) are sections in their own right, at the top. Both
 *  templates then address their front matter alike ("x-edition", "preface/…"). */
function frontMatterUnnested(model: ExtractedDocument): Section[] {
	const cover = model.sections.find((s) => s.headingText.trim() === model.title.trim())
	const out: Section[] = []
	const place = (s: Section) => {
		if (s !== cover && !/^contents$/i.test(s.headingText.trim())) {
			out.push(s)
			return
		}
		out.push({ ...s, children: [] })
		for (const child of s.children) place(child)
	}
	for (const s of model.sections) place(s)
	return out
}

/** Addresses: the printed number for numbered sections under a step, the step number for
 *  a step, otherwise a slug path under the parent. Duplicates get a suffix. */
function placeSections(model: ExtractedDocument): Placed[] {
	const placed: Placed[] = []
	const used = new Set<string>()
	const unique = (address: string) => {
		let candidate = address
		let n = 2
		while (used.has(candidate)) candidate = `${address}-${n++}`
		used.add(candidate)
		return candidate
	}
	const visit = (sections: Section[], parent: Placed | null) => {
		sections.forEach((section, index) => {
			const step = section.number?.match(/^Step (\d+)$/)
			const numbered =
				section.number && /^\d+(\.\d+)*$/.test(section.number) ? section.number : null
			const rootIsStep =
				parent === null ? step !== null : parent.stepNumber !== null && parent.canonical
			let address: string
			let canonical = false
			let stepNumber: number | null = parent?.stepNumber ?? null
			if (step && parent === null) {
				address = step[1] ?? templateAddressSegment(section.headingText)
				canonical = true
				stepNumber = Number(step[1])
			} else if (numbered && rootIsStep) {
				address = numbered
				canonical = true
				stepNumber = Number(numbered.split('.')[0])
			} else {
				const slug = templateAddressSegment(
					section.headingText
						.replace(HEADING_NOTES, '')
						.replace(/^Step \d+:?\s*/i, (m) => `${m.trim().replace(/:$/, '').toLowerCase()} `),
				)
				address = parent ? `${parent.address}/${slug}` : slug
			}
			address = unique(address)
			const entry: Placed = { section, address, parent, canonical, stepNumber, orderIndex: index }
			placed.push(entry)
			visit(section.children, entry)
		})
	}
	visit(frontMatterUnnested(model), null)
	return placed
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The heading without its printed number ("1.1 Prevention" → "Prevention", "Step 1:
 *  Treatment" → "Treatment"); the number is kept on the row's own column. */
function titleOf(headingText: string, number: string | null): string | null {
	const text = headingText.replace(HEADING_NOTES, '')
	const title = number ? text.replace(new RegExp(`^${escapeRegExp(number)}:?\\s*`), '') : text
	return title.trim() || null
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

export const emptyStats = (): SeedResult['stats'] => ({
	checkItems: 0,
	citations: 0,
	footnotes: 0,
	timeframes: 0,
	guidance: 0,
	boxes: 0,
	variants: 0,
	tables: 0,
	figures: 0,
	links: 0,
	placeholders: 0,
	resources: 0,
})

/** The block mapper alone, for a document with no template grammar of its own. */
export interface BlockMapper {
	/** Blocks of the model → content nodes. */
	blocks: (blocks: Block[]) => JsonNode[]
	/** Runs → inline nodes (a heading's text, a table cell's label). */
	inline: (runs: TextRun[]) => JsonNode[]
	stats: SeedResult['stats']
}

/**
 * A mapper for a PLAIN document — a legacy pathway read off its drawing — where no colour
 * is an instruction: runs map to text with their marks and nothing folds into guidance.
 * Footnotes and figures are the model's; internal links resolve against the headings
 * given.
 */
export function createBlockMapper(
	model: ExtractedDocument,
	options: {
		figureUrl: (page: number, index: number) => string
		headings?: { page: number; y: number; address: string }[]
		referenceId?: (number: number) => string
	},
): BlockMapper {
	const stats = emptyStats()
	const figureIndex = new Map(contentFigures(model).map(({ figure, index }) => [figure, index]))
	const g: Grammar = {
		instruction: new Set(),
		word: false,
		leftovers: NO_LEFTOVERS,
		demonstration: false,
		headings: options.headings ?? [],
		anchors: new Map(),
		referenceId: options.referenceId ?? ((n) => String(n)),
		footnotes: model.footnotes,
		figureSrc: (figure) => options.figureUrl(figure.page, figureIndex.get(figure) ?? 0),
		stats,
		notedResources: new Set(),
	}
	return {
		blocks: (blocks) => blockNodes(blocks, g),
		inline: (runs) => inlineOf(runs, g, { instructionAsMark: false }),
		stats,
	}
}

const SLOT = '#ffff00'

/**
 * A Word source's runs as the template means them (decision 176):
 *   - its slots: what Word highlights yellow, the colour the templates' legend names
 *     ("[Text highlighted in yellow] indicates words to be added / adapted"), and the
 *     shaded runs decided to be slots (leftovers.ts). Nothing else marks one: run shading,
 *     and Cancer Australia's cyan "highlight these as additions", are not part of the
 *     template;
 *   - its links, each to the address Word carries, except a link decided to stand for
 *     another (leftovers.ts), where Word's address is one no reader can open.
 */
function wordRuns(model: ExtractedDocument, leftovers: Leftovers): ExtractedDocument {
	const clean = structuredClone(model)
	const visit = (runs: TextRun[], paraId: string | undefined) => {
		const slots = paraId ? (leftovers.slots[paraId] ?? []) : []
		const links = paraId ? (leftovers.links[paraId] ?? []) : []
		for (const r of runs) {
			r.background = r.highlight === 'yellow' || slots.some((d) => d.text === r.text) ? SLOT : null
			const link = r.link
			const decided = link && 'url' in link ? links.find((l) => l.from === link.url) : undefined
			if (decided) r.link = { url: decided.to }
		}
	}
	for (const p of allParagraphs([...clean.front, ...allBlocks(clean.sections)]))
		visit(p.runs, p.paraId)
	for (const f of clean.footnotes) for (const p of allParagraphs(f.blocks)) visit(p.runs, p.paraId)
	for (const e of clean.endnotes) visit(e.runs, undefined)
	const headings = (list: Section[]) => {
		for (const s of list) {
			visit(s.heading, s.paraId)
			headings(s.children)
		}
	}
	headings(clean.sections)
	return clean
}

/**
 * A core document as its template issue makes it (Q-1, D-2): the template, and the quick
 * reference guide issued with it as the document's QRG part, after the template's own
 * parts. A template with no guide (the Principles) is the template alone.
 */
export function mapCoreDocument(
	input: MapInput & { guide: ExtractedDocument | null },
): MappedTemplate {
	const { guide: guideModel, ...rest } = input
	const mapped = mapTemplate(rest)
	// The Glossary the CMS adds to a cancer or population core (V-5; decision 195): core's
	// agreed entries, standing where the editions print it, before the References.
	const kind = input.template.kind
	const references = mapped.sections.find((s) => s.parentId === null && holdsReferences(s.key))
	const main =
		kind === 'cancer' || kind === 'population'
			? {
					...mapped,
					sections: [
						...mapped.sections,
						glossarySection({
							kind,
							documentId: mapped.document.id,
							id: input.id,
							orderIndex:
								(references?.orderIndex ??
									Math.max(0, ...mapped.sections.map((s) => s.orderIndex)) + 1) - 0.5,
							mint: (body, key) =>
								mintBlockIds(
									body,
									(place) =>
										`blk_${input.id('block', `${key}:${place}`).replace(/[^A-Za-z0-9]/g, '')}`,
								),
						}),
					],
				}
			: mapped
	const guide = guideTemplate(input.template)
	if (!guide) return main
	if (!guideModel)
		throw new Error(`${input.template.key}: its quick reference guide's model is needed (Q-1)`)
	const lastRoot = Math.max(
		-1,
		...main.sections.filter((s) => s.parentId === null).map((s) => s.orderIndex),
	)
	const part = mapTemplate({
		...rest,
		model: guideModel,
		template: guide,
		part: { ...QRG_PART, orderIndex: lastRoot + 1 },
	})
	const stats = { ...main.stats }
	for (const [k, v] of Object.entries(part.stats)) stats[k as keyof typeof stats] += v
	return {
		...main,
		sections: [...main.sections, ...part.sections],
		references: [...main.references, ...part.references],
		hyperlinks: [...main.hyperlinks, ...part.hyperlinks],
		stats,
	}
}

export function mapTemplate(input: MapInput): MappedTemplate {
	const { template, orgId, id } = input
	const leftovers = LEFTOVERS[template.key] ?? NO_LEFTOVERS
	// A template is read from its Word file (decision 159), which has no pages, and its roles
	// from Word's metadata (decision 176). The PDF template reader is gone (T-9): a model read
	// from a PDF is not a template.
	if (input.model.pages !== 0)
		throw new Error(
			`${template.key}: a template is read from its Word file; this model was read from a PDF`,
		)
	const model = wordRuns(input.model, leftovers)
	// A pathway's Word file: which of its paragraphs are still the template's words (decision
	// 187), each compared as Word has it.
	const templateWords = input.templateModel ? paragraphWords(input.templateModel) : null
	const ownWords = templateWords ? paragraphWords(input.model) : new Map<string, string>()
	// Ids are the kind's, not the issue's: the core document and a section that keeps its
	// address are the same rows from one template issue to the next.
	const documentId = id('document', `core:${template.kind}`)
	const stats = emptyStats()
	const placed = placeSections(model)
	// A guide's sections stand under its part (Q-1): their addresses, and everything keyed by
	// them, are the part's.
	const part = input.part ?? null
	const at = (address: string) => (part ? `${part.address}/${address}` : address)
	const namespace = part ? `core:${template.kind}:${part.address}` : `core:${template.kind}`
	const g: Grammar = {
		instruction: input.instruction ? new Set(input.instruction) : instructionColours(model),
		word: true,
		leftovers,
		demonstration: false,
		// Word's internal links land by bookmark (`anchors`), never by page and height.
		headings: [],
		anchors: new Map(
			placed.flatMap((p) => (p.section.anchors ?? []).map((a) => [a, at(p.address)] as const)),
		),
		referenceId: (n) => id('reference', `${namespace}:${n}`),
		footnotes: model.footnotes,
		// A template's figure is its Word file's own image; one without (an external link
		// the reader warned of) has nothing to show.
		figureSrc: (figure) => (figure.media ? mediaUrl(template.key, figure.media) : ''),
		stats,
		notedResources: new Set(),
	}
	// A section's key (decision 174) is opaque: made once, from the template kind and the
	// address it has in the issue it was first seeded from, and kept from then on. Where
	// it came from (the heading's Word id) is its `source`, by which a later issue's
	// sections are matched to these (T-3).
	// A later revision's section keeps the key of the earlier section its map says it
	// continues (T-3); a new one's is made from its revision and its address.
	const keyOf = (p: Placed) =>
		input.sectionMap
			? keyFromMap(input.sectionMap, at(p.address), () =>
					id('key', `core:${template.kind}:${template.issue}:${at(p.address)}`),
				)
			: id('key', `core:${template.kind}:${at(p.address)}`)
	/** Every block's identity (F-1): opaque, from the section's key and its place. */
	const mintOf = (key: string) => (place: number) =>
		`blk_${id('block', `${key}:${place}`).replace(/[^A-Za-z0-9]/g, '')}`
	/** In a pathway's Word file, whether a textblock's words are its drafters' own: its Word
	 *  paragraph's words are not the template's. */
	const draftersOwn = (n: JsonNode): boolean => {
		if (!templateWords) return false
		const paraId = String(n.attrs?.source ?? '').split(' ')[0] ?? ''
		return paraId === '' || templateWords.get(paraId) !== ownWords.get(paraId)
	}
	const hyperlinks: MappedTemplate['hyperlinks'] = []

	const templateRow: TemplateRow = {
		id: template.templateId,
		kind: template.kind,
		label: template.label ?? `Public consultation draft, ${template.issuedOn}`,
		sourceFile: template.sourceFile,
		issuedOn: template.issuedOn,
		// A Word file has no pages.
		pageCount: null,
	}
	const document: DocumentRow = {
		id: documentId,
		kind: 'core',
		templateId: template.templateId,
		orgId,
		slug: template.coreSlug,
		title: model.title,
		subject: template.coreSubject,
		audience: template.kind,
		accent: headingColourOf(model),
	}

	const sectionId = (p: Placed) => id('section', `core:${template.kind}:${at(p.address)}`)
	/** A guide's step: its steps stand under the guide's title in Word's outline, so each
	 *  section's step is that of the "Step N" heading it sits under. */
	const stepOf = (p: Placed): number | null => {
		for (let at: Placed | null = p; at; at = at.parent) {
			const step = at.section.number?.match(/^Step (\d+)$/)
			if (step) return Number(step[1])
		}
		return null
	}
	// The guide's part itself: its heading, holding the guide's sections.
	const partRow: SectionRow | null = part
		? {
				id: id('section', `core:${template.kind}:${part.address}`),
				documentId,
				parentId: null,
				address: part.address,
				key: id('key', `core:${template.kind}:${part.address}`),
				source: null,
				canonical: false,
				printedNumber: null,
				title: part.title,
				headingLevel: 1,
				orderIndex: part.orderIndex,
				stepNumber: null,
				ownership: 'owned',
				pathwayOwnership: 'shared',
				apparatus: false,
				instructions: false,
				bodyJson: mintBlockIds(
					{ type: 'doc', content: [{ type: 'paragraph' }] },
					(place) =>
						`blk_${id('block', `${namespace}:part:${place}`).replace(/[^A-Za-z0-9]/g, '')}`,
				),
				notes: [],
				icon: null,
				titleCitations: [],
				pointOfCare: true,
			}
		: null
	/** A section's body as the Word file gives it, before its links resolve. */
	const mappedBodyOf = (p: Placed): JsonNode => {
		// The contents page is a derived view of the section tree, never content; a
		// template-declared derived section keeps its prose and boxes but its printed table
		// (the snapshot schematic) or figure (the steps schematic) is replaced by the node
		// the CMS renders from the document.
		// In a pathway's Word file (a redraft), a printed table whose words its drafters wrote
		// (a snapshot with their own timeframes) is their content, kept as written (decision
		// 187); the template's own example table is still the derived view's place.
		const declared = template.derived.find((d) => d.address === p.address)
		const tableWords = (blocks: readonly Block[]): string[] =>
			blocks.flatMap((b) =>
				b.kind === 'table'
					? b.rows.flatMap((r) =>
							r.cells.flatMap((c) =>
								c.blocks.flatMap((x) => (x.kind === 'paragraph' && x.paraId ? [x.paraId] : [])),
							),
						)
					: [],
			)
		const draftersTable =
			templateWords !== null &&
			tableWords(p.section.blocks).some((id) => templateWords.get(id) !== ownWords.get(id))
		const derived = declared && !draftersTable ? declared : undefined
		// The template's own instructions to its developers: there the instruction colour
		// demonstrates the convention, it marks nothing.
		const sg: Grammar = INSTRUCTIONS_SUBTREE.test(p.address) ? { ...g, demonstration: true } : g
		const body =
			p.address === 'contents'
				? []
				: derived
					? [
							...blockNodes(
								p.section.blocks.filter(
									(b) => !(b.kind === 'table' && isRealTable(b, sg)) && b.kind !== 'figure',
								),
								sg,
							),
							{ type: derived.node },
						]
					: blockNodes(p.section.blocks, sg)
		return { type: 'doc', content: body.length > 0 ? body : [{ type: 'paragraph' }] }
	}
	// Every body mapped once, before any link resolves: a link may land on a block of another
	// section (P-5). The grammar's noted resources are these very nodes.
	const mappedBodies = new Map(placed.map((p) => [p, mappedBodyOf(p)] as const))
	// A cross-reference is checked against this document's own sections; a topic's link finds
	// its block among a section's textblocks, by the ids they will be given.
	const showing: ShowingDocument = {
		kind: template.kind,
		sections: placed.map((p) => {
			const mapped = mappedBodies.get(p)
			return {
				address: at(p.address),
				title: titleOf(p.section.headingText, p.section.number),
				key: keyOf(p),
				blocks: mapped ? textblocksOf(mintBlockIds(mapped, mintOf(keyOf(p))), draftersOwn) : [],
			}
		}),
	}
	const sections: SectionRow[] = placed.map((p) => {
		// Only the contents page itself: a real section printed after it at a lower level
		// (the population template's Preface) nests under it in Word's outline but is not
		// apparatus.
		const apparatus = APPARATUS.test(p.address)
		const number = p.section.number
		const mapped = mappedBodies.get(p) ?? { type: 'doc', content: [{ type: 'paragraph' }] }
		let bodyJson = mapped
		if (input.hyperlinks) {
			const resolved = resolveHyperlinks(
				mapped,
				showing,
				input.hyperlinks,
				(n) => g.notedResources.has(n),
				// A textblock's own Word paragraph: its words the template's, or its drafters'.
				draftersOwn,
			)
			bodyJson = resolved.body
			for (const found of resolved.found)
				hyperlinks.push({
					...found,
					address: p.address,
					printedNumber: number,
					title: titleOf(p.section.headingText, number),
				})
		}
		// The reviewed term links, by Word paragraph (V-5; decision 196): never by underline.
		bodyJson = withTermLinks(bodyJson, template.key)
		// Every block its identity (F-1): opaque, from the section's key and its place; the
		// same ids the showing document gave its textblocks (a link changes no block).
		const key = keyOf(p)
		bodyJson = mintBlockIds(bodyJson, mintOf(key))
		// The instructions leave the body for the section's notes, anchored to the blocks
		// just named (decision 177).
		const extracted = extractNotes(
			bodyJson,
			(index) => `note_${id('block', `${key}:note:${index}`).replace(/[^A-Za-z0-9]/g, '')}`,
		)
		bodyJson = mintBlockIds(
			extracted.body,
			(place) => `blk_${id('block', `${key}:filled:${place}`).replace(/[^A-Za-z0-9]/g, '')}`,
			{ onlyMissing: true },
		)
		return {
			id: sectionId(p),
			documentId,
			parentId: p.parent ? sectionId(p.parent) : (partRow?.id ?? null),
			address: at(p.address),
			key,
			source: p.section.paraId ?? null,
			canonical: p.canonical,
			printedNumber: number,
			title: titleOf(p.section.headingText, number),
			headingLevel: p.section.level,
			orderIndex: p.orderIndex,
			stepNumber: p.stepNumber ?? (part ? stepOf(p) : null),
			ownership: 'owned',
			// The template's rule for the section (decision 186), from Word's metadata: the
			// pathway's to write where the template asks it to (its notes, a slot, a developer
			// box), else shared core content. Either way a pathway holds it block by block (161).
			pathwayOwnership: asksPathway(bodyJson, extracted.notes) ? 'owned' : 'shared',
			apparatus,
			instructions: INSTRUCTIONS_SUBTREE.test(p.address),
			bodyJson,
			notes: extracted.notes,
			icon: p.section.icon ? g.figureSrc(p.section.icon) : null,
			titleCitations: p.section.heading.flatMap((r) => {
				if (r.endnote === null) return []
				g.stats.citations++
				return [g.referenceId(r.endnote)]
			}),
			// The guide is the document's point-of-care view (decision 152).
			...(part ? { pointOfCare: true } : {}),
		}
	})
	if (partRow) sections.unshift(partRow)

	const references: ReferenceRow[] = model.endnotes.map((e) => {
		const url = e.runs.find((r) => r.link && 'url' in r.link)?.link
		const urlText = plainText(e.runs).match(/https?:\/\/\S+/)?.[0]
		return {
			id: g.referenceId(e.number),
			documentId,
			citation: plainText(e.runs).replace(/\s+/g, ' ').trim(),
			url: url && 'url' in url ? url.url : (urlText ?? null),
			printedNumber: e.number,
			// Its words as Word sets them (V-8): the link on the title words that carry it,
			// italic journals, a raised "nd", spaces as typed; and its endnote's Word paragraphs.
			citationJson: inlineOf(e.runs, g, { instructionAsMark: false }),
			source: e.paraIds?.join(' ') ?? null,
		}
	})

	return {
		template: templateRow,
		document,
		sections,
		references,
		stats,
		hyperlinks,
		instruction: [...g.instruction],
	}
}
