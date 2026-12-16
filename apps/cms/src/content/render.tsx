/**
 * The Solid renderer over a body's JSON (decision 77): every read-only view of a
 * section — the step page's shared sections, the review page, the hub — paints a body
 * with the SAME block components the editor's node views use (content/blocks.tsx), so
 * view and edit look alike and the derived views (citation numbers, the timeframe
 * snapshot) are computed once and read through context. Renders on the server too:
 * nothing here touches the DOM.
 *
 * ProseKit's own nodes (paragraph, heading, list, table, image, …) are written out as
 * their `toDOM` would write them, so the CSS that dresses the editor dresses this too.
 */

import { Dynamic, type JSX } from '@solidjs/web'
import { createContext, For, Match, Show, Switch, untrack, useContext } from 'solid-js'
import { publishedSectionHref, withReadingPathway } from '#/lib/hrefs.ts'
import type { BlockTarget } from './block-refs.ts'
import {
	BannerBlock,
	BoxBlock,
	CarePointBlock,
	CitationInline,
	ColumnBlock,
	ColumnsBlock,
	DerivedContext,
	FootnoteInline,
	GuidanceBlock,
	type GuidanceMode,
	GuidanceModeContext,
	isSpacerColumn,
	PathwayMapBlock,
	ResourceBlock,
	ResourceListBlock,
	SectionRefInline,
	TimeframeBlock,
	TimeframeSnapshotBlock,
	textAlignOf,
	VariantBlock,
	VariantsBlock,
} from './blocks.tsx'
import { type DerivedView, emptyDerived, type PopulationConsideration } from './derived.ts'
import type { SectionNote } from './notes.ts'
import {
	boxAttrsOf,
	citationAsSet,
	guidanceAttrsOf,
	type JsonMark,
	type JsonNode,
} from './schema.ts'
import { TableViewport } from './TableViewport.tsx'
import { linkHref, readingHref, sectionLinkTarget } from './typed-links.ts'
// The body's own styles travel with the renderer: a page that renders a body (the
// review page, the hub) gets them without mounting an editor. The list sheet is the
// one the editor uses (prosekit's, which draws the bullet itself), never the flat-list
// stock sheet beside it: both at once draw two bullets.
import '@prosekit/extensions/list/style.css'
import '#/editors/section.css'

/** A body, rendered. `derived` is the page's derived view; without it citations show
 *  '?' and the snapshot is empty. `notes`, where a page prints the template as written
 *  (its own published page, its review), are printed where they stood (decision 177);
 *  everywhere else they are the margin's. */
export function RenderedBody(props: {
	body: JsonNode
	derived?: DerivedView
	guidance?: GuidanceMode
	notes?: readonly SectionNote[]
}) {
	// Where guidance shows is a constant of the document a body belongs to.
	const guidance = untrack(() => props.guidance ?? 'inline')
	const placed = untrack(() => notesByAnchor(props.notes ?? []))
	return (
		<DerivedContext value={() => props.derived ?? emptyDerived()}>
			<GuidanceModeContext value={guidance}>
				<NotesContext value={placed}>
					<div class="ocp-body ocp-body-static" data-guidance={guidance}>
						<NoteBlocks notes={placed.get(null)?.in ?? []} />
						<Blocks nodes={props.body.content ?? []} />
					</div>
				</NotesContext>
			</GuidanceModeContext>
		</DerivedContext>
	)
}

/** Notes by the block they stand beside, and where; null for the whole section. */
type PlacedNotes = Map<
	string | null,
	{ before: SectionNote[]; after: SectionNote[]; in: SectionNote[] }
>

function notesByAnchor(notes: readonly SectionNote[]): PlacedNotes {
	const out: PlacedNotes = new Map()
	for (const n of notes) {
		const at = out.get(n.anchor) ?? { before: [], after: [], in: [] }
		at[n.anchor === null ? 'in' : n.at].push(n)
		out.set(n.anchor, at)
	}
	return out
}

