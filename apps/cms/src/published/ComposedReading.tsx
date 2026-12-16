/** One heading at a time. Shared content reads plain. Each distinct
 * contribution starts with its pathway name and a rule in its family colour. */
import { Notice, Segmented } from '@aicolab/ui-solid'
import { Dynamic, type JSX } from '@solidjs/web'
import { Link } from '@tanstack/solid-router'
import { createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { sectionRuns, sourceLabel } from '#/api/compose-display.ts'
import { CitationInline, DerivedContext } from '#/content/blocks.tsx'
import { ReferenceList } from '#/content/references.tsx'
import { RenderedBody } from '#/content/render.tsx'
import { imprintDate, numberLabel } from '#/lib/labels.ts'
import { composedLink, guideLink, publishedLink } from '#/lib/links.ts'
import {
	composedModel,
	earlierAnchor,
	type Model,
	passages,
	type Reading,
	type Section,
} from './composed-model.ts'
import { CopyLink, ReadingFrame } from './ReadingFrame.tsx'
import { ReadWith } from './ReadWith.tsx'
import '../routes/composed.css'

export function ComposedReading(props: { reading: Reading; step?: number; section?: string }) {
	// The route keys the entire frame by the editions and part being read.
	const { reading: r, step, section: focus } = untrack(() => ({ ...props }))
	const m = composedModel(r, step, focus)
	const reveal = new Map<string, () => void>()
	if (r.guide) followGuideLinks(reveal)
	const cancer = r.cancer.slug
	const guideLinkTo = (n?: number) => composedLink(cancer, m.selected, { guide: true, step: n })
	const title = new Intl.ListFormat('en-AU').format([
		m.names.get(cancer) ?? r.cancer.title,
		...r.populations.map((d) => d.subject),
	])
	return (
		<ReadingFrame
			class={r.guide ? 'ocp-composed ocp-reading-guide' : 'ocp-composed'}
			accent={r.accents[cancer] ?? null}
			nav={m.nav}
			navLabel={r.guide ? 'Quick reference guides' : 'Combined pathways'}
			kicker={
				r.guide
					? step
						? `Quick reference guides · Step ${step}`
						: 'Quick reference guides'
					: 'Combined care pathways'
			}
			title={title}
			editionLine={
				r.guide
					? 'Choose a pathway at each step. Printing includes all selected pathways.'
					: 'Shared text appears once. A name above a passage tells you which pathway it comes from.'
			}
			links={
				<>
					<Show when={r.guide || focus}>
						<Link
							{...composedLink(cancer, m.selected)}
							hash={step ? String(step) : focus && m.chapters[0]?.root.address}
						>
							Full pathways
						</Link>
					</Show>
					<Show when={!r.guide}>
						<Link {...guideLinkTo()}>Quick reference guides</Link>
					</Show>
					<Show when={step}>
						<Link {...guideLinkTo()}>All steps</Link>
					</Show>
					<Show when={m.chapters.length}>
						<button type="button" onClick={() => window.print()}>
							{step
								? `Print Step ${step}`
								: r.guide
									? 'Print all steps'
									: focus
										? 'Print section'
										: 'Print pathways'}
						</button>
					</Show>
					<CopyLink />
				</>
			}
			aside={
				<>
					<ul class="ocp-imprint-editions ocp-composed-editions" aria-label="Included editions">
						<For each={m.documents}>
							{(doc) => (
								<li id={m.covers.get(doc.slug)?.address} style={m.styles.get(doc.slug)}>
									<Show when={m.covers.get(doc.slug)}>
										{(cover) => <span id={earlierAnchor(cover())} />}
									</Show>
									<Link
										{...(r.guide ? guideLink(doc.slug) : publishedLink(doc.slug))}
										activeOptions={{ exact: true }}
									>
										{doc.title}
									</Link>
									{' · '}
									{doc.label ?? `Edition ${doc.version}`}
									{doc.publishedAt ? ` · ${imprintDate(Date.parse(doc.publishedAt))}` : ''}
								</li>
							)}
						</For>
					</ul>
					<ReadWith
						cancer={cancer}
						populations={r.readWith}
						selected={m.selected}
						guide={r.guide}
						step={step}
						section={focus}
					/>
				</>
			}
		>
			<DerivedContext value={() => m.derived}>
				<For
					each={m.chapters}
					fallback={
						<Notice colorBase="info" variant="soft">
							{focus
								? 'This section is unavailable. Open Full pathways to choose another section.'
								: 'No guide material has been published for this selection.'}
						</Notice>
					}
				>
					{(chapter) => {
						const n = chapter.step
						const parts =
							n && !r.guide
								? r.sections.filter((s) => s.parentAddress === String(n) && s.address !== focus)
								: []
						const options =
							n && r.guide
								? m.documents
										.filter((d) => m.contributors?.get(chapter.root.address)?.has(d.slug))
										.map((d) => ({ id: d.slug, label: m.names.get(d.slug) ?? d.title }))
								: []
						const [only, select] = createSignal(options.length > 1 ? (options[0]?.id ?? '') : '')
						if (options.length > 1) {
							const showAll = () => select('')
							for (const s of chapter.sections) {
								reveal.set(s.address, showAll)
								reveal.set(earlierAnchor(s), showAll)
							}
						}
						return (
							<div class="ocp-composed-chapter" data-filtered={only() || undefined}>
								<For each={chapter.sections}>
									{(section) => (
										<CombinedSection model={m} section={section} only={only()} guide={r.guide}>
											<Show when={section === chapter.root && n}>
												{(number) => (
													<div class="ocp-composed-actions">
														<Show when={parts.length}>
															<details class="ocp-composed-parts">
																<summary>
																	{focus
																		? `Other sections in Step ${number()}`
																		: 'Read one section'}
																</summary>
																<ul>
																	<For each={parts}>
																		{(part) => (
																			<li>
																				<Link
																					{...composedLink(cancer, m.selected, {
																						section: part.address,
																					})}
																				>
																					{[part.printedNumber, part.title ?? part.address]
																						.filter(Boolean)
																						.join(' ')}
																				</Link>
																			</li>
																		)}
																	</For>
																</ul>
															</details>
														</Show>
														<Show when={options.length > 1}>
															<Segmented
																label={`Guides for Step ${number()}`}
																options={[...options, { id: '', label: 'All pathways' }]}
																value={only()}
																onChange={select}
																onKeyDown={moveTab}
															/>
														</Show>
														<Show when={!step}>
															<Link {...guideLinkTo(number())}>
																{r.guide
																	? `View or print Step ${number()} only`
																	: `Quick guide for Step ${number()}`}
															</Link>
														</Show>
													</div>
												)}
											</Show>
										</CombinedSection>
									)}
								</For>
							</div>
						)
					}}
				</For>
				<Show when={m.listAtEnd}>
					<section class="ocp-published-section ocp-published-references" data-depth="0">
						<h2 class="ocp-published-title" id="references">
							References
						</h2>
						<ReferenceList references={m.references} />
					</section>
				</Show>
			</DerivedContext>
		</ReadingFrame>
	)
}

// The contents lists headings from all the guides. If a reader follows
// a link to a heading that only another guide has, reveal the sources at
// this step. Leave the reader's choices at every other step alone.
function followGuideLinks(headings: ReadonlyMap<string, () => void>) {
	onSettled(() => {
		const reveal = (hash: string) => {
			const id = hash.slice(1)
			const showAll = headings.get(id)
			if (!showAll) return
			const target = document.getElementById(id)
			if (!target?.closest('[data-guide-hidden]')) return
			showAll()
			requestAnimationFrame(() => target.scrollIntoView())
		}
		const readHash = () => reveal(location.hash)
		const follow = (event: MouseEvent) => {
			if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
			const link = event.target instanceof Element && event.target.closest('a[href^="#"]')
			if (link instanceof HTMLAnchorElement) reveal(link.hash)
		}
		readHash()
		window.addEventListener('hashchange', readHash)
		document.addEventListener('click', follow)
		return () => {
			window.removeEventListener('hashchange', readHash)
			document.removeEventListener('click', follow)
		}
	})
}

function moveTab(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
	const tabs = [...event.currentTarget.querySelectorAll('button')]
	if (!(event.target instanceof HTMLButtonElement)) return
	const at = tabs.indexOf(event.target)
	const index = {
		Home: 0,
		End: tabs.length - 1,
		ArrowLeft: (at + tabs.length - 1) % tabs.length,
		ArrowRight: (at + 1) % tabs.length,
	}[event.key]
	if (index === undefined) return
	event.preventDefault()
	tabs[index]?.focus()
	tabs[index]?.click()
}

function CombinedSection(props: {
	model: Model
	section: Section
	only: string
	guide: boolean
	children?: JSX.Element
}) {
	const {
		model: m,
		section: s,
		guide,
	} = untrack(() => ({ model: props.model, section: props.section, guide: props.guide }))
	const depth = m.depth(s)
	const runs = sectionRuns(s, guide)
	const references = m.listPart === s.address
	// Different guide titles for the same step still need a permanent place
	// for the tabs. The source-specific title follows the selected tab.
	const stepHeading =
		guide && depth === 0 && s.printedNumber && s.headings.some((h) => h.title !== s.title)
	return (
		<section
			class={[
				'ocp-published-section ocp-composed-section',
				{ 'ocp-published-references': references },
			]}
			data-depth={depth}
			data-guide-hidden={
				props.only && !m.contributors?.get(s.address)?.has(props.only) ? '' : undefined
			}
		>
			<span class="ocp-composed-anchor" id={earlierAnchor(s)} />
			<Show when={stepHeading}>
				<h2 class="ocp-published-title" id={s.address}>
					{s.printedNumber}
				</h2>
				{props.children}
			</Show>
			<For each={runs}>
				{(run) => {
					const name = m.nested.has(s) ? '' : sourceLabel(run.pathways, m.names)
					const first = run === runs[0]
					const mixed = run.blocks.some((b) => b.rowGroups)
					const parts = passages(run.blocks, m.names)
					return (
						<div
							class="ocp-composed-group"
							data-named={name ? '' : undefined}
							data-guide-hidden={props.only && !run.pathways.includes(props.only) ? '' : undefined}
							style={name ? m.styles.get(run.pathways[0] ?? '') : undefined}
						>
							<Show when={name}>
								<p class="ocp-composed-label">{name}</p>
							</Show>
							<Show when={run.heading}>
								{(heading) => (
									<Dynamic
										component={stepHeading ? 'h3' : depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4'}
										class="ocp-published-title"
										id={first && !stepHeading ? s.address : undefined}
									>
										<Show when={!stepHeading && heading().printedNumber}>
											{(n) => <span class="ocp-published-number">{numberLabel(n())} </span>}
										</Show>
										{heading().title ?? s.address}
										<Show when={heading().titleCitations?.length}>
											<span class="ocp-published-citations">
												<For each={heading().titleCitations}>
													{(id) => <CitationInline referenceId={id} />}
												</For>
											</span>
										</Show>
									</Dynamic>
								)}
							</Show>
							<Show when={first && !stepHeading}>{props.children}</Show>
							<Show when={mixed && props.only}>
								{(only) => (
									<div class="ocp-guide-only">
										<For each={passages(run.blocks, m.names, only())}>
											{(part) => <RenderedBody body={part.body} derived={m.derived} />}
										</For>
									</div>
								)}
							</Show>
							<div data-guide-hidden={mixed && props.only ? '' : undefined}>
								<For each={parts}>
									{(part) => (
										<>
											<RenderedBody body={part.body} derived={m.derived} />
											<For each={part.notes}>
												{(note) => (
													<p class="ocp-composed-note" data-kind={note.kind}>
														The “{m.names.get(note.from) ?? note.from}” pathway
														{note.kind === 'not-relevant'
															? ' omits this passage.'
															: ' uses different wording.'}
														{note.text ? ` “${note.text}”` : ''}
													</p>
												)}
											</For>
										</>
									)}
								</For>
							</div>
							<For each={m.under.get(s)?.filter((part) => run.pathways.includes(part.from))}>
								{(part) => <CombinedSection model={m} section={part} only="" guide={false} />}
							</For>
						</div>
					)
				}}
			</For>
			<Show when={references && m.references.length}>
				<ReferenceList references={m.references} />
			</Show>
		</section>
	)
}
