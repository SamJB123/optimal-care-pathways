/**
 * A pathway or template as its readers get it — the published edition (/p/{slug}), an
 * earlier edition (/p/{slug}/v/{n}), or the draft as publishing it now would give it
 * (/d/{id}/preview) — in the reading frame, so a preview is exactly what publishing gives.
 * The spine is the document's own: its front matter's parts, Steps 1–7 by number, its back
 * matter, the References. Each part is a chapter (an h2), each of its sections an h3,
 * deeper ones h4; every heading carries the section's address as its id, so a link to a
 * section lands on it.
 */

import type { DocsNavItem } from '@aicolab/ui-solid'
import type { JSX } from '@solidjs/web'
import { createMemo, For, Show, useContext } from 'solid-js'
import { hasBody } from '#/api/compose-display.ts'
import type { NumberedReference } from '#/api/published.ts'
import { CitationInline, DerivedContext } from '#/content/blocks.tsx'
import {
	type DerivedView,
	type PopulationConsideration,
	sectionLabels,
	stepNumberOfAddress,
	timeframeRows,
} from '#/content/derived.ts'
import type { SectionNote } from '#/content/notes.ts'
import { ReferenceList } from '#/content/references.tsx'
import { RenderedBody } from '#/content/render.tsx'
import type { JsonNode } from '#/content/schema.ts'
import { linkedBlocks, type PrincipleAddresses } from '#/content/typed-links.ts'
import { numberLabel } from '#/lib/labels.ts'
import { glossaryView } from '#/template/glossary.ts'
import { holdsReferences } from '#/template/references-part.ts'
import { ReadingFrame } from './ReadingFrame.tsx'

export interface ReadingSection {
	address: string
	/** The section's stable key, by which cross-references find it. */
	key?: string | null
	parentAddress: string | null
	printedNumber: string | null
	title: string | null
	titleCitations: string[]
	ownership: 'shared' | 'owned'
	body: JsonNode | null
	/** A template's notes, printed where they stood (decision 177); none for a pathway. */
	notes?: readonly SectionNote[]
}

export interface ReadingModel {
	title: string
	/** What the document is: "Cancer-specific pathway", "Core template". */
	kicker: string
	/** "Second edition · 1 June 2021", or the draft's line. */
	editionLine: string
	/** What changed in this edition. */
	releaseNotes: string | null
	sections: ReadingSection[]
	references: NumberedReference[]
	/** How the document prints its citations (V-8); numbered when absent. */
	citationStyle?: 'numbered' | 'author-date'
	/** The Principles' population panels (P-4), by the note each stands in place of. */
	panels?: Record<string, PopulationConsideration[]>
	/** The Principles' sections by key (P-5): where a link to a Principle goes now. */
	principles?: PrincipleAddresses | null
}

/** How many ancestors a section has, by its parent's address. */
export function depthOf(address: string, parentOf: Map<string, string | null>): number {
	let depth = 0
	let parent = parentOf.get(address) ?? null
	while (parent !== null && depth < 6) {
		depth++
		parent = parentOf.get(parent) ?? null
	}
	return depth
}

/** A top-level part's spine entry: its step number, or a quiet rule (the References part's
 *  pilcrow), and its words. */
export function spineEntry(
	s: Pick<ReadingSection, 'address' | 'key' | 'title'>,
	stepOf: (address: string) => number | null = stepNumberOfAddress,
): DocsNavItem {
	const step = stepOf(s.address)
	const title = s.title ?? s.address
	// A step part's title repeats its number ("Step 4: Treatment"); the mark carries it.
	return {
		href: `#${s.address}`,
		mark: step !== null ? String(step) : holdsReferences(s.key) ? '¶' : '·',
		label: step !== null ? title.replace(/^Step\s+\d+\s*:\s*/i, '') : title,
	}
}

