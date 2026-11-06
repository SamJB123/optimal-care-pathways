/**
 * The content schema — what a section body is made of. Defined ONCE, here, as a ProseKit
 * extension made of SPEC-ONLY definitions: the editor unions it with commands, keymaps
 * and plugins; the server builds the ProseMirror Schema from it to parse, validate and
 * render; the seed builds JSON that must satisfy it.
 *
 * Everything an author of a clinical document uses, from ProseKit's own definitions:
 *
 *   paragraph, heading (h1–h6 inside a section), blockquote, horizontalRule, hardBreak,
 *   image (the pathways' figures), table / tableRow / tableCell / tableHeaderCell,
 *   list — ProseKit's flat list (`kind`: bullet, ordered, task, toggle) plus this
 *   system's own kind, 'check': the template's tick rows, "actionable items for each
 *   step". A check item carries `pointOfCare`, from which the quick reference guide is
 *   derived.
 *   marks: bold, italic, underline, strike, superscript, subscript (units and
 *   footnote-style text), link.
 *
 * And the 2026 template's own blocks, which no general editor has:
 *
 *   box                         a bordered or shaded box: `kind` says what it is for
 *                               (developer, resources, seeAlso, actions, communication,
 *                               considerations, callout, plain), `icon` names the glyph
 *                               on its band and `family` may name a theme colour (a
 *                               tile's shading); holds a banner and the box's content
 *   columns / column            side-by-side layout: tiles, icon grids, paired boxes
 *   resource                    a Find out more / See also entry: `title`, `url`, and a
 *                               description
 *   pathwayMap (atom)           the steps schematic, derived from the document's steps
 *   banner                      the title band of a box ("Signs and symptoms of cancer");
 *                               `tone` 'sub' is a light group header inside a box
 *   list.icon                   an icon-and-text row's glyph, on the list item
 *   tableCell.background        a shaded cell's theme colour family
 *   textAlign                   ProseKit's alignment attribute on paragraphs and headings
 *   pageBreak, mention          ProseKit's, adopted for print and cross-reference entry
 *   variants / variant          mutually exclusive alternatives the template offers
 *                               ("Or" rows); an author keeps one
 *   timeframe                   a timeframe box: a care point ("Timeframe for referral to a
 *                               cancer specialist") and its statement, or variants of it
 *   carePoint                   the timeframe's first child: the care point as marked text
 *                               (the template prints placeholders inside it)
 *   timeframeSnapshot (atom)    the "Snapshot of optimal timeframes" schematic, derived at
 *                               render from the document's timeframe boxes (decision 50)
 *   blockRef (atom)             a block of the pathway's own shown in another of its
 *                               sections by reference (L-8): reads as that block
 *   guidance                    a green/purple developer instruction to the author,
 *                               never published
 *   citation (inline atom)      a reference to a row of the document's references table.
 *                               Its number is derived at render, so it cannot go stale
 *   footnote (inline atom)      a note printed at the foot of the page in the source,
 *                               carried with its marker
 *   placeholder (mark)          the template's editable slots ("[cancer type]")
 *   instruction (mark)          a developer instruction INSIDE a core sentence ("<for
 *                               prostate cancer OCP only add: …>"), never published
 *   sectionLink (mark)          a typed cross-reference to another section, by its key
 *                               (and address as written), or to a block in it (P-5)
 *   sectionRef (inline atom)    a cross-reference that prints its target's number (and
 *                               title): the section is found by its key, so its number
 *                               is derived at render and follows any renumbering
 */

import {
	defineMarkAttr,
	defineMarkSpec,
	defineNodeAttr,
	defineNodeSpec,
	type ExtractMarks,
	type ExtractNodes,
	union,
} from '@prosekit/core'
import { defineBlockquoteSpec } from '@prosekit/extensions/blockquote'
import { defineBoldSpec } from '@prosekit/extensions/bold'
import { defineDoc } from '@prosekit/extensions/doc'
import { defineHardBreakSpec } from '@prosekit/extensions/hard-break'
import { defineHeadingSpec } from '@prosekit/extensions/heading'
import { defineHorizontalRuleSpec } from '@prosekit/extensions/horizontal-rule'
import { defineImageSpec } from '@prosekit/extensions/image'
import { defineItalicSpec } from '@prosekit/extensions/italic'
import { defineLinkSpec } from '@prosekit/extensions/link'
import { defineListSpec } from '@prosekit/extensions/list'
import { defineMentionSpec } from '@prosekit/extensions/mention'
import { defineParagraphSpec } from '@prosekit/extensions/paragraph'
import { defineStrikeSpec } from '@prosekit/extensions/strike'
import { defineSubscriptSpec } from '@prosekit/extensions/subscript'
import { defineSuperscriptSpec } from '@prosekit/extensions/superscript'
import {
	defineTableCellSpec,
	defineTableHeaderCellSpec,
	defineTableRowSpec,
	defineTableSpec,
} from '@prosekit/extensions/table'
import { defineText } from '@prosekit/extensions/text'
import { defineUnderlineSpec } from '@prosekit/extensions/underline'
import { Node as PmNode, type Schema } from '@prosekit/pm/model'

// ---------------------------------------------------------------------------
// The template's own blocks
// ---------------------------------------------------------------------------

/** What a box is for, read off the template's icons and shading. */
export const BOX_KINDS = [
	'developer',
	'resources',
	'seeAlso',
	'actions',
	'communication',
	'considerations',
	/** A shaded statement with no heading band. */
	'callout',
	/** A bordered box headed by a banner, with no icon of its own. */
	'plain',
] as const
export type BoxKind = (typeof BOX_KINDS)[number]

export interface BoxAttrs {
	kind: BoxKind
	/** The glyph on the band, as the template names it: pen, info, hand, clipboard,
	 *  speech, care, stopwatch; empty when there is none. */
	icon: string
	/** A theme colour family overriding the kind's own (a tile's shading); '' = the kind's. */
	family: string
	/** How a callout paints its family (ui-solid's colour treatment): 'soft' for a pale
	 *  tile, 'solid' for a dark tile printed with light text. */
	variant: 'soft' | 'solid'
}

