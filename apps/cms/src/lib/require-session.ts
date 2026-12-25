/**
 * The workspace's front gate: a signed-out visitor opening an editor's link is sent to
 * /sign-in and brought back after. It runs as the server renders the page; a session that
 * lapses while the app is open is refused by the server functions, and the error page
 * (components/RouteError.tsx) offers the form there. The redirect is needed because an error
 * page the server renders is never hydrated by the router, so a form on it would be dead.
 */

import { resolveAuthSession } from '@aicolab/better-auth/cloudflare/shared/auth-session'
import { redirect } from '@tanstack/solid-router'
import { createIsomorphicFn } from '@tanstack/solid-start'
import { getRequest } from '@tanstack/solid-start/server'

const signedOut = createIsomorphicFn()
	.server(async (): Promise<boolean> => {
		const cookieHeader = getRequest().headers.get('cookie') ?? ''
		// biome-ignore lint/correctness/noUnresolvedImports: provided by the Workers runtime
		const { env } = await import('cloudflare:workers')
		const session = await resolveAuthSession({ auth: env.AUTH, cookieHeader })
		return !session?.user
	})
	.client(async () => false)

/** A route's `beforeLoad`: signed in, or on the way to being. */
export async function requireSession({ location }: { location: { href: string } }): Promise<void> {
	if (await signedOut()) throw redirect({ to: '/sign-in', search: { to: location.href } })
}
