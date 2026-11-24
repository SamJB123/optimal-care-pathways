/**
 * /p/{slug}/quick-reference-guide — a published pathway's quick reference guide (Q-4;
 * decision 168): its guide part, authored with the pathway and published with it, its
 * timeframes and key definitions the pathway's own (Q-2). In the reading frame with the
 * pathway's colour; its spine is the guide's steps. The same operation the API serves;
 * Browser Run prints this page to the guide's PDF. A cancer pathway's guide links to its
 * reading with each published population pathway's guide. Public: published content only.
 */

import { Notice } from '@aicolab/ui-solid'
import { createFileRoute, Link, redirect } from '@tanstack/solid-router'
import { createMemo, For, Show } from 'solid-js'
import { guideStepOf } from '#/api/published.ts'
import { publishedGuide } from '#/api/server-fns.ts'
import { Masthead } from '#/components/Masthead.tsx'
import { imprintDate } from '#/lib/labels.ts'
import { composedLink, guidePdfHref, libraryLink, publishedLink } from '#/lib/links.ts'
import { ReadingDocument } from '#/published/ReadingDocument.tsx'
import { CopyLink } from '#/published/ReadingFrame.tsx'
import { printedEditionFor } from '#/server/legacy-fns.ts'
import { QRG_PART } from '#/template/templates.ts'

export const Route = createFileRoute('/p/$slug_/quick-reference-guide')({
	loader: async ({ params }) => {
		try {
			return { guide: await publishedGuide({ data: { slug: params.slug } }), error: null }
		} catch (error) {
			// A pathway still on its printed edition: its guide is the print's "Summary" chapter,
			// read in the legacy reader (decisions 166, 198).
			const printed = await printedEditionFor({ data: { slug: params.slug } })
			if (printed)
				throw redirect({
					to: '/legacy/$slug',
					params: { slug: printed.legacySlug },
					hash: 'summary',
				})
			return { guide: null, error: error instanceof Error ? error.message : String(error) }
		}
	},
	component: GuidePage,
})

type Guide = NonNullable<Awaited<ReturnType<typeof publishedGuide>>>

function GuidePage() {
	const data = Route.useLoaderData()
	return (
		<>
			<Masthead
				crumbs={[
					{ label: 'Published library', link: libraryLink() },
					{
						label: data().guide?.document.title ?? 'Not found',
						link: data().guide ? publishedLink(data().guide?.document.slug ?? '') : undefined,
						accent: data().guide?.accent ?? null,
					},
					{ label: 'Quick reference guide' },
				]}
			/>
			<Show
				when={data().guide}
				fallback={
					<main class="ocp-published">
						<Notice colorBase="info" variant="soft">
							{data().error ?? 'This document has no published version.'}
						</Notice>
					</main>
				}
			>
				{(guide) => <GuideReading guide={guide()} />}
			</Show>
		</>
	)
}

/**
 * The guide's sections as chapters: its title's, then each step (the guide's "Step N"
 * headings) and what stands beside the steps, each a chapter of the spine, so a reader at
 * the point of care goes straight to a step.
 */
function chapters(sections: Guide['sections']): Guide['sections'] {
	const stepHeads = sections.filter(
		(s) => guideStepOf(s.address) !== null && guideStepOf(s.parentAddress ?? '') === null,
	)
	const steps = new Set(stepHeads.map((s) => s.parentAddress))
	return sections.map((s) =>
		s.parentAddress === QRG_PART.address || steps.has(s.parentAddress)
			? { ...s, parentAddress: null }
			: s,
	)
}

function GuideReading(props: { guide: Guide }) {
	const doc = () => props.guide.document
	const sections = createMemo(() => chapters(props.guide.sections))
	return (
		<ReadingDocument
			frameClass="ocp-reading-guide"
			pathway={doc().kind === 'pathway' ? doc().slug : null}
			accent={props.guide.accent}
			stepOf={guideStepOf}
			document={{
				title: doc().title,
				kicker: 'Quick reference guide',
				editionLine: [
					doc().label ?? `Edition ${doc().version}`,
					doc().publishedAt ? imprintDate(Date.parse(doc().publishedAt ?? '')) : null,
				]
					.filter((part) => part)
					.join(' · '),
				releaseNotes: null,
				sections: sections(),
				references: props.guide.references,
				citationStyle: props.guide.citationStyle,
				principles: props.guide.principles,
			}}
			links={
				<>
					<Link {...publishedLink(doc().slug)}>The full pathway</Link>
					<a href={guidePdfHref(doc().slug)}>Guide PDF</a>
					<CopyLink />
				</>
			}
			aside={
				<Show when={props.guide.readWith.length > 0}>
					<p class="ocp-imprint-note">
						Read with:{' '}
						<For each={props.guide.readWith}>
							{(p, i) => (
								<>
									{i() > 0 ? ' · ' : ''}
									<Link {...composedLink(doc().slug, [p.slug], { guide: true })}>
										{p.title}’s guide
									</Link>
								</>
							)}
						</For>
					</p>
				</Show>
			}
		/>
	)
}