/** The theme's colour families a block may name (ui-solid's `colorBase` values). */
export const COLOR_FAMILIES = [
	'primary',
	'secondary',
	'accent',
	'neutral',
	'info',
	'success',
	'warning',
	'error',
] as const
export type ColorFamily = (typeof COLOR_FAMILIES)[number]
export const isColorFamily = (value: string): value is ColorFamily =>
	COLOR_FAMILIES.some((family) => family === value)

export interface BannerAttrs {
	/** 'band' = the box's navy title band; 'sub' = a light group header inside a box. */
	tone: 'band' | 'sub'
}

export interface ResourceAttrs {
	title: string
	/** A URL, a `#address` section reference, or '' when the source printed a placeholder. */
	url: string
	/** The address is part of a slot: each pathway supplies it with the words it fills in
	 *  ("Guide to Best Cancer Care for people with [cancer type]"), and publishing waits for
	 *  it (decision 178). */
	urlSlot?: boolean
	/** What Word set between the title and its words (": ", " – ", " "), or after a title
	 *  alone ("."), exactly as written (decision 187): printed after the title. */
	afterTitle?: string
	/** A typed entry (P-5): the stable key of the section its url names — of this document
	 *  where the url is `#…`, else of the Principles — which it follows wherever it is. */
	key?: string | null
	/** A block of this document's section the entry lands on (P-5), by its id. */
	block?: string | null
}

export interface PathwayLinkAttrs {
	/** The section of the reader's pathway it points at. */
	address: string
	/** Where it points when the page is read on its own (the cancer template's section). */
	href: string
}

export interface GuidanceAttrs {
	/** Marked done by an author: the note folds, and the publish gate stops warning of it. */
	done: boolean
	/** Who marked it done and when (epoch ms), for the reviewer reading the folded note. */
	doneBy: string
	doneAt: number
}

export interface CitationAttrs {
	referenceId: string
	/** The name a redraft's drafters typed for it, author-date ("Cancer Australia 2020b"),
	 *  kept as they typed it (decision 185): it prints those words, wherever the document is
	 *  read, in their own parentheses (text around it), and takes no number (decision 187).
	 *  Null for one Word numbered itself. */
	authorDate: string | null
	/** The letter its drafters raised for it, citing a lettered list of their own (V-4:
	 *  Appendix F's a–gg): it prints that letter and takes no number (decision 187). */
	letter: string | null
}

/** A citation its drafters typed or lettered themselves: printed as they set it, numbered by
 *  no one (decision 187). */
export const citationAsSet = (attrs: Record<string, unknown> | undefined): string | null =>
	typeof attrs?.authorDate === 'string' && attrs.authorDate !== ''
		? attrs.authorDate
		: typeof attrs?.letter === 'string' && attrs.letter !== ''
			? attrs.letter
			: null

export interface PlaceholderAttrs {
	label: string
}

export interface FootnoteAttrs {
	/** The note's text, as printed at the foot of the source page. */
	text: string
	/** Its words as Word sets them, for a note read from Word: inline nodes, links on the
	 *  words that carry them. What the export writes. */
	content: JsonNode[] | null
	/** Its Word paragraphs, by id (175): whose formatting the export carries (181). */
	source: string | null
}

export interface SectionLinkAttrs {
	/** The section's address as the link was written: what it goes to where the key finds
	 *  nothing (a body read without the document's sections). */
	address: string
	/** The section's stable key (P-5): the link follows the section wherever it is numbered. */
	key?: string | null
	/** A block of that section the link lands on (P-5), by its id: "Elder abuse – in Equity
	 *  (Principle)" in a population pathway goes to its own Equity considerations' "Elder
	 *  abuse". */
	block?: string | null
}

/** What a `sectionRef` prints: the number alone ("listed in section 6.5") or the number
 *  and title ("6.8 Advance care planning", "Step 7: End-of-life care"). */
export type SectionRefForm = 'number' | 'label'

export interface SectionRefAttrs {
	/** The target section's stable key (`sections.key`): the heading's Word paragraph id,
	 *  the same in the core document and every pathway, and through renumbering. */
	key: string
	/** The target's address when the reference was written; used only when no section
	 *  carries the key. */
	address: string
	form: SectionRefForm
}

const attr = (element: HTMLElement, name: string) => element.getAttribute(name) ?? ''

/**
 * Paint comes from ui-solid's colour resolver: a block names its colour FAMILY and
 * VARIANT with the package's own attributes, and the theme (light or dark) supplies
 * the surface, ink and border. No block names a colour of its own.
 */
const ui = (base: string, variant: 'solid' | 'soft' | 'outline') => ({
	'data-ui-color-base': base,
	'data-ui-color-variant': variant,
})

/** The colour family each box kind is painted in. */
const BOX_FAMILY: Record<BoxKind, string> = {
	developer: 'success',
	resources: 'info',
	seeAlso: 'info',
	actions: 'secondary',
	communication: 'secondary',
	considerations: 'secondary',
	callout: 'info',
	plain: 'secondary',
}

const isBoxKind = (value: string): value is BoxKind => BOX_KINDS.some((kind) => kind === value)

/** A box's attributes read off loose node attributes (JSON, a ProseMirror node). */
export const boxAttrsOf = (attrs: Record<string, unknown>): BoxAttrs => ({
	kind: typeof attrs.kind === 'string' && isBoxKind(attrs.kind) ? attrs.kind : 'callout',
	icon: typeof attrs.icon === 'string' ? attrs.icon : '',
	family: typeof attrs.family === 'string' ? attrs.family : '',
	variant: attrs.variant === 'solid' ? 'solid' : 'soft',
})

/** A guidance note's attributes read off loose node attributes. */
export const guidanceAttrsOf = (attrs: Record<string, unknown>): GuidanceAttrs => ({
	done: attrs.done === true,
	doneBy: typeof attrs.doneBy === 'string' ? attrs.doneBy : '',
	doneAt: typeof attrs.doneAt === 'number' ? attrs.doneAt : 0,
})

/** The family a box paints in: its own, else its kind's (decision 60). */
export const boxFamily = (attrs: { kind: string; family: string }): ColorFamily => {
	if (isColorFamily(attrs.family)) return attrs.family
	const kind = attrs.kind
	const family = isBoxKind(kind) ? BOX_FAMILY[kind] : 'info'
	return isColorFamily(family) ? family : 'info'
}

