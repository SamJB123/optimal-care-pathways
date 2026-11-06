/**
 * /p/{cancer}/with/{population,…} — a cancer pathway read with one or more population pathways,
 * block by block (P-1, P-3, A-2; decisions 14, 197): the cancer pathway's sections in order;
 * each block labelled by its source (the template's words, or which pathway's); a block two
 * pathways hold shown once, marked as in both; a population pathway's own words beside the
 * block they follow; its notes on the core blocks it leaves out or words differently for its
 * group. References numbered once across the reading. Public: published content only.
 */

import { Notice } from '@aicolab/ui-solid'
import { createFileRoute, Link } from '@tanstack/solid-router'
import { createMemo, For, Show } from 'solid-js'
import { z } from 'zod'
import { composedReading } from '#/api/server-fns.ts'
import { Masthead } from '#/components/Masthead.tsx'
import type { DerivedView } from '#/content/derived.ts'
import { ReferenceList } from '#/content/references.tsx'
import { RenderedBody } from '#/content/render.tsx'
import type { JsonNode } from '#/content/schema.ts'
import { linkedBlocks } from '#/content/typed-links.ts'
import { familyStyle } from '#/lib/family.ts'
import { guideLink, libraryLink, publishedLink } from '#/lib/links.ts'
import { ReadingFrame } from '#/published/ReadingFrame.tsx'
import { holdsReferences } from '#/template/references-part.ts'
import './composed.css'

export const Route = createFileRoute('/p/$slug_/with/$population')({
	// `?guide`: the pathways' quick reference guides read together, step by step (Q-4).
	validateSearch: z.object({ guide: z.coerce.boolean().optional() }),
	loaderDeps: ({ search }) => ({ guide: search.guide === true }),
	loader: async ({ params, deps }) => {
		try {
			return {
				reading: await composedReading({
					data: { cancer: params.slug, population: params.population, guide: deps.guide },
				}),
				error: null,
			}
		} catch (error) {
			return { reading: null, error: error instanceof Error ? error.message : String(error) }
		}
	},
	component: ComposedPage,
})

type Reading = NonNullable<Awaited<ReturnType<typeof composedReading>>>

function ComposedPage() {
	const data = Route.useLoaderData()
	const params = Route.useParams()
	return (
		<>
			<Masthead
				crumbs={[
					{ label: 'Published library', link: libraryLink() },
					{
						label: data().reading?.cancer.title ?? 'Not found',
						link: publishedLink(params().slug),
						accent: data().reading?.accents[data().reading?.cancer.slug ?? ''] ?? null,
					},
					{
						label: data().reading?.guide
							? 'Guides read with population pathways'
							: 'Read with population pathways',
					},
				]}
			/>
			<Show
				when={data().reading}
				fallback={
					<main class="ocp-published">
						<Notice colorBase="info" variant="soft">
							{data().error ?? 'This reading could not be put together.'}
						</Notice>
					</main>
				}
			>
				{(reading) => <ComposedReading reading={reading()} />}
			</Show>
		</>
	)
}

