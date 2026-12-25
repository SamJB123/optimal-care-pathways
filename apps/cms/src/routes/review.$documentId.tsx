/**
 * The fidelity review page (decisions 39, 55, S17; T-10): a core document read against the
 * template's Word file it was read from. Central members only. Three parts, on ui-solid's
 * WorkspaceShell:
 *
 * - the SPINE: the document's sections in outline order, grouped as the template is
 *   (front matter, Steps 1–7, back matter), the one being read marked; a click takes
 *   the reader there;
 * - the TEXT: every section rendered from its stored body, in reading order;
 * - the SOURCE: the section at the READING LINE — a third of the way down the screen,
 *   below the masthead — as the Word file sets it (editors/WordSource.tsx): its heading
 *   and the paragraphs under it, each with its Word id, held in view, so text and source
 *   sit side by side as the page scrolls.
 *
 * On a phone: one column, each section followed by its Word source behind a disclosure,
 * and a jump select in place of the spine. A section's source is read when it is first
 * shown, never all at once.
 */

import {
	AccordionItem,
	Notice,
	SelectControl,
	WorkspaceNavigation,
	WorkspaceNavigationGroup,
	WorkspaceNavigationItem,
	WorkspaceShell,
	WorkspaceStage,
} from '@aicolab/ui-solid'
import { createFileRoute } from '@tanstack/solid-router'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { Masthead } from '#/components/Masthead.tsx'
import { CitationInline, DerivedContext } from '#/content/blocks.tsx'
import { RenderedBody } from '#/content/render.tsx'
import { WordSource } from '#/editors/WordSource.tsx'
import { familyStyle } from '#/lib/family.ts'
import { numberLabel } from '#/lib/labels.ts'
import { homeLink, workspaceLink } from '#/lib/links.ts'
import { bandLabel, spineOf } from '#/lib/outline.ts'
import { requireSession } from '#/lib/require-session.ts'
import { type ReviewSectionRow, reviewSnapshot } from '#/server/documents.ts'
import './review.css'

export const Route = createFileRoute('/review/$documentId')({
	beforeLoad: requireSession,
	loader: async ({ params }) => reviewSnapshot({ data: { documentId: params.documentId } }),
	component: ReviewPage,
})

const anchorOf = (address: string) => `s-${address.replace(/[^a-z0-9]+/gi, '-')}`

/** A section as the spine and the source column name it: "1.1.2 Risk reduction strategies". */
const sectionLabel = (row: ReviewSectionRow): string =>
	[row.printedNumber ? numberLabel(row.printedNumber) : null, row.title ?? row.address]
		.filter(Boolean)
		.join(' ')

/** The Word paragraph a section's heading was read from: "Word ¶ 1A2B3C4D". */
const sourceLabel = (row: ReviewSectionRow): string => (row.source ? `Word ¶ ${row.source}` : '')