const defineBanner = () =>
	defineNodeSpec<'banner', BannerAttrs>({
		name: 'banner',
		content: 'inline*',
		group: 'block',
		defining: true,
		attrs: { tone: { default: 'band', validate: 'string' } },
		parseDOM: [
			{
				tag: 'p[data-ocp="banner"]',
				getAttrs: (element) => ({ tone: attr(element, 'data-tone') === 'sub' ? 'sub' : 'band' }),
			},
		],
		toDOM: (node) => {
			const tone = node.attrs.tone === 'sub' ? 'sub' : 'band'
			return [
				'p',
				{
					'data-ocp': 'banner',
					'data-tone': tone,
					...ui('secondary', tone === 'sub' ? 'soft' : 'solid'),
				},
				0,
			]
		},
	})

const defineBox = () =>
	defineNodeSpec<'box', BoxAttrs>({
		name: 'box',
		content: 'block+',
		group: 'block',
		defining: true,
		attrs: {
			kind: { default: 'callout', validate: 'string' },
			icon: { default: '', validate: 'string' },
			family: { default: '', validate: 'string' },
			variant: { default: 'soft', validate: 'string' },
		},
		parseDOM: [
			{
				tag: 'section[data-ocp="box"]',
				getAttrs: (element) => ({
					kind: attr(element, 'data-kind'),
					icon: attr(element, 'data-icon'),
					family: attr(element, 'data-family'),
					variant: attr(element, 'data-variant') === 'solid' ? 'solid' : 'soft',
				}),
			},
		],
		toDOM: (node) => {
			const kind = String(node.attrs.kind)
			const own = String(node.attrs.family)
			const family = isColorFamily(own) ? own : isBoxKind(kind) ? BOX_FAMILY[kind] : 'info'
			const variant = node.attrs.variant === 'solid' ? 'solid' : 'soft'
			return [
				'section',
				{
					'data-ocp': 'box',
					'data-kind': kind,
					'data-icon': String(node.attrs.icon),
					'data-family': own,
					'data-variant': variant,
					...ui(family, kind === 'callout' ? variant : 'outline'),
				},
				0,
			]
		},
	})

/** Side-by-side layout: the template's tiles, icon grids and paired boxes. Each column
 *  holds blocks; the grid gives every column an equal share. */
const defineColumns = () =>
	defineNodeSpec({
		name: 'columns',
		content: 'column+',
		group: 'block',
		defining: true,
		parseDOM: [{ tag: 'div[data-ocp="columns"]' }],
		toDOM: () => ['div', { 'data-ocp': 'columns' }, 0],
	})

const defineColumn = () =>
	defineNodeSpec({
		name: 'column',
		content: 'block+',
		defining: true,
		parseDOM: [{ tag: 'div[data-ocp="column"]' }],
		toDOM: () => ['div', { 'data-ocp': 'column' }, 0],
	})

/** Figures the source drew on one line (the two clinician icons over "Health
 *  professionals"): a row of images, centred. */
const defineFigureRow = () =>
	defineNodeSpec({
		name: 'figureRow',
		content: 'image+',
		group: 'block',
		defining: true,
		parseDOM: [{ tag: 'div[data-ocp="figureRow"]' }],
		toDOM: () => ['div', { 'data-ocp': 'figureRow' }, 0],
	})

/** The entries of a Find out more / See also box, as one list (a RichList in the
 *  view): consecutive entries in the source become one of these. */
const defineResourceList = () =>
	defineNodeSpec({
		name: 'resourceList',
		content: 'resource+',
		group: 'block',
		defining: true,
		parseDOM: [{ tag: 'ul[data-ocp="resourceList"]' }],
		toDOM: () => ['ul', { 'data-ocp': 'resourceList' }, 0],
	})

/** A Find out more / See also entry: a titled link with a description (decision 64). */
const defineResource = () =>
	defineNodeSpec<'resource', ResourceAttrs>({
		name: 'resource',
		content: 'block*',
		defining: true,
		attrs: {
			title: { default: '', validate: 'string' },
			url: { default: '', validate: 'string' },
			urlSlot: { default: false, validate: 'boolean' },
			afterTitle: { default: '', validate: 'string' },
			key: { default: null, validate: 'string|null' },
			block: { default: null, validate: 'string|null' },
		},
		parseDOM: [
			{
				tag: 'li[data-ocp="resource"]',
				getAttrs: (element) => ({
					title: attr(element, 'data-title'),
					url: attr(element, 'data-url'),
					urlSlot: element.hasAttribute('data-url-slot'),
					afterTitle: attr(element, 'data-after-title'),
					key: element.getAttribute('data-key'),
					block: element.getAttribute('data-block'),
				}),
			},
		],
		toDOM: (node) => {
			const title = String(node.attrs.title)
			const url = String(node.attrs.url)
			const after = String(node.attrs.afterTitle ?? '')
			return [
				'li',
				{
					'data-ocp': 'resource',
					'data-title': title,
					'data-url': url,
					...(node.attrs.urlSlot === true ? { 'data-url-slot': '' } : {}),
					...(after ? { 'data-after-title': after } : {}),
					...(node.attrs.key ? { 'data-key': String(node.attrs.key) } : {}),
					...(node.attrs.block ? { 'data-block': String(node.attrs.block) } : {}),
				},
				url === ''
					? ['span', { class: 'ocp-resource-title' }, title]
					: ['a', { class: 'ocp-resource-title', href: url }, title],
				...(after ? [['span', { class: 'ocp-resource-after' }, after] as const] : []),
				['div', { class: 'ocp-resource-body' }, 0],
			]
		},
	})

/** The pathway map: derived from the document's steps at render (decisions 63, 67–74). */
const definePathwayMap = () =>
	defineNodeSpec({
		name: 'pathwayMap',
		group: 'block',
		atom: true,
		selectable: true,
		parseDOM: [{ tag: 'div[data-ocp="pathwayMap"]' }],
		toDOM: () => ['div', { 'data-ocp': 'pathwayMap' }],
	})

