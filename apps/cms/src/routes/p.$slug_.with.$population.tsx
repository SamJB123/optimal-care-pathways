/** Published cancer and population pathways read together, with the same
 * headings and contributions returned by get_composed (P-1, P-3 and Q-4). */
import { Notice } from '@aicolab/ui-solid'
import { createFileRoute } from '@tanstack/solid-router'
import { createMemo, Show } from 'solid-js'
import { z } from 'zod'
import { composedReading } from '#/api/server-fns.ts'
import { Masthead } from '#/components/Masthead.tsx'
import { libraryLink, publishedLink } from '#/lib/links.ts'
import { ComposedReading } from '#/published/ComposedReading.tsx'

export const Route = createFileRoute('/p/$slug_/with/$population')({
	// `?guide`: the pathways' quick reference guides read together, step by step (Q-4).
	validateSearch: z.object({
		guide: z.coerce.boolean().optional(),
		step: z.coerce.number().int().min(1).max(7).optional(),
		section: z.coerce.string().min(1).max(300).optional(),
	}),
	// Focus within the loaded reading. Its links and references still need
	// the rest of the outline, including the glossary.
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

function ComposedPage() {
	const data = Route.useLoaderData()
	const params = Route.useParams()
	const search = Route.useSearch()
	const view = createMemo(() => {
		const reading = data().reading
		return (
			reading && {
				reading,
				step: reading.guide ? search().step : undefined,
				section: reading.guide ? undefined : search().section,
			}
		)
	})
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
				keyed
				when={view()}
				fallback={
					<main class="ocp-published">
						<Notice colorBase="info" variant="soft">
							{data().error ?? 'This reading could not be put together.'}
						</Notice>
					</main>
				}
			>
				{(selection) => <ComposedReading {...selection} />}
			</Show>
		</>
	)
}
