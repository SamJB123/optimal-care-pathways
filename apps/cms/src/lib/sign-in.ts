/**
 * Signing in, as both sides of the app name it. A leaf.
 */

/** The refusal a signed-out caller gets: the server throws it (server/env.ts) and the error
 *  page recognises it to offer the sign-in form. */
export const SIGN_IN_REQUIRED = 'Sign in to continue.'

/** Where signing in returns to: a path on this site, never another one; else the home page. */
export function returnPath(to: unknown): string {
	if (typeof to !== 'string' || !to.startsWith('/')) return '/'
	const here = 'https://here.invalid'
	if (!URL.canParse(to, here)) return '/'
	const url = new URL(to, here)
	const path = `${url.pathname}${url.search}${url.hash}`
	return url.origin === here && !path.startsWith('//') ? path : '/'
}