/** Rows of [icon | text] carry the icon on the list item (decision 59). */
const defineListIcon = () =>
	defineNodeAttr<'list', 'icon', string>({
		type: 'list',
		attr: 'icon',
		default: '',
		splittable: false,
		// The icon reaches the DOM as a custom property, the one form CSS can paint from
		// (a url may not come out of attr()); the marker rule in section.css reads it.
		toDOM: (value) => (value ? ['style', `--ocp-list-icon: url("${encodeURI(value)}")`] : null),
		parseDOM: (element) => {
			const m = /^url\("(.*)"\)$/.exec(element.style.getPropertyValue('--ocp-list-icon').trim())
			return m?.[1] ? decodeURI(m[1]) : ''
		},
	})

/** Shaded cells name a theme family (decision 60), never a colour. */
const defineCellBackground = (type: 'tableCell' | 'tableHeaderCell') =>
	defineNodeAttr<typeof type, 'background', string>({
		type,
		attr: 'background',
		default: '',
		toDOM: (value) => (isColorFamily(value) ? ['data-background', value] : null),
		parseDOM: (element) => element.getAttribute('data-background') ?? '',
	})

/** Text Word turns on its side in a cell ('up', 'down'; '' for none): a layout grid's
 *  side labels ("Time from initial presentation to start of treatment …"). */
const defineCellTextDirection = (type: 'tableCell' | 'tableHeaderCell') =>
	defineNodeAttr<typeof type, 'textDirection', string>({
		type,
		attr: 'textDirection',
		default: '',
		toDOM: (value) => (value === 'up' || value === 'down' ? ['data-text-direction', value] : null),
		parseDOM: (element) => element.getAttribute('data-text-direction') ?? '',
	})

/** ProseKit's TextAlign attribute, spec-only (its commands and keymap join in the editor). */
const defineTextAlignAttr = (type: 'paragraph' | 'heading' | 'carePoint') =>
	defineNodeAttr<typeof type, 'textAlign', string | null>({
		type,
		attr: 'textAlign',
		default: null,
		splittable: true,
		toDOM: (value) => (value ? ['style', `text-align:${value};`] : null),
		parseDOM: (element) => element.style.getPropertyValue('text-align') || null,
	})

const defineVariants = () =>
	defineNodeSpec({
		name: 'variants',
		content: 'variant+',
		group: 'block',
		defining: true,
		parseDOM: [{ tag: 'div[data-ocp="variants"]' }],
		toDOM: () => ['div', { 'data-ocp': 'variants' }, 0],
	})

const defineVariant = () =>
	defineNodeSpec({
		name: 'variant',
		content: 'block+',
		defining: true,
		parseDOM: [{ tag: 'div[data-ocp="variant"]' }],
		toDOM: () => ['div', { 'data-ocp': 'variant' }, 0],
	})

const defineTimeframe = () =>
	defineNodeSpec({
		name: 'timeframe',
		content: 'carePoint block+',
		group: 'block',
		defining: true,
		parseDOM: [{ tag: 'aside[data-ocp="timeframe"]' }],
		toDOM: () => ['aside', { 'data-ocp': 'timeframe', ...ui('error', 'outline') }, 0],
	})

const defineCarePoint = () =>
	defineNodeSpec({
		name: 'carePoint',
		content: 'inline*',
		defining: true,
		parseDOM: [{ tag: 'p[data-ocp="carePoint"]' }],
		toDOM: () => ['p', { 'data-ocp': 'carePoint' }, 0],
	})

/**
 * A block of the pathway's own shown in another of its sections by reference (L-8), as a
 * core block is shown in every pathway: `ref` is that block's id. It reads as that block,
 * its words wherever the block's are, and holds nothing of its own; a reader, the API and
 * Word get the block's words in its place (content/block-refs.ts).
 */
const defineBlockRef = () =>
	defineNodeSpec<'blockRef', { ref: string }>({
		name: 'blockRef',
		group: 'block',
		atom: true,
		selectable: true,
		attrs: { ref: { default: '', validate: 'string' } },
		parseDOM: [
			{
				tag: 'div[data-ocp="blockRef"]',
				getAttrs: (element) => ({ ref: element.getAttribute('data-ref') ?? '' }),
			},
		],
		toDOM: (node) => ['div', { 'data-ocp': 'blockRef', 'data-ref': String(node.attrs.ref) }],
	})

/** The snapshot schematic is a view over the document's timeframes, never authored. */
const defineTimeframeSnapshot = () =>
	defineNodeSpec({
		name: 'timeframeSnapshot',
		group: 'block',
		atom: true,
		selectable: true,
		parseDOM: [{ tag: 'div[data-ocp="timeframeSnapshot"]' }],
		toDOM: () => ['div', { 'data-ocp': 'timeframeSnapshot', ...ui('error', 'outline') }],
	})

const defineGuidance = () =>
	defineNodeSpec<'guidance', GuidanceAttrs>({
		name: 'guidance',
		content: 'block+',
		group: 'block',
		defining: true,
		attrs: {
			done: { default: false, validate: 'boolean' },
			doneBy: { default: '', validate: 'string' },
			doneAt: { default: 0, validate: 'number' },
		},
		parseDOM: [
			{
				tag: 'aside[data-ocp="guidance"]',
				getAttrs: (element) => ({
					done: element.getAttribute('data-done') === 'true',
					doneBy: element.getAttribute('data-done-by') ?? '',
					doneAt: Number(element.getAttribute('data-done-at') ?? 0) || 0,
				}),
			},
		],
		toDOM: (node) => [
			'aside',
			{
				'data-ocp': 'guidance',
				'data-done': node.attrs.done ? 'true' : 'false',
				'data-done-by': String(node.attrs.doneBy),
				'data-done-at': String(node.attrs.doneAt),
				...ui('success', 'soft'),
			},
			0,
		],
	})

const defineCitation = () =>
	defineNodeSpec<'citation', CitationAttrs>({
		name: 'citation',
		inline: true,
		group: 'inline',
		atom: true,
		selectable: true,
		attrs: {
			referenceId: { validate: 'string' },
			authorDate: { default: null, validate: 'string|null' },
			letter: { default: null, validate: 'string|null' },
		},
		parseDOM: [
			{
				tag: 'sup[data-ocp="citation"]',
				getAttrs: (element) => ({
					referenceId: attr(element, 'data-reference-id'),
					authorDate: element.getAttribute('data-author-date'),
					letter: element.getAttribute('data-letter'),
				}),
			},
		],
		toDOM: (node) => [
			'sup',
			{
				'data-ocp': 'citation',
				'data-reference-id': String(node.attrs.referenceId),
				...(node.attrs.authorDate ? { 'data-author-date': String(node.attrs.authorDate) } : {}),
				...(node.attrs.letter ? { 'data-letter': String(node.attrs.letter) } : {}),
			},
		],
	})