const NotesContext = createContext<PlacedNotes>(new Map())

/** A template's notes, printed as its guidance. A note inside its block (a prompt, or the
 *  only thing in a box) prints just before the block. */
function NoteBlocks(props: { notes: readonly SectionNote[] }) {
	const derived = useContext(DerivedContext)
	return (
		<For each={props.notes}>
			{(n) => (
				// The Principles' note that marks a population panel stands as the panel (P-4).
				<Show
					when={derived().panels?.[n.id]}
					fallback={
						<GuidanceBlock
							attrs={guidanceAttrsOf({ done: n.done, doneBy: n.doneBy, doneAt: n.doneAt })}
						>
							<Blocks nodes={n.content} />
						</GuidanceBlock>
					}
				>
					{(entries) => <PopulationPanel entries={entries()} />}
				</Show>
			)}
		</For>
	)
}

/**
 * A principle's population panel (P-4): each published population pathway's considerations
 * for the principle, headed by the pathway and linked to its section. A new population
 * pathway joins at its first publish.
 */
function PopulationPanel(props: { entries: PopulationConsideration[] }) {
	return (
		<aside class="ocp-population-panel" aria-label="Population-based considerations">
			<p class="ocp-population-panel-title">Population-based considerations</p>
			<Show
				when={props.entries.length > 0}
				fallback={
					<p class="ocp-population-panel-empty">
						Each population pathway’s considerations for this principle appear here as it publishes.
					</p>
				}
			>
				<For each={props.entries}>
					{(e) => (
						<section class="ocp-population-panel-entry">
							<p class="ocp-population-panel-pathway">
								<a href={e.href}>{e.title}</a>
							</p>
							<Show when={e.body}>{(b) => <Blocks nodes={b().content ?? []} />}</Show>
						</section>
					)}
				</For>
			</Show>
		</aside>
	)
}

function Blocks(props: { nodes: JsonNode[] }) {
	const notes = useContext(NotesContext)
	const derived = useContext(DerivedContext)
	return (
		<For each={props.nodes}>
			{(node, i) => {
				const id = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null
				const here = id ? notes.get(id) : undefined
				// A block a cross-reference lands on (P-5) draws its anchor.
				const anchored = () => id !== null && (derived().anchors?.includes(id) ?? false)
				return (
					<>
						<Show when={anchored()}>
							<span id={id ?? undefined} class="ocp-block-anchor" />
						</Show>
						<Show when={here}>{(h) => <NoteBlocks notes={[...h().before, ...h().in]} />}</Show>
						<Block node={node} next={props.nodes[i() + 1]} />
						<Show when={here}>{(h) => <NoteBlocks notes={h().after} />}</Show>
					</>
				)
			}}
		</For>
	)
}

/** The plain text of a node's inline content. */
const plainText = (node: JsonNode): string =>
	node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(plainText).join('')

/** A paragraph that captions the figure after it ("Figure 2: …", "Table A1 …"): on
 *  paper the two stay together (print.css). */
const isCaption = (node: JsonNode, next: JsonNode | undefined): boolean =>
	node.type === 'paragraph' &&
	next?.type === 'image' &&
	/^\s*(figure|table|diagram)\s+[a-z]?\d/i.test(plainText(node))

const str = (value: unknown, fallback = ''): string =>
	typeof value === 'string' ? value : fallback
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null)

const alignStyle = (attrs: JsonNode['attrs']): JSX.CSSProperties | undefined => {
	const align = textAlignOf(attrs?.textAlign)
	return align ? { 'text-align': align } : undefined
}

