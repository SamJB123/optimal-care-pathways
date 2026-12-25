/**
 * The page a route shows when it cannot be shown: what went wrong, in the refusal's own
 * words ("You are not a member of this document."), and the way back. It is the router's
 * default error component (router.tsx) as well as the root's: TanStack Router gives a
 * route without its own error component the router's default, never its parent's.
 *
 * A page that only wants the reader signed in is no error: it offers the sign-in form, and
 * once signed in the page is loaded again, whole, where they were going.
 */

import { SignInPanel } from '@aicolab/better-auth/solid/sign-in'
import { Notice, Panel } from '@aicolab/ui-solid'
import { Link } from '@tanstack/solid-router'
import { Show } from 'solid-js'
import { homeLink } from '#/lib/links.ts'
import { SIGN_IN_REQUIRED } from '#/lib/sign-in.ts'

export function RouteError(props: { error: unknown }) {
	console.error('[route]', props.error)
	const message = () => (props.error instanceof Error ? props.error.message : String(props.error))
	return (
		<main class="ocp-route-error">
			<Show
				when={message() === SIGN_IN_REQUIRED}
				fallback={
					<Panel title="This page could not be shown" colorBase="error" variant="soft">
						<Notice colorBase="error" variant="text" role="alert">
							{message()}
						</Notice>
						<p>
							<Link {...homeLink()}>Back to the pathways</Link>
						</p>
					</Panel>
				}
			>
				<Panel title="Sign in to open this page">
					<p>This page is for the teams working on the pathways.</p>
					<SignInPanel google={false} onSignedIn={() => window.location.reload()} />
					<p>
						<Link {...homeLink()}>Read the published pathways</Link>
					</p>
				</Panel>
			</Show>
		</main>
	)
}