/** A cross-reference whose words are derived: the page's derived view gives its target's
 *  number and title as they stand (content/derived.ts), as it gives a citation its
 *  number. The DOM form carries only what finds the target. */
const defineSectionRef = () =>
	defineNodeSpec<'sectionRef', SectionRefAttrs>({
		name: 'sectionRef',
		inline: true,
		group: 'inline',
		atom: true,
		selectable: true,
		attrs: {
			key: { default: '', validate: 'string' },
			address: { validate: 'string' },
			form: { default: 'label', validate: 'string' },
		},
		parseDOM: [
			{
				tag: 'a[data-ocp="section-ref"]',
				getAttrs: (element) => ({
					key: attr(element, 'data-key'),
					address: attr(element, 'data-address'),
					form: attr(element, 'data-form') === 'number' ? 'number' : 'label',
				}),
			},
		],
		toDOM: (node) => [
			'a',
			{
				'data-ocp': 'section-ref',
				'data-key': String(node.attrs.key),
				'data-address': String(node.attrs.address),
				'data-form': String(node.attrs.form),
				href: `#${String(node.attrs.address)}`,
			},
			String(node.attrs.address),
		],
	})

const defineFootnote = () =>
	defineNodeSpec<'footnote', FootnoteAttrs>({
		name: 'footnote',
		inline: true,
		group: 'inline',
		atom: true,
		selectable: true,
		attrs: {
			text: { validate: 'string' },
			content: { default: null },
			source: { default: null, validate: 'string|null' },
		},
		parseDOM: [
			{
				tag: 'sup[data-ocp="footnote"]',
				getAttrs: (element) => {
					const content = attr(element, 'data-content')
					let parsed: JsonNode[] | null = null
					try {
						parsed = content ? (JSON.parse(content) as JsonNode[]) : null
					} catch {
						parsed = null
					}
					return {
						text: attr(element, 'data-text'),
						content: parsed,
						source: element.getAttribute('data-source'),
					}
				},
			},
		],
		toDOM: (node) => [
			'sup',
			{
				'data-ocp': 'footnote',
				'data-text': String(node.attrs.text),
				...(node.attrs.content ? { 'data-content': JSON.stringify(node.attrs.content) } : {}),
				...(node.attrs.source ? { 'data-source': String(node.attrs.source) } : {}),
			},
		],
	})

const defineInstruction = () =>
	defineMarkSpec({
		name: 'instruction',
		inclusive: false,
		excludes: 'instruction',
		parseDOM: [{ tag: 'span[data-ocp="instruction"]' }],
		toDOM: () => ['span', { 'data-ocp': 'instruction' }, 0],
	})

/** An editorial aside set in a colour of its own — the Principles' purple notes on what
 *  population-based developers add ("*Developed by Population-based OCP developers"). */
const defineNote = () =>
	defineMarkSpec({
		name: 'note',
		inclusive: false,
		excludes: 'note',
		parseDOM: [{ tag: 'span[data-ocp="note"]' }],
		toDOM: () => ['span', { 'data-ocp': 'note' }, 0],
	})

/** Who made a change in a pathway's section shared with core (L-4): core (published by the
 *  central team, reaching every pathway) or the pathway itself. */
export type ChangeAuthor = 'core' | 'pathway'

interface ChangeMarkAttrs {
	/** Who made the change, where it is known (a pathway's shared section); null elsewhere. */
	by: ChangeAuthor | null
}

const changeMarkAttrs = (element: HTMLElement): ChangeMarkAttrs => {
	const by = element.getAttribute('data-by')
	return { by: by === 'core' || by === 'pathway' ? by : null }
}

/**
 * Review marks (decision 96): a body annotated against the published version carries
 * insertions and deletions as marks, painted by the renderer, each with who made it where
 * that is known (L-4). They are defined in the schema so an annotated body is a valid body;
 * the editor never writes them.
 */
const defineInsertion = () =>
	defineMarkSpec<'insertion', ChangeMarkAttrs>({
		name: 'insertion',
		attrs: { by: { default: null, validate: 'string|null' } },
		inclusive: false,
		excludes: 'insertion deletion',
		parseDOM: [{ tag: 'ins[data-ocp="insertion"]', getAttrs: changeMarkAttrs }],
		toDOM: (mark) => [
			'ins',
			{ 'data-ocp': 'insertion', ...(mark.attrs.by ? { 'data-by': String(mark.attrs.by) } : {}) },
			0,
		],
	})

const defineDeletion = () =>
	defineMarkSpec<'deletion', ChangeMarkAttrs>({
		name: 'deletion',
		attrs: { by: { default: null, validate: 'string|null' } },
		inclusive: false,
		excludes: 'deletion insertion',
		parseDOM: [{ tag: 'del[data-ocp="deletion"]', getAttrs: changeMarkAttrs }],
		toDOM: (mark) => [
			'del',
			{ 'data-ocp': 'deletion', ...(mark.attrs.by ? { 'data-by': String(mark.attrs.by) } : {}) },
			0,
		],
	})

/** Figures carry their alternative text (ProseKit's image node has only src and size). */
const defineImageAlt = () =>
	defineNodeAttr<'image', 'alt', string>({
		type: 'image',
		attr: 'alt',
		default: '',
		toDOM: (value) => (value ? ['alt', value] : null),
		parseDOM: (element) => element.getAttribute('alt') ?? '',
	})

/** Tick rows: ProseKit's list node with kind 'check' and a point-of-care flag. */
const definePointOfCare = () =>
	defineNodeAttr<'list', 'pointOfCare', boolean>({
		type: 'list',
		attr: 'pointOfCare',
		default: false,
		splittable: true,
		toDOM: (value) => (value ? ['data-point-of-care', 'true'] : null),
		parseDOM: (element) => element.getAttribute('data-point-of-care') === 'true',
	})

/** A table that is a pathway's own copy of the derived snapshot (Q-5; decision 169): the
 *  fingerprint of the snapshot's rows when it was taken, which tells it was taken before the
 *  step timeframes last changed. */
