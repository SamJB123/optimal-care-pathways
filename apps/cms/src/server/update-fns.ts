/**
 * The update doors as server functions (milestone 2): each binds the worker's environment and
 * the verified caller and hands off to the plain functions in src/update/.
 */

import { createServerFn } from '@tanstack/solid-start'
import { z } from 'zod'
import { envOf, requireUser } from './env.ts'
import { lifecycleOf } from './lifecycle-env.ts'

const id = z.string().min(1).max(64)

const need = z.enum(['developer', 'clinical', 'data'])

/** What a pathway's blocks still need, and its slots (V-1, V-2, U-5). */
export const openItems = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id }))
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.openItems(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		})
	})

export const raiseReview = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			documentId: id,
			sectionId: id,
			blockId: z.string().min(1).max(80),
			need,
			note: z.string().trim().max(2000).nullable(),
		}),
	)
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.raiseReview(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
	})

export const clearReview = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ documentId: id, reviewId: id }))
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.clearReview(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
	})

export const clearUnsourced = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ documentId: id, sectionId: id, blockId: z.string().min(1).max(80) }))
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.clearUnsourced(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
	})

export const decideSlot = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			documentId: id,
			sectionId: id,
			blockId: z.string().min(1).max(80),
			kind: z.enum(['nothing', 'deferred']).nullable(),
			reason: z.string().trim().max(2000).nullable(),
		}),
	)
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.decideSlot(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

export const teamCapacities = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id }))
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.teamCapacities(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		})
	})

export const setCapacity = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			documentId: id,
			userId: z.string().min(1).max(80),
			capacity: need,
			on: z.boolean(),
		}),
	)
	.handler(async ({ data, context }) => {
		const actions = await import('#/update/actions.ts')
		return actions.setCapacity(await lifecycleOf(), {
			...data,
			actorId: requireUser(context.userId),
		})
	})

/** Every passage of the printed edition in its state (U-2). */
export const reconciliation = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/reconcile.ts')
		return r.reconciliation(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		})
	})

export const decidePassage = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			documentId: id,
			passageId: id,
			action: z.enum(['keep', 'drop', 'move']),
			toSectionId: id.nullable(),
			reason: z.string().trim().max(2000).nullable(),
		}),
	)
	.handler(async ({ data, context }) => {
		const r = await import('#/update/reconcile.ts')
		return r.decidePassage(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

/** The document's own blocks a drafter can show elsewhere by reference (L-8). */
export const blockChoices = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id, query: z.string().max(200) }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/block-ref-doors.ts')
		return r.blockChoices(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

/** One of them by id, for a reference the editor has not loaded the block of (L-8). */
export const shownBlock = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id, blockId: z.string().min(1).max(80) }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/block-ref-doors.ts')
		return r.shownBlock(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

/** A section's core blocks left out or worded its own way, with its words to readers (P-3). */
export const readerNotes = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ sectionId: id }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/reader-notes.ts')
		return r.readerNotes(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

export const setReaderNote = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({ sectionId: id, blockId: z.string().min(1).max(80), text: z.string().max(1000) }),
	)
	.handler(async ({ data, context }) => {
		const r = await import('#/update/reader-notes.ts')
		return r.setReaderNote(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

/** The central migration rules, for /admin (U-4, decision 194). */
export const centralRules = createServerFn({ method: 'GET' }).handler(async ({ context }) => {
	const r = await import('#/update/rules-admin.ts')
	return r.centralRules(await lifecycleOf(), requireUser(context.userId))
})

const ruleText = z.string().max(4000)

export const addRule = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			heading: z.string().max(300),
			opens: ruleText.nullable(),
			sentences: z.array(ruleText).max(20).nullable(),
			why: ruleText,
			decidedBy: z.string().max(300),
			decidedOn: z.string().max(40).nullable(),
			recordedIn: z.string().max(300).nullable(),
		}),
	)
	.handler(async ({ data, context }) => {
		const r = await import('#/update/rules-admin.ts')
		return r.addRule(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

export const retireRule = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ ruleId: z.string().min(1).max(80), retired: z.boolean() }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/rules-admin.ts')
		return r.retireRule(await lifecycleOf(), { ...data, userId: requireUser(context.userId) })
	})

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

/** The change requests on core's blocks (V-3): every pathway's, on a core document; one
 *  pathway's own, on that pathway. */
export const changeRequests = createServerFn({ method: 'GET' })
	.inputValidator(z.object({ documentId: id }))
	.handler(async ({ data, context }) => {
		const r = await import('#/update/change-requests.ts')
		return r.coreChangeRequests(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		})
	})
