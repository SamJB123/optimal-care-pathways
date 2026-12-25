/**
 * From a published page to its draft: a masthead link for a reader who may edit the
 * document. Asked for from the browser, never rendered by the server: the public pages are
 * cached (worker.ts), and who may edit changes without them.
 */

import { Link } from '@tanstack/solid-router'
import { createEffect, createSignal, Show } from 'solid-js'
import { useAuthSession } from '#/lib/auth-client.ts'
import { workspaceLink } from '#/lib/links.ts'
import { editableDocument } from '#/server/atlas.ts'

export function EditLink(props: { slug: string }) {
	const session = useAuthSession()
	const [answer, setAnswer] = createSignal<{
		slug: string
		userId: string
		document: { id: string; kind: 'core' | 'pathway' } | null
	} | null>(null)
	createEffect(
		() => ({ slug: props.slug, userId: session().user?.id ?? null }),
		({ slug, userId }) => {
			if (!userId) return
			let current = true
			void editableDocument({ data: { slug } })
				.then((document) => {
					if (current) setAnswer({ slug, userId, document })
				})
				// The link is a convenience: without it the page reads as it does for anyone.
				.catch(() => {})
			return () => {
				current = false
			}
		},
	)
	/** The answer, while it is still about this document and this reader. */
	const document = () => {
		const a = answer()
		return a && a.slug === props.slug && a.userId === session().user?.id ? a.document : null
	}
	return (
		<Show when={document()}>
			{(d) => (
				<Link class="ocp-mast-link" {...workspaceLink(d().id)}>
					{d().kind === 'pathway' ? 'Edit this pathway' : 'Edit this document'}
				</Link>
			)}
		</Show>
	)
}
