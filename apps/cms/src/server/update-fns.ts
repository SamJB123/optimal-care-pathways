/**
 * The update doors as server functions (milestone 2): each binds the worker's environment and
 * the verified caller and hands off to the plain functions in src/update/.
 */

import { createServerFn } from '@tanstack/solid-start'
import { z } from 'zod'
import { envOf, requireUser } from './env.ts'
import { lifecycleOf } from './lifecycle-env.ts'

const id = z.string().min(1).max(64)

/** Start a pathway's update (U-6, decision 192): migrate its printed edition into the
 *  current template, freeze the baseline, open the draft. */
export const startUpdate = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ documentId: id }))
	.handler(async ({ data, context }) => {
		const { env } = await envOf()
		const { startUpdate: start } = await import('#/update/start.ts')
		return start(await lifecycleOf(), env.FILES, {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		})
	})