export function ReadingDocument(props: {
	document: ReadingModel
	accent: string | null
	draft?: boolean
	links?: JSX.Element
	aside?: JSX.Element
	/** The pathway this reading belongs to (decision 178): the page's own, or the one the
	 *  reader came from. */
	pathway?: string | null
	/** A part's step, for its spine mark: by its number address unless the page reads it
	 *  otherwise (a guide's steps, Q-4). */
	stepOf?: (address: string) => number | null
	/** The frame's own class (the guide's). */
	frameClass?: string
}) {
	const parentOf = createMemo(
		() => new Map(props.document.sections.map((s) => [s.address, s.parentAddress])),
	)
	const derived = createMemo(
		(): DerivedView => ({
			referenceNumbers: Object.fromEntries(props.document.references.map((r) => [r.id, r.number])),
			citationStyle: props.document.citationStyle ?? 'numbered',
			referenceLabels: Object.fromEntries(
				props.document.references.flatMap((r) => (r.label ? [[r.id, r.label] as const] : [])),
			),
			timeframes: timeframeRows(
				props.document.sections.map((s) => ({
					stepNumber: stepNumberOfAddress(s.address),
					address: s.address,
					printedNumber: s.printedNumber,
					title: s.title,
					body: s.body,
				})),
			),
			map: null,
			sections: sectionLabels(props.document.sections),
			pathway: props.pathway ?? null,
			...(props.document.panels ? { panels: props.document.panels } : {}),
			// Typed links (P-5): a Principle's section where the Principles have it; a block a
			// cross-reference lands on draws its anchor.
			principles: props.document.principles ?? null,
			// The glossary (V-5): where each term link goes; its entries draw anchors.
			glossary: glossaryView(props.document.sections).glossary,
			anchors: [
				...linkedBlocks(props.document.sections.map((s) => s.body)),
				...glossaryView(props.document.sections).anchors,
			],
		}),
	)
	// The References list prints under the template's own References heading; a document
	// without that part gets one after its last section.
	const listPart = createMemo(
		() =>
			props.document.sections.find((s) => s.parentAddress === null && holdsReferences(s.key))
				?.address ?? null,
	)
	const listAtEnd = () => listPart() === null && props.document.references.length > 0
	// Imported covers often repeat the title over an empty paragraph. Keep
	// the original address on the imprint, without an empty chapter in the
	// text and contents. Leave any content or linked block in place.
	const cover = createMemo(() => {
		const { title, sections } = props.document
		const first = sections[0]
		if (
			!first ||
			first.parentAddress !== null ||
			first.title?.trim().toLowerCase() !== title.trim().toLowerCase() ||
			first.printedNumber ||
			first.titleCitations.length ||
			first.notes?.length ||
			holdsReferences(first.key) ||
			sections.some((s) => s.parentAddress === first.address) ||
			(first.body && first.body.type !== 'doc') ||
			first.body?.content?.some(
				(block) =>
					hasBody(block) ||
					(typeof block.attrs?.blockId === 'string' &&
						derived().anchors?.includes(block.attrs.blockId)),
			)
		)
			return undefined
		return first.address
	})
	const chapters = createMemo(() =>
		cover() ? props.document.sections.slice(1) : props.document.sections,
	)
	const spine = createMemo((): DocsNavItem[] => [
		...chapters()
			.filter((s) => s.parentAddress === null)
			.map((s) => spineEntry(s, props.stepOf)),
		...(listAtEnd() ? [{ href: '#references', mark: '¶', label: 'References' }] : []),
	])
	return (
		<ReadingFrame
			{...(props.frameClass ? { class: props.frameClass } : {})}
			accent={props.accent}
			nav={spine()}
			navLabel="The pathway"
			kicker={props.document.kicker}
			title={props.document.title}
			titleId={cover()}
			editionLine={props.document.editionLine}
			note={props.document.releaseNotes}
			links={props.links}
			aside={props.aside}
			draft={props.draft}
		>
			<DerivedContext value={derived}>
				<For each={chapters()}>
					{(section) => (
						<ReadingSectionView
							section={section}
							depth={depthOf(section.address, parentOf())}
							references={section.address === listPart() ? props.document.references : undefined}
						/>
					)}
				</For>
				<Show when={listAtEnd()}>
					<section class="ocp-published-section ocp-published-references" data-depth="0">
						<h2 class="ocp-published-title" id="references">
							References
						</h2>
						<ReferenceList references={props.document.references} />
					</section>
				</Show>
			</DerivedContext>
		</ReadingFrame>
	)
}

/** One section, its heading at the level its depth gives it; the template's References part
 *  with the list under its heading. */
function ReadingSectionView(props: {
	section: ReadingSection
	depth: number
	references?: NumberedReference[] | undefined
}) {
	const derived = useContext(DerivedContext)
	const content = () => (
		<>
			<Show when={props.section.printedNumber}>
				{(n) => <span class="ocp-published-number">{numberLabel(n())} </span>}
			</Show>
			{props.section.title ?? props.section.address}
			<Show when={props.section.titleCitations.length > 0}>
				<span class="ocp-published-citations">
					<For each={props.section.titleCitations}>
						{(id) => <CitationInline referenceId={id} />}
					</For>
				</span>
			</Show>
		</>
	)
	return (
		<section
			class={
				props.references
					? 'ocp-published-section ocp-published-references'
					: 'ocp-published-section'
			}
			data-depth={props.depth}
			data-ownership={props.section.ownership}
		>
			<Show
				when={props.depth === 0}
				fallback={
					<Show
						when={props.depth === 1}
						fallback={
							<h4 class="ocp-published-title" id={props.section.address}>
								{content()}
							</h4>
						}
					>
						<h3 class="ocp-published-title" id={props.section.address}>
							{content()}
						</h3>
					</Show>
				}
			>
				<h2 class="ocp-published-title" id={props.section.address}>
					{content()}
				</h2>
			</Show>
			<Show when={props.section.body}>
				{(body) => <RenderedBody body={body()} derived={derived()} notes={props.section.notes} />}
			</Show>
			<Show when={props.references?.length ? props.references : null}>
				{(references) => <ReferenceList references={references()} />}
			</Show>
		</section>
	)
}
