/**
 * /d/{documentId}/change-requests.csv — the change requests on core's blocks as a
 * spreadsheet (V-3): on a core document, every pathway's, most asked first, for the central
 * review; on a pathway, its own, the list the template asks its drafters to submit with
 * their draft. Signed in, and the central team or the pathway's team as the list is.
 */

import { createFileRoute } from '@tanstack/solid-router'
import { LifecycleRefusal } from '#/server/lifecycle.ts'
import { lifecycleOf } from '#/server/lifecycle-env.ts'
import { changeRequestsCsv, coreChangeRequests } from '#/update/change-requests.ts'

const plain = (status: number, text: string) =>
	new Response(text, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
	})

const serve = async ({
	request,
	params,
}: {
	request: Request
	params: { documentId: string }
}): Promise<Response> => {
	// biome-ignore lint/correctness/noUnresolvedImports: provided by the Workers runtime
	const { env } = await import('cloudflare:workers')
	const cookie = request.headers.get('cookie') ?? ''
	const userId = cookie ? ((await env.AUTH.verifySession(cookie)).user?.id ?? null) : null
	if (!userId) return plain(403, 'Sign in to download the change requests.')
	try {
		const { core, blocks } = await coreChangeRequests(await lifecycleOf(), {
			documentId: params.documentId,
			userId,
		})
		const name = (core.name || 'core').toLowerCase().replace(/[^a-z0-9]+/g, '-')
		return new Response(changeRequestsCsv(blocks), {
			headers: {
				'content-type': 'text/csv; charset=utf-8',
				'content-disposition': `attachment; filename="${name}-change-requests.csv"`,
				'cache-control': 'private, no-store',
			},
		})
	} catch (error) {
		if (error instanceof LifecycleRefusal) return plain(403, error.message)
		throw error
	}
}

export const Route = createFileRoute('/d/$documentId/change-requests.csv')({
	server: { handlers: { GET: serve } },
})