function ComposedReading(props: { reading: Reading }) {
	const r = () => props.reading
	const names = createMemo(
		() =>
			new Map([
				[r().cancer.slug, r().cancer.title],
				...r().populations.map((p) => [p.slug, p.title] as const),
			]),
	)
	const subjects = createMemo(
		() => new Map(r().populations.map((p) => [p.slug, p.subject] as const)),
	)
	const derived = createMemo(
		(): DerivedView => ({
			referenceNumbers: Object.fromEntries(r().references.map((x) => [x.id, x.number])),
			referenceLabels: Object.fromEntries(
				r().references.flatMap((x) => (x.label ? [[x.id, x.label] as const] : [])),
			),
			timeframes: [],
			map: null,
			sections: { byKey: {}, byAddress: {} },
			// Typed links (P-5): a Principle's section where the Principles have it; a block a
			// cross-reference lands on draws its anchor.
			principles: r().principles,
			anchors: linkedBlocks(r().sections.flatMap((s) => s.blocks.map((b) => b.node))),
		}),
	)
	// The References list prints under the cancer pathway's References part, as its own page
	// prints it; a reading without that part gets one after its last section.
	const listPart = createMemo(() => {
		const part = r().sections.find(
			(s) => s.parentAddress === null && s.source === 'cancer' && holdsReferences(s.key),
		)
		return part ? anchorOf(part.from, part.address) : null
	})
	const nav = createMemo(() =>
		r()
			.sections.filter((s) => s.parentAddress === null)
			.map((s) => ({
				href: `#${anchorOf(s.from, s.address)}`,
				label: [s.printedNumber, s.title ?? s.address].filter(Boolean).join(' '),
			})),
	)
	return (
		<ReadingFrame
			accent={r().accents[r().cancer.slug] ?? null}
			nav={nav()}
			navLabel="The reading"
			kicker={r().guide ? 'Quick reference guides, layered' : 'Layered reading'}
			title={`${r().cancer.title}, read with ${r()
				.populations.map((p) => p.title)
				.join(' and ')}`}
			editionLine={[r().cancer, ...r().populations]
				.map((d) => `${d.title}: edition ${d.version}${d.label ? `, ${d.label}` : ''}`)
				.join(' · ')}
			note="The template’s words appear once. Each pathway’s own words are labelled and sit beside the words they follow; a note says where a population pathway leaves the template’s words out or words them differently for its group."
			links={
				<For each={[r().cancer, ...r().populations]}>
					{(d) =>
						r().guide ? (
							<Link {...guideLink(d.slug)}>{d.title}’s guide on its own</Link>
						) : (
							<Link {...publishedLink(d.slug)}>{d.title} on its own</Link>
						)
					}
				</For>
			}
		>
			<ul class="ocp-composed-legend" aria-label="Sources">
				<li data-source="core">The template’s words</li>
				<For each={[r().cancer, ...r().populations]}>
					{(d) => (
						<li data-source="pathway" style={familyStyle(r().accents[d.slug])}>
							{d.title}
						</li>
					)}
				</For>
			</ul>
			<For each={r().sections}>
				{(section) => (
					<section
						class="ocp-published-section ocp-composed-section"
						data-depth={section.parentAddress === null ? 0 : 1}
						data-source={section.source}
					>
						<h2 class="ocp-published-title" id={anchorOf(section.from, section.address)}>
							<Show when={section.printedNumber}>
								{(n) => <span class="ocp-published-number">{n()} </span>}
							</Show>
							{section.title ?? section.address}
							<Show when={section.source === 'population'}>
								<span class="ocp-composed-from"> · {names().get(section.from)}</span>
							</Show>
						</h2>
						{/* A heading's empty paragraph is no one's words: not shown, nor labelled. */}
						<For each={section.blocks.filter((b) => !emptyParagraph(b.node))}>
							{(block) => (
								<div
									class="ocp-composed-block"
									data-source={block.source}
									style={
										block.source === 'pathway' ? familyStyle(r().accents[block.from]) : undefined
									}
								>
									<Show when={block.node}>
										{(node) => (
											<RenderedBody
												body={{ type: 'doc', content: [node() as JsonNode] }}
												derived={derived()}
											/>
										)}
									</Show>
									<Show when={block.source === 'pathway' || block.alsoIn.length > 0}>
										<p class="ocp-composed-label">
											{block.source === 'core' ? 'The template' : names().get(block.from)}
											<Show when={block.alsoIn.length > 0}>
												{' '}
												· also in {block.alsoIn.map((s) => names().get(s) ?? s).join(', ')}
											</Show>
										</p>
									</Show>
									<For each={block.notes}>
										{(note) => (
											<p class="ocp-composed-note" data-kind={note.kind}>
												{note.kind === 'not-relevant'
													? `Not relevant for ${subjects().get(note.from) ?? names().get(note.from)}`
													: `Differs for ${subjects().get(note.from) ?? names().get(note.from)}: their words follow`}
												{note.text ? `: “${note.text}”` : '.'}
											</p>
										)}
									</For>
								</div>
							)}
						</For>
						<Show
							when={
								anchorOf(section.from, section.address) === listPart() && r().references.length > 0
							}
						>
							<ReferenceList references={r().references} />
						</Show>
					</section>
				)}
			</For>
			<Show when={listPart() === null && r().references.length > 0}>
				<section class="ocp-published-section ocp-published-references" data-depth="0">
					<h2 class="ocp-published-title" id="references">
						References
					</h2>
					<ReferenceList references={r().references} />
				</section>
			</Show>
		</ReadingFrame>
	)
}

/** A paragraph with nothing in it: the body a heading-only section holds. */
const emptyParagraph = (node: JsonNode | null): boolean =>
	node?.type === 'paragraph' && (node.content ?? []).length === 0

const anchorOf = (from: string, address: string) =>
	`${from}-${address}`.replace(/[^a-z0-9]+/gi, '-')