function Block(props: { node: JsonNode; next?: JsonNode }) {
	const attrs = () => props.node.attrs ?? {}
	const children = () => props.node.content ?? []
	return (
		<Switch fallback={<Blocks nodes={children()} />}>
			<Match when={props.node.type === 'paragraph'}>
				<p
					style={alignStyle(attrs())}
					data-caption={isCaption(props.node, props.next) ? '' : undefined}
				>
					<Inline nodes={children()} />
				</p>
			</Match>
			<Match when={props.node.type === 'heading'}>
				<Dynamic component={`h${num(attrs().level) ?? 1}`} style={alignStyle(attrs())}>
					<Inline nodes={children()} />
				</Dynamic>
			</Match>
			<Match when={props.node.type === 'blockquote'}>
				<blockquote>
					<Blocks nodes={children()} />
				</blockquote>
			</Match>
			<Match when={props.node.type === 'horizontalRule'}>
				<div class="prosekit-horizontal-rule">
					<hr />
				</div>
			</Match>
			<Match when={props.node.type === 'pageBreak'}>
				<div class="prosekit-horizontal-rule prosekit-page-break">
					<hr />
				</div>
			</Match>
			<Match when={props.node.type === 'image'}>
				<img src={str(attrs().src)} alt={str(attrs().alt)} />
			</Match>
			<Match when={props.node.type === 'list'}>
				<ListBlock node={props.node} />
			</Match>
			<Match when={props.node.type === 'table'}>
				<TableViewport>
					<table>
						<colgroup>
							<For each={columnWidths(props.node)}>
								{(width) => <col style={width ? { width: `${width}px` } : undefined} />}
							</For>
						</colgroup>
						<tbody>
							<For each={children()}>
								{(row) => (
									<tr>
										<For each={row.content ?? []}>{(cell) => <Cell node={cell} />}</For>
									</tr>
								)}
							</For>
						</tbody>
					</table>
				</TableViewport>
			</Match>
			<Match when={props.node.type === 'box'}>
				<BoxBlock attrs={boxAttrsOf(attrs())}>
					<Blocks nodes={children()} />
				</BoxBlock>
			</Match>
			<Match when={props.node.type === 'banner'}>
				<BannerBlock attrs={{ tone: attrs().tone === 'sub' ? 'sub' : 'band' }}>
					<Inline nodes={children()} />
				</BannerBlock>
			</Match>
			<Match when={props.node.type === 'guidance'}>
				<GuidanceBlock attrs={guidanceAttrsOf(attrs())}>
					<Blocks nodes={children()} />
				</GuidanceBlock>
			</Match>
			<Match when={props.node.type === 'timeframe'}>
				<TimeframeBlock attrs={{}}>
					<Blocks nodes={children()} />
				</TimeframeBlock>
			</Match>
			<Match when={props.node.type === 'carePoint'}>
				<CarePointBlock attrs={{ textAlign: textAlignOf(attrs().textAlign) }}>
					<Inline nodes={children()} />
				</CarePointBlock>
			</Match>
			<Match when={props.node.type === 'variants'}>
				<VariantsBlock attrs={{}}>
					<Blocks nodes={children()} />
				</VariantsBlock>
			</Match>
			<Match when={props.node.type === 'variant'}>
				<VariantBlock attrs={{}}>
					<Blocks nodes={children()} />
				</VariantBlock>
			</Match>
			<Match when={props.node.type === 'figureRow'}>
				<div data-ocp="figureRow">
					<Blocks nodes={children()} />
				</div>
			</Match>
			<Match when={props.node.type === 'columns'}>
				<ColumnsBlock attrs={{}}>
					<Blocks nodes={children()} />
				</ColumnsBlock>
			</Match>
			<Match when={props.node.type === 'column'}>
				<ColumnBlock attrs={{}} empty={isSpacerColumn(props.node)}>
					<Blocks nodes={children()} />
				</ColumnBlock>
			</Match>
			<Match when={props.node.type === 'resourceList'}>
				<ResourceListBlock attrs={{}}>
					<Blocks nodes={children()} />
				</ResourceListBlock>
			</Match>
			<Match when={props.node.type === 'resource'}>
				<ResourceBlock attrs={{ title: str(attrs().title), url: str(attrs().url) }}>
					<Blocks nodes={children()} />
				</ResourceBlock>
			</Match>
			<Match when={props.node.type === 'timeframeSnapshot'}>
				<TimeframeSnapshotBlock />
			</Match>
			<Match when={props.node.type === 'blockRef'}>
				<ReferencedBlock refId={str(attrs().ref)} />
			</Match>
			<Match when={props.node.type === 'pathwayMap'}>
				<PathwayMapBlock />
			</Match>
		</Switch>
	)
}