const defineSnapshotCopy = () =>
	defineNodeAttr<'table', 'snapshot', string | null>({
		type: 'table',
		attr: 'snapshot',
		default: null,
		toDOM: (value) => (value ? ['data-snapshot', value] : null),
		parseDOM: (element) => element.getAttribute('data-snapshot'),
	})

/** A check row marked with a cross in the source ("Do not …"): what NOT to do. */
const defineNegated = () =>
	defineNodeAttr<'list', 'negated', boolean>({
		type: 'list',
		attr: 'negated',
		default: false,
		splittable: true,
		toDOM: (value) => (value ? ['data-negated', 'true'] : null),
		parseDOM: (element) => element.getAttribute('data-negated') === 'true',
	})

const definePlaceholder = () =>
	defineMarkSpec<'placeholder', PlaceholderAttrs>({
		name: 'placeholder',
		attrs: { label: { validate: 'string' } },
		inclusive: false,
		excludes: 'placeholder',
		parseDOM: [
			{
				tag: 'mark[data-ocp="placeholder"]',
				getAttrs: (element) => ({ label: attr(element, 'data-label') }),
			},
		],
		toDOM: (mark) => [
			'mark',
			{
				'data-ocp': 'placeholder',
				'data-label': String(mark.attrs.label),
				...ui('warning', 'soft'),
			},
			0,
		],
	})

/** A link into the reader's own pathway from a document every pathway shares: the
 *  Principles' "Advance care planning (Pathway step 6)" (decision 178). The page resolves
 *  it against the pathway the reader came from; read alone it goes to `href`. */
const definePathwayLink = () =>
	defineMarkSpec<'pathwayLink', PathwayLinkAttrs>({
		name: 'pathwayLink',
		attrs: { address: { validate: 'string' }, href: { validate: 'string' } },
		inclusive: false,
		parseDOM: [
			{
				tag: 'a[data-ocp="pathway"]',
				getAttrs: (element) => ({
					address: attr(element, 'data-address'),
					href: attr(element, 'href'),
				}),
			},
		],
		toDOM: (mark) => [
			'a',
			{
				'data-ocp': 'pathway',
				'data-address': String(mark.attrs.address),
				href: String(mark.attrs.href),
			},
			0,
		],
	})

const defineSectionLink = () =>
	defineMarkSpec<'sectionLink', SectionLinkAttrs>({
		name: 'sectionLink',
		attrs: {
			address: { validate: 'string' },
			key: { default: null, validate: 'string|null' },
			block: { default: null, validate: 'string|null' },
		},
		inclusive: false,
		parseDOM: [
			{
				tag: 'a[data-ocp="section"]',
				getAttrs: (element) => ({
					address: attr(element, 'data-address'),
					key: element.getAttribute('data-key'),
					block: element.getAttribute('data-block'),
				}),
			},
		],
		toDOM: (mark) => [
			'a',
			{
				'data-ocp': 'section',
				'data-address': String(mark.attrs.address),
				...(mark.attrs.key ? { 'data-key': String(mark.attrs.key) } : {}),
				...(mark.attrs.block ? { 'data-block': String(mark.attrs.block) } : {}),
				href: `#${String(mark.attrs.block ?? mark.attrs.address)}`,
			},
			0,
		],
	})

/** A term linked to its glossary entry (V-5; decision 196): `term` names the entry, as entries
 *  and links name terms (lower case). Read as a link to the entry where the document's
 *  glossary defines it, as plain words where it does not yet. */
const defineTerm = () =>
	defineMarkSpec<'term', { term: string }>({
		name: 'term',
		attrs: { term: { validate: 'string' } },
		inclusive: false,
		parseDOM: [
			{
				tag: '[data-ocp="term"]',
				getAttrs: (element) => ({ term: attr(element, 'data-term') }),
			},
		],
		toDOM: (mark) => ['span', { 'data-ocp': 'term', 'data-term': String(mark.attrs.term) }, 0],
	})

/** A link to a section of another document, the Principles', carries that section's stable
 *  key beside the address it was written with (P-5): every rendering finds the section by
 *  its key as the Principles stand, so a retitled Principle keeps every link to it. */
const defineLinkKey = () =>
	defineMarkAttr<'link', 'key', string | null>({
		type: 'link',
		attr: 'key',
		default: null,
		toDOM: (value) => (value ? ['data-key', value] : null),
		parseDOM: (element) => element.getAttribute('data-key'),
	})

// ---------------------------------------------------------------------------
// The schema extension
// ---------------------------------------------------------------------------

/**
 * ProseKit's page break, as its `definePageBreakSpec` writes it (name, DOM class and the
 * `pageBreak` flag its page rendering keys on), defined here because ProseKit's page
 * module registers a custom element at load and so cannot be imported where the Worker
 * builds this schema. The editor unions ProseKit's page-break commands and keymap.
 */
function definePageBreak() {
	return defineNodeSpec({
		name: 'pageBreak',
		group: 'block',
		selectable: true,
		parseDOM: [{ tag: 'div.prosekit-page-break' }],
		toDOM: () => ['div', { class: 'prosekit-horizontal-rule prosekit-page-break' }, ['hr']],
		pageBreak: true,
	})
}

/** The block nodes that carry a durable identity (F-1). Each is a unit a pathway can
 *  reference, leave out, copy or insert after (decision 161): a table's rows and cells, a
 *  variant group's alternatives, a column and a timeframe's care point included, so a
 *  pathway adding a row does not have to copy the table. Every node that holds blocks has
 *  one (the document aside), so a place inside any of them can be named by id. */
const IDENTIFIED_BLOCKS = [
	'paragraph',
	'heading',
	'blockquote',
	'horizontalRule',
	'image',
	'table',
	'tableRow',
	'tableCell',
	'tableHeaderCell',
	'list',
	'box',
	'columns',
	'column',
	'figureRow',
	'variants',
	'variant',
	'banner',
	'timeframe',
	'carePoint',
	'timeframeSnapshot',
	'pathwayMap',
	'blockRef',
	'resourceList',
	'resource',
	'guidance',
	'pageBreak',
] as const

/** What a block id looks like: `blk_` and an opaque string. It means nothing; nothing
 *  reads anything from it. */
export const BLOCK_ID = /^blk_[A-Za-z0-9_-]+$/