function ReviewPage() {
	const data = Route.useLoaderData()
	// The contents list is the template's own furniture, not a section to check (at the top
	// of a template, or inside its first part).
	const bands = createMemo(() =>
		spineOf(data().sections, (s) => s.address.split('/').at(-1) !== 'contents').filter(
			(band) => band.sections.length > 0,
		),
	)
	const rows = createMemo(() => bands().flatMap((band) => band.sections))
	const depthOf = createMemo(() => {
		const byId = new Map(data().sections.map((s) => [s.id, s]))
		const depth = (s: ReviewSectionRow): number => {
			let n = 0
			for (
				let at = s.parentId ? byId.get(s.parentId) : undefined;
				at;
				at = at.parentId ? byId.get(at.parentId) : undefined
			)
				n++
			return n
		}
		return new Map(data().sections.map((s) => [s.id, depth(s)]))
	})

	/** The section at the reading line; before the first heading reaches it, the first. */
	const [reading, setReading] = createSignal<string | null>(null)
	const current = createMemo(() => rows().find((r) => r.id === reading()) ?? rows()[0] ?? null)

	let shell: HTMLDivElement | undefined
	let source: HTMLElement | undefined
	/** After a jump the section chosen stays the one being read — a short one would
	 *  otherwise hand the line to the next — until the reader moves the page themselves
	 *  (the page's own settling as sections draw in is not the reader). */
	let held = false
	/** What the page holds in place while the sections around it draw in at their real
	 *  height (content-visibility): a jump's heading, or what the keyboard moved to. Held
	 *  until the reader moves the page themselves, as `held` is. */
	let kept: { element: HTMLElement; top: number } | null = null
	const keep = (element: HTMLElement) => {
		kept = { element, top: element.getBoundingClientRect().top }
	}

	const go = (row: ReviewSectionRow) => {
		const heading = document.getElementById(anchorOf(row.address))
		if (heading) {
			heading.scrollIntoView({ block: 'start' })
			keep(heading)
		}
		held = true
		setReading(row.id)
	}

	onSettled(() => {
		// The reading line: whichever section's top most recently passed it, read once a
		// frame while the page scrolls.
		let frame = 0
		const pick = () => {
			frame = 0
			if (!shell) return
			if (held) return
			const mast = document.querySelector('.ocp-mast')?.getBoundingClientRect().bottom ?? 0
			const line = mast + (window.innerHeight - mast) / 3
			let at: string | null = null
			for (const el of shell.querySelectorAll<HTMLElement>('.ocp-review-section')) {
				if (el.getBoundingClientRect().top <= line) at = el.dataset.sectionId ?? null
				else break
			}
			setReading(at)
		}
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(pick)
		}
		const release = () => {
			held = false
			kept = null
		}
		// Tab moves focus after its keydown has released the page: what it lands on is kept.
		const keepFocus = (event: FocusEvent) => {
			if (event.target instanceof HTMLElement && event.target.matches(':focus-visible'))
				keep(event.target)
		}
		const text = shell?.querySelector('.ocp-review-text')
		const settling = new ResizeObserver(() => {
			if (!kept?.element.isConnected) return
			const moved = kept.element.getBoundingClientRect().top - kept.top
			if (Math.abs(moved) >= 1) window.scrollBy(0, moved)
		})
		if (text) settling.observe(text)
		// Arriving at #section from a link: take the reader there.
		const arriving = location.hash ? document.getElementById(location.hash.slice(1)) : null
		if (arriving) {
			arriving.scrollIntoView({ block: 'start' })
			keep(arriving)
		}
		pick()
		window.addEventListener('scroll', schedule, { passive: true })
		window.addEventListener('resize', schedule)
		shell?.addEventListener('focusin', keepFocus)
		const moves = ['wheel', 'touchstart', 'keydown', 'mousedown']
		for (const type of moves)
			window.addEventListener(type, release, { passive: true, capture: true })
		return () => {
			cancelAnimationFrame(frame)
			settling.disconnect()
			window.removeEventListener('scroll', schedule)
			window.removeEventListener('resize', schedule)
			shell?.removeEventListener('focusin', keepFocus)
			for (const type of moves) window.removeEventListener(type, release, { capture: true })
		}
	})

	// The spine keeps the section being read in view; the source starts each new section at
	// its top.
	createEffect(
		() => current()?.id ?? null,
		() => {
			const nav = shell?.querySelector<HTMLElement>('.ocp-review-spine')
			const item = nav?.querySelector<HTMLElement>('.ui-rich-list-item[data-selected]')
			if (nav && item) {
				const top = item.getBoundingClientRect().top - nav.getBoundingClientRect().top
				if (top < 0 || top + item.offsetHeight > nav.clientHeight)
					nav.scrollTop += top - nav.clientHeight / 3
			}
			if (source) source.scrollTop = 0
		},
	)

	return (
		<>
			<Masthead
				crumbs={[
					{ label: 'Pathways', link: homeLink() },
					{ label: data().document.title, link: workspaceLink(data().document.id) },
					{ label: 'Against the template' },
				]}
				central
			/>
			<div class="ocp-review-page" style={familyStyle(data().document.accent)} ref={shell}>
				<WorkspaceShell
					class="ocp-review"
					navigation={
						<WorkspaceNavigation label="Sections" class="ocp-review-spine">
							<For each={bands()}>
								{(band) => (
									<WorkspaceNavigationGroup
										id={`ocp-review-band-${band.band}`}
										label={bandLabel(band.band)}
									>
										<For each={band.sections}>
											{(row) => (
												<WorkspaceNavigationItem
													label={sectionLabel(row)}
													current={current()?.id === row.id}
													class={`ocp-review-spine-depth-${Math.min(depthOf().get(row.id) ?? 0, 3)}`}
													onSelect={() => go(row)}
												/>
											)}
										</For>
									</WorkspaceNavigationGroup>
								)}
							</For>
						</WorkspaceNavigation>
					}
					stage={
						<WorkspaceStage label={data().document.title} class="ocp-review-stage">
							<div class="ocp-review-text">
								<header class="ocp-review-header">
									<h1>{data().document.title}</h1>
									<p>
										Each section as the CMS holds it, beside its source in the Word file{' '}
										<code>{data().sourceFile}</code>: the heading it was read from and the
										paragraphs Word sets under it, as Word sets them.
									</p>
								</header>
								<SelectControl
									class="ocp-review-jump"
									aria-label="Go to a section"
									value={current()?.id ?? ''}
									onChange={(e) => {
										const row = rows().find((r) => r.id === e.currentTarget.value)
										if (row) go(row)
									}}
								>
									<For each={bands()}>
										{(band) => (
											<optgroup label={bandLabel(band.band)}>
												<For each={band.sections}>
													{(row) => <option value={row.id}>{sectionLabel(row)}</option>}
												</For>
											</optgroup>
										)}
									</For>
								</SelectControl>
								<Show
									when={rows().length > 0}
									fallback={<Notice colorBase="info">No sections.</Notice>}
								>
									<For each={rows()}>
										{(row) => (
											<ReviewSection
												row={row}
												depth={depthOf().get(row.id) ?? 0}
												reading={current()?.id === row.id}
											/>
										)}
									</For>
								</Show>
							</div>
						</WorkspaceStage>
					}
					inspector={
						<aside class="ocp-review-source" aria-label="Word source" ref={source}>
							<p class="ocp-review-source-caption">
								<Show when={current()}>
									{(row) => (
										<>
											<span class="ocp-review-source-of">{sectionLabel(row())}</span>
											<span class="ocp-review-source-id">{sourceLabel(row())}</span>
										</>
									)}
								</Show>
							</p>
							<Show when={current()}>{(row) => <WordSource sectionId={row().id} />}</Show>
						</aside>
					}
				/>
			</div>
		</>
	)
}