/** A block shown by reference (L-8), as the page's derived view holds it. */
function ReferencedBlock(props: { refId: string }) {
	const derived = useContext(DerivedContext)
	return <ShownBlock target={derived().blocks?.[props.refId]} />
}

/**
 * A block of the document's own shown where a reference stands (L-8): the block itself,
 * marked as shown from the section that holds it; or, its block gone, a note saying so (the
 * publish gate lists it). The editor's view of a reference draws the same.
 */
export function ShownBlock(props: { target: BlockTarget | null | undefined; loading?: boolean }) {
	return (
		<div class="ocp-block-ref" data-ocp="blockRef">
			<Show
				when={props.target}
				fallback={
					<p class="ocp-block-ref-from">
						{props.loading
							? 'Reading the block shown here…'
							: 'The block shown here is no longer in the document.'}
					</p>
				}
			>
				{(t) => (
					<>
						<Block node={t().node} />
						<p class="ocp-block-ref-from">Shown from {t().title ?? t().address}</p>
					</>
				)}
			</Show>
		</div>
	)
}

/** prosemirror-flat-list's DOM: the item element, its marker, its content. */
function ListBlock(props: { node: JsonNode }) {
	const attrs = () => props.node.attrs ?? {}
	const kind = () => str(attrs().kind, 'bullet')
	const order = () => num(attrs().order)
	const icon = () => str(attrs().icon)
	const style = (): JSX.CSSProperties | undefined => {
		const out: JSX.CSSProperties = {}
		if (order() !== null) out['--prosemirror-flat-list-order'] = String(order())
		if (icon()) out['--ocp-list-icon'] = `url("${encodeURI(icon())}")`
		return Object.keys(out).length > 0 ? out : undefined
	}
	return (
		<div
			class="prosemirror-flat-list"
			data-list-kind={kind()}
			data-list-order={order() === null ? undefined : String(order())}
			data-list-collapsable={(props.node.content?.length ?? 0) >= 2 ? '' : undefined}
			data-point-of-care={attrs().pointOfCare === true ? 'true' : undefined}
			data-negated={attrs().negated === true ? 'true' : undefined}
			style={style()}
		>
			<div class="list-marker list-marker-click-target" contenteditable="false" />
			<div class="list-content">
				<Blocks nodes={props.node.content ?? []} />
			</div>
		</div>
	)
}

/** The widths a table's columns were dragged to in the editor (prosemirror-tables'
 *  `colwidth`, in px, on the first row's cells), or null for a column that keeps its
 *  share of the table. */
export function columnWidths(table: JsonNode): (number | null)[] {
	const out: (number | null)[] = []
	for (const cell of table.content?.[0]?.content ?? []) {
		const span = num(cell.attrs?.colspan) ?? 1
		const widths = cell.attrs?.colwidth
		for (let i = 0; i < span; i++) {
			const width = Array.isArray(widths) ? widths[i] : null
			out.push(typeof width === 'number' && width > 0 ? width : null)
		}
	}
	return out
}

function Cell(props: { node: JsonNode }) {
	const attrs = () => props.node.attrs ?? {}
	const background = () => str(attrs().background) || undefined
	return (
		<Dynamic
			component={props.node.type === 'tableHeaderCell' ? 'th' : 'td'}
			colspan={num(attrs().colspan) ?? undefined}
			rowspan={num(attrs().rowspan) ?? undefined}
			data-background={background()}
			data-ui-color-base={background()}
			data-ui-color-variant={background() ? 'soft' : undefined}
			data-text-direction={str(attrs().textDirection) || undefined}
		>
			<Blocks nodes={props.node.content ?? []} />
		</Dynamic>
	)
}

