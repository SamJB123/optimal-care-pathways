/**
 * /p/{slug}/v/{n} — an edition of a published document, current or earlier (decision S3):
 * every edition stays readable at its own address, in the same frame as the current one,
 * marked as earlier with a link to the current. Public: published content only.
 */

import { Notice } from '@aicolab/ui-solid'
import { createFileRoute, redirect } from '@tanstack/solid-router'
import { Show } from 'solid-js'
import { publishedDocumentFull } from '#/api/server-fns.ts'
import { Masthead } from '#/components/Masthead.tsx'
import { publishedName } from '#/lib/labels.ts'
import { libraryLink, publishedLink } from '#/lib/links.ts'
import { PublishedEdition } from '#/published/PublishedEdition.tsx'
import { printedEditionFor } from '#/server/legacy-fns.ts'

export const Route = createFileRoute('/p/$slug_/v/$version')({
	loader: async ({ params }) => {
		const version = Number(params.version)
		if (!Number.isInteger(version) || version < 1)
			return { document: null, error: `There is no edition "${params.version}".` }
		try {
			return {
				document: await publishedDocumentFull({ data: { slug: params.slug, version } }),
				error: null,
			}
		} catch (error) {
			// Version 1 of a pathway that came from print is its printed edition (decision 198),
			// read in the legacy reader.
			const printed =
				version === 1 ? await printedEditionFor({ data: { slug: params.slug } }) : null
			if (printed) throw redirect({ to: '/legacy/$slug', params: { slug: printed.legacySlug } })
			return { document: null, error: error instanceof Error ? error.message : String(error) }
		}
	},
	component: EditionPage,
})

function EditionPage() {
	const data = Route.useLoaderData()
	const params = Route.useParams()
	return (
		<>
			<Masthead
				crumbs={[
					{ label: 'Published library', link: libraryLink() },
					{
						label: publishedName(data().document?.document),
						link: publishedLink(params().slug),
						accent: data().document?.accent ?? null,
					},
					{ label: `Edition ${params().version}` },
				]}
			/>
			<Show
				when={data().document}
				fallback={
					<main class="ocp-published">
						<Notice colorBase="info" variant="soft">
							{data().error ?? 'This edition could not be found.'}
						</Notice>
					</main>
				}
			>
				{(doc) => <PublishedEdition data={doc()} />}
			</Show>
		</>
	)
}