/** Word's own ids (`w14:paraId`) for the paragraphs and table rows a block was read from,
 *  space-separated. */
export const WORD_SOURCE = /^[0-9A-F]{8}(?: [0-9A-F]{8})*$/

/**
 * A block's identity (F-1, decision 175): `blockId`, opaque, unique in its document and
 * unchanged while the block lives. Kept at rest, so it outlives the live session, the
 * room and publishing. The editor (ui-solid's block identity) mints ids for new blocks and
 * keeps every id through splits, moves and joins; the seed mints them repeatably. Never
 * written when null, so a body without ids reads as it always has.
 */
const defineBlockIdAttr = (type: (typeof IDENTIFIED_BLOCKS)[number]) =>
	defineNodeAttr<typeof type, 'blockId', string | null>({
		type,
		attr: 'blockId',
		default: null,
		splittable: false,
		validate: (value) => {
			if (value !== null && (typeof value !== 'string' || !BLOCK_ID.test(value)))
				throw new RangeError(`[content] not a block id: ${String(value)}`)
		},
		toDOM: (value) => (typeof value === 'string' ? ['data-block-id', value] : null),
		parseDOM: (element) => element.getAttribute('data-block-id'),
	})

/**
 * Where a block came from (decision 175): the Word paragraphs and rows it was read from,
 * by Word's own ids. Provenance, not identity: a block keeps its id when its text changes,
 * and a new template issue is matched to the blocks already here by these ids (T-3), so a
 * matched block keeps its id. A block written in the CMS has none.
 */
const defineSourceAttr = (type: (typeof IDENTIFIED_BLOCKS)[number]) =>
	defineNodeAttr<typeof type, 'source', string | null>({
		type,
		attr: 'source',
		default: null,
		splittable: false,
		validate: (value) => {
			if (value !== null && (typeof value !== 'string' || !WORD_SOURCE.test(value)))
				throw new RangeError(`[content] not a list of Word ids: ${String(value)}`)
		},
	})

/**
 * A block's layer in a pathway section being edited (decision 161): where its words come
 * from. Only the live, resolved body of a pathway's section carries it (content/layers.ts
 * sets it when it lays the pathway's layers over core, and reads it back when it folds the
 * body into layers); nothing stored or published does.
 *   - `core`: core's block by reference, read-only;
 *   - `omitted`: core's block, left out of this pathway (shown struck, restorable);
 *   - `copy`: the pathway's own copy of core's block (decision 162);
 *   - `fill`: the pathway's fill of a core block holding a slot (decision 179);
 *   - null: the pathway's own block, or any block outside a pathway.
 */
export const LAYERS = ['core', 'omitted', 'copy', 'fill'] as const
export type Layer = (typeof LAYERS)[number]

const defineLayerAttr = (type: (typeof IDENTIFIED_BLOCKS)[number]) =>
	defineNodeAttr<typeof type, 'layer', Layer | null>({
		type,
		attr: 'layer',
		default: null,
		splittable: false,
		validate: (value) => {
			if (value !== null && !(LAYERS as readonly unknown[]).includes(value))
				throw new RangeError(`[content] not a layer: ${String(value)}`)
		},
		toDOM: (value) => (typeof value === 'string' ? ['data-layer', value] : null),
		parseDOM: (element) => {
			const value = element.getAttribute('data-layer')
			return (LAYERS as readonly (string | null)[]).includes(value) ? (value as Layer) : null
		},
	})

/**
 * Spec-only. The editor adds behaviour; the server adds nothing.
 *
 * ORDER MATTERS: ProseKit gives the LATEST definition the highest priority, so the
 * schema lists nodes in reverse of this union. ProseMirror fills an empty container
 * (`doc`, a table cell, a guidance box) with the FIRST block type in the schema, and
 * recurses without end if that type itself holds blocks. Paragraph is therefore
 * defined last, so it comes first. `schema.test.ts` pins this.
 */
export function defineContentSchema() {
	return union(
		defineDoc(),
		defineText(),
		defineHeadingSpec(),
		defineBlockquoteSpec(),
		defineHorizontalRuleSpec(),
		defineHardBreakSpec(),
		defineImageSpec(),
		defineImageAlt(),
		defineTableSpec(),
		defineTableRowSpec(),
		defineTableCellSpec(),
		defineTableHeaderCellSpec(),
		defineCellBackground('tableCell'),
		defineCellBackground('tableHeaderCell'),
		defineCellTextDirection('tableCell'),
		defineCellTextDirection('tableHeaderCell'),
		defineListSpec(),
		definePointOfCare(),
		defineNegated(),
		defineSnapshotCopy(),
		defineListIcon(),
		definePageBreak(),
		defineMentionSpec(),
		defineBoldSpec(),
		defineItalicSpec(),
		defineUnderlineSpec(),
		defineStrikeSpec(),
		defineSuperscriptSpec(),
		defineSubscriptSpec(),
		defineLinkSpec(),
		defineLinkKey(),
		defineTerm(),
		defineBox(),
		defineColumns(),
		defineColumn(),
		defineFigureRow(),
		defineVariants(),
		defineVariant(),
		defineBanner(),
		defineTimeframe(),
		defineCarePoint(),
		defineTimeframeSnapshot(),
		definePathwayMap(),
		defineBlockRef(),
		defineResourceList(),
		defineResource(),
		defineGuidance(),
		defineCitation(),
		defineSectionRef(),
		defineFootnote(),
		definePlaceholder(),
		defineInstruction(),
		defineNote(),
		defineSectionLink(),
		definePathwayLink(),
		defineInsertion(),
		defineDeletion(),
		defineParagraphSpec(), // last, so first in the schema (see above)
		defineTextAlignAttr('paragraph'),
		defineTextAlignAttr('heading'),
		defineTextAlignAttr('carePoint'),
		union(IDENTIFIED_BLOCKS.map(defineBlockIdAttr)),
		union(IDENTIFIED_BLOCKS.map(defineSourceAttr)),
		union(IDENTIFIED_BLOCKS.map(defineLayerAttr)),
	)
}

export type ContentExtension = ReturnType<typeof defineContentSchema>
export type NodeName = keyof ExtractNodes<ContentExtension> & string
export type MarkName = keyof ExtractMarks<ContentExtension> & string