/** Inline content: text under its marks (first mark outermost, as ProseMirror
 *  serialises), and the inline atoms. */
export function Inline(props: { nodes: JsonNode[] }) {
	const printed = () => printedAddresses(props.nodes)
	return (
		<For each={props.nodes}>
			{(node, i) => (
				<Switch>
					<Match when={node.type === 'text'}>
						<Marked marks={node.marks ?? []} index={0} text={node.text ?? ''} printed={printed()} />
					</Match>
					<Match when={node.type === 'hardBreak'}>
						<br />
					</Match>
					<Match when={node.type === 'citation'}>
						<CitationInline
							referenceId={str(node.attrs?.referenceId)}
							joined={props.nodes[i() - 1]?.type === 'citation'}
							closes={props.nodes[i() + 1]?.type !== 'citation'}
							asSet={citationAsSet(node.attrs)}
							lettered={!!node.attrs?.letter}
						/>
					</Match>
					<Match when={node.type === 'sectionRef'}>
						<SectionRefInline
							sectionKey={str(node.attrs?.key)}
							address={str(node.attrs?.address)}
							form={node.attrs?.form === 'number' ? 'number' : 'label'}
						/>
					</Match>
					<Match when={node.type === 'footnote'}>
						<FootnoteInline text={str(node.attrs?.text)} />
					</Match>
					<Match when={node.type === 'mention'}>
						<span data-id={str(node.attrs?.id)} data-mention={str(node.attrs?.kind)}>
							{str(node.attrs?.value)}
						</span>
					</Match>
					<Match when={node.type === 'image'}>
						<img src={str(node.attrs?.src)} alt={str(node.attrs?.alt)} />
					</Match>
				</Switch>
			)}
		</For>
	)
}

/** An address with the scheme, a leading "www.", a trailing slash and case set aside,
 *  so that "www.allg.org.au" and "http://allg.org.au/" are the same one. */
const plainAddress = (s: string): string =>
	s
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/^www\./, '')
		.replace(/\/$/, '')

/** Whether a link's words are its own address. */
const sameAddress = (text: string, href: string): boolean =>
	href !== '' && plainAddress(text) === plainAddress(href)

/** The addresses a run of inline content prints in words of their own — a legacy
 *  import writes "the Cancer Council website <www.cancer.org.au/OCP>", two links to one
 *  address — so that on paper the first link is not followed by the address a second
 *  time (print.css). */
const printedAddresses = (nodes: readonly JsonNode[]): ReadonlySet<string> => {
	const out = new Set<string>()
	for (const node of nodes) {
		if (node.type !== 'text') continue
		const link = node.marks?.find((m) => m.type === 'link')
		const href = str(link?.attrs?.href)
		if (link && sameAddress(node.text ?? '', href)) out.add(plainAddress(href))
	}
	return out
}

/** Who made a review mark (L-4), where known. */
const changeBy = (mark: JsonMark): 'core' | 'pathway' | undefined =>
	mark.attrs?.by === 'core' || mark.attrs?.by === 'pathway' ? mark.attrs.by : undefined

/** A review mark's author, said when pointed at. */
const changeTitle = (mark: JsonMark, what: 'added' | 'removed'): string | undefined => {
	const by = changeBy(mark)
	return by === 'core'
		? `Core ${what} this: published for every pathway`
		: by === 'pathway'
			? `This pathway ${what} this`
			: undefined
}