/** One section as the CMS holds it: its heading (carrying the anchor), its rendered body,
 *  and — on a phone — its Word source behind a disclosure. */
function ReviewSection(props: { row: ReviewSectionRow; depth: number; reading: boolean }) {
	const data = Route.useLoaderData()
	const meta = () =>
		[props.row.pathwayOwnership, props.row.apparatus ? 'apparatus' : null, sourceLabel(props.row)]
			.filter(Boolean)
			.join(' · ')
	return (
		<article
			class="ocp-review-section"
			data-section-id={props.row.id}
			data-address={props.row.address}
			data-source={props.row.source ?? ''}
			data-depth={Math.min(props.depth, 3)}
			data-reading={props.reading ? '' : undefined}
		>
			<header class="ocp-review-section-heading">
				<h2 id={anchorOf(props.row.address)}>
					<Show when={props.row.printedNumber}>
						{(n) => <span class="ocp-review-number">{numberLabel(n())} </span>}
					</Show>
					{props.row.title ?? ''}
					<Show when={props.row.titleCitations.length > 0}>
						<DerivedContext value={() => data().derived}>
							<For each={props.row.titleCitations}>
								{(id) => <CitationInline referenceId={id} />}
							</For>
						</DerivedContext>
					</Show>
				</h2>
				<span class="ocp-review-meta">
					<span class="ocp-review-address">{props.row.address}</span>
					<Show when={meta()}>
						<span>{meta()}</span>
					</Show>
				</span>
			</header>
			<Show when={props.row.body} fallback={<p class="ocp-section-empty">No body.</p>}>
				{(body) => <RenderedBody body={body()} derived={data().derived} notes={props.row.notes} />}
			</Show>
			<SourceDisclosure sectionId={props.row.id} />
		</article>
	)
}

/** A section's Word source behind a disclosure (the phone's one column). It is read only
 *  once the disclosure is opened, so a closed one reads nothing. */
function SourceDisclosure(props: { sectionId: string }) {
	const [open, setOpen] = createSignal(false)
	return (
		<AccordionItem
			class="ocp-review-disclosure"
			summary="Show the Word source"
			onToggle={(e) => setOpen(e.currentTarget.open)}
		>
			<Show when={open()}>
				<WordSource sectionId={props.sectionId} />
			</Show>
		</AccordionItem>
	)
}