/** The block node names that carry durable identity in the editor. */
export const BLOCK_NODE_NAMES = IDENTIFIED_BLOCKS satisfies readonly NodeName[]

/** A body without its blocks' identity, provenance and layer: for comparing and hashing
 *  CONTENT, which none of them is part of (an id the editor mints changes nothing a reader
 *  sees, and neither does where a block's words come from). */
export function withoutIdentity(body: JsonNode): JsonNode {
	const { attrs, content, ...rest } = body
	const out: JsonNode = { ...rest }
	if (attrs) {
		const { blockId: _id, source: _source, layer: _layer, ...kept } = attrs
		if (Object.keys(kept).length > 0) out.attrs = kept
	}
	if (content) out.content = content.map(withoutIdentity)
	return out
}

function buildSchema(): Schema {
	const schema = defineContentSchema().schema
	if (!schema) throw new Error('[content] the content extension declares no schema')
	return schema
}

/** The ProseMirror schema, for the server and the seed. The editor never uses this
 *  directly: it unions `defineContentSchema()` into its own extension. */
export const contentSchema: Schema = buildSchema()

/** The JSON form of a node, as stored in `sections.body_json` and served by the API. */
/** A body as the editor would hold it: parsed against the schema (which fills every
 *  attribute's default) and written back. Seeds store this form, so a section's first open
 *  in its room finds the row already equal to the live doc and writes nothing. */
export function normalBody(body: JsonNode): JsonNode {
	return jsonOf(parseBody(body))
}

/** One block in the schema's normal form, checked: what `normalBody` is for a body, for a
 *  block that cannot stand in a document of its own (a table row a pathway added). */
export function normalNode(node: JsonNode): JsonNode {
	const parsed = PmNode.fromJSON(contentSchema, node)
	parsed.check()
	return jsonOf(parsed)
}

/** An attribute's value as JSON: the schema's own are scalars; a table cell's column
 *  widths are a list. */
export type JsonAttr =
	| string
	| number
	| boolean
	| null
	| JsonAttr[]
	| { [key: string]: JsonAttr | undefined }

/** Nodes held as an attribute's value (a note's Word-set words): their plain JSON. */
export const nodesAsAttr = (nodes: readonly JsonNode[]): JsonAttr[] =>
	JSON.parse(JSON.stringify(nodes)) as JsonAttr[]

export interface JsonNode {
	type: NodeName
	attrs?: Record<string, JsonAttr>
	content?: JsonNode[]
	text?: string
	marks?: JsonMark[]
}

export interface JsonMark {
	type: MarkName
	attrs?: Record<string, JsonAttr>
}

const isNodeName = (name: string): name is NodeName => name in contentSchema.nodes
const isMarkName = (name: string): name is MarkName => name in contentSchema.marks

function jsonAttr(value: unknown, where: string): JsonAttr {
	if (
		value === null ||
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean'
	)
		return value
	if (Array.isArray(value)) return value.map((v) => jsonAttr(v, where))
	// A note's Word-set words: inline nodes as plain JSON objects.
	if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>)
				.filter(([, v]) => v !== undefined)
				.map(([k, v]) => [k, jsonAttr(v, where)]),
		)
	throw new Error(`[content] ${where} holds an attribute that is not JSON: ${String(value)}`)
}

/** Attributes a node writes only when set. */
const OMITTED_WHEN_NULL = new Set([
	'blockId',
	'source',
	'layer',
	'content',
	'authorDate',
	'letter',
	'by',
])

function jsonAttrs(
	attrs: Readonly<Record<string, unknown>>,
	where: string,
): Record<string, JsonAttr> | undefined {
	// A block without an id, a source or a layer writes none of them, a note without its
	// Word-set words no `content`, a citation Word numbered itself no `authorDate`, a review
	// mark whose author is not known no `by`, an entry whose address is not a slot no
	// `urlSlot` and one with nothing after its title no `afterTitle`, so bodies read as they
	// did before.
	const entries = Object.entries(attrs).filter(
		([k, v]) =>
			!(OMITTED_WHEN_NULL.has(k) && v === null) &&
			!(k === 'urlSlot' && v !== true) &&
			!(k === 'afterTitle' && v === '') &&
			!(k === 'textDirection' && v === ''),
	)
	return entries.length === 0
		? undefined
		: Object.fromEntries(entries.map(([k, v]) => [k, jsonAttr(v, where)]))
}

/**
 * A node as JSON, typed: ProseMirror's own `toJSON` returns `any`. Built key for key as
 * ProseMirror writes it — type, attrs, content, marks, text, and attrs in the schema's
 * order — so a body written through here hashes as it always has.
 */
export function jsonOf(node: PmNode): JsonNode {
	const name = node.type.name
	if (!isNodeName(name)) throw new Error(`[content] "${name}" is not a node of the content schema`)
	const json: JsonNode = { type: name }
	const attrs = jsonAttrs(node.attrs, name)
	if (attrs) json.attrs = attrs
	if (node.content.size > 0) {
		const content: JsonNode[] = []
		node.content.forEach((child) => {
			content.push(jsonOf(child))
		})
		json.content = content
	}
	if (node.marks.length > 0)
		json.marks = node.marks.map((mark): JsonMark => {
			const markName = mark.type.name
			if (!isMarkName(markName))
				throw new Error(`[content] "${markName}" is not a mark of the content schema`)
			const markAttrs = jsonAttrs(mark.attrs, markName)
			return markAttrs ? { type: markName, attrs: markAttrs } : { type: markName }
		})
	if (node.isText && node.text !== undefined) json.text = node.text
	return json
}

/** Parses stored JSON into a node and checks it against the schema; throws if malformed. */
export function parseBody(json: unknown): PmNode {
	const node = PmNode.fromJSON(contentSchema, json)
	node.check()
	return node
}

export const emptyBody = (): JsonNode => ({ type: 'doc', content: [{ type: 'paragraph' }] })

/** True when the JSON is a body the content schema accepts — a checked guard, so loose
 *  JSON from the wire (the public API) becomes a typed node without a cast. */
export const isContentNode = (value: unknown): value is JsonNode => {
	try {
		parseBody(value)
		return true
	} catch {
		return false
	}
}

export const contentNode = (value: unknown): JsonNode | null =>
	isContentNode(value) ? value : null