function Marked(props: {
	marks: JsonMark[]
	index: number
	text: string
	printed: ReadonlySet<string>
}) {
	const mark = () => props.marks[props.index]
	const inner = () => (
		<Marked marks={props.marks} index={props.index + 1} text={props.text} printed={props.printed} />
	)
	// The pathway this reading belongs to (decision 178): links to other published
	// documents carry it, and a link into "the pathway" resolves to it.
	const derived = useContext(DerivedContext)
	const pathway = () => derived().pathway ?? null
	const hrefOf = (href: string) => {
		const p = pathway()
		return readingHref(p ? withReadingPathway(href, p) : href, derived())
	}
	return (
		<Show when={mark()} fallback={props.text}>
			{(m) => (
				<Switch fallback={inner()}>
					<Match when={m().type === 'bold'}>
						<strong>{inner()}</strong>
					</Match>
					<Match when={m().type === 'italic'}>
						<em>{inner()}</em>
					</Match>
					<Match when={m().type === 'underline'}>
						<u>{inner()}</u>
					</Match>
					<Match when={m().type === 'strike'}>
						<s>{inner()}</s>
					</Match>
					<Match when={m().type === 'superscript'}>
						<sup>{inner()}</sup>
					</Match>
					<Match when={m().type === 'subscript'}>
						<sub>{inner()}</sub>
					</Match>
					<Match when={m().type === 'pathwayLink'}>
						<a
							data-ocp="pathway"
							href={(() => {
								const p = pathway()
								return p ? publishedSectionHref(p, str(m().attrs?.address)) : str(m().attrs?.href)
							})()}
						>
							{inner()}
						</a>
					</Match>
					<Match when={m().type === 'link'}>
						<a
							// A Principle's section by its key as the Principles stand (P-5).
							href={hrefOf(linkHref(m(), derived().principles))}
							target={str(m().attrs?.target) || undefined}
							rel={str(m().attrs?.rel) || undefined}
							// Words that are the address itself, or words whose address the same run
							// prints in a link of its own: on paper the address is not written a second
							// time after them (print.css).
							data-url-text={
								sameAddress(props.text, str(m().attrs?.href)) ||
								props.printed.has(plainAddress(str(m().attrs?.href)))
									? ''
									: undefined
							}
						>
							{inner()}
						</a>
					</Match>
					<Match when={m().type === 'term'}>
						{/* A term linked to its glossary entry (V-5), where the glossary defines it. */}
						<Show
							when={derived().glossary?.[str(m().attrs?.term)]}
							fallback={
								<span data-ocp="term" data-term={str(m().attrs?.term)}>
									{inner()}
								</span>
							}
						>
							{(entry) => (
								<a
									data-ocp="term"
									class="ocp-term"
									href={readingHref(
										entry().blockId ? `#${entry().blockId}` : '#glossary',
										derived(),
									)}
									title={entry().definition}
								>
									{inner()}
								</a>
							)}
						</Show>
					</Match>
					<Match when={m().type === 'placeholder'}>
						<mark
							data-ocp="placeholder"
							data-label={str(m().attrs?.label)}
							data-ui-color-base="warning"
							data-ui-color-variant="soft"
						>
							{inner()}
						</mark>
					</Match>
					<Match when={m().type === 'note'}>
						<span data-ocp="note">{inner()}</span>
					</Match>
					<Match when={m().type === 'instruction'}>
						<span data-ocp="instruction">{inner()}</span>
					</Match>
					<Match when={m().type === 'sectionLink'}>
						{/* Its section by key as the document stands, at its block (P-5). */}
						<a
							data-ocp="section"
							data-address={sectionLinkTarget(m(), derived().sections).address}
							href={readingHref(sectionLinkTarget(m(), derived().sections).href, derived())}
						>
							{inner()}
						</a>
					</Match>
					<Match when={m().type === 'insertion'}>
						<ins data-ocp="insertion" data-by={changeBy(m())} title={changeTitle(m(), 'added')}>
							{inner()}
						</ins>
					</Match>
					<Match when={m().type === 'deletion'}>
						<del data-ocp="deletion" data-by={changeBy(m())} title={changeTitle(m(), 'removed')}>
							{inner()}
						</del>
					</Match>
				</Switch>
			)}
		</Show>
	)
}
