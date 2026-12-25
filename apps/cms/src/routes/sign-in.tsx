/**
 * /sign-in?to=… — where a signed-out visitor is sent from an editor's link
 * (lib/require-session.ts): sign in, and go on to the page they were opening.
 */

import { SignInPanel } from '@aicolab/better-auth/solid/sign-in'
import { createFileRoute, Link } from '@tanstack/solid-router'
import { Masthead } from '#/components/Masthead.tsx'
import { homeLink, libraryLink } from '#/lib/links.ts'
import { returnPath } from '#/lib/sign-in.ts'
import './join.css'

export const Route = createFileRoute('/sign-in')({
	validateSearch: (search: Record<string, unknown>): { to?: string } => {
		const to = returnPath(search.to)
		return to === '/' ? {} : { to }
	},
	component: SignInPage,
})

function SignInPage() {
	const search = Route.useSearch()
	return (
		<>
			<Masthead crumbs={[{ label: 'Pathways', link: homeLink() }, { label: 'Sign in' }]} />
			<main class="ocp-join">
				<h1>Sign in to open this page</h1>
				<p class="ocp-join-lede">It is for the teams working on the pathways.</p>
				<div class="ocp-join-sign-in">
					{/* A whole load, so the page opens as it would have for someone signed in. */}
					<SignInPanel
						google={false}
						onSignedIn={() => window.location.assign(returnPath(search().to))}
					/>
				</div>
				<p>
					Not on a team? <Link {...libraryLink()}>Read the published pathways</Link>
				</p>
			</main>
		</>
	)
}
