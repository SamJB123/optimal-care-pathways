/**
 * The lifecycle as server functions: each binds the worker's environment and the
 * verified caller and hands off to `lifecycle.ts`, which the workerd tests exercise
 * directly. A refusal from the lifecycle reaches the page as its message.
 */

import { createServerFn } from '@tanstack/solid-start'
import { z } from 'zod'
import { PUBLISH_OVERRIDE_REASON_MAX } from '#/content/publish-override.ts'
import { AUDIENCES } from '#/ingest/legends.ts'
import { requireUser } from './env.ts'
import * as lifecycle from './lifecycle.ts'
import { lifecycleOf } from './lifecycle-env.ts'

const documentIdSchema = z.object({ documentId: z.string().min(1).max(64) })

export const documentState = createServerFn({ method: 'GET' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) =>
		lifecycle.documentState(await lifecycleOf(), data.documentId, requireUser(context.userId)),
	)

export const requestReview = createServerFn({ method: 'POST' })
	.inputValidator(documentIdSchema.extend({ note: z.string().trim().max(2000).nullable() }))
	.handler(async ({ data, context }) =>
		lifecycle.requestReview(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
			note: data.note || null,
		}),
	)

export const decideSection = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			reviewId: z.string().min(1).max(64),
			sectionId: z.string().min(1).max(64),
			decision: z.enum(['approved', 'changes_requested']),
			note: z.string().trim().max(2000).nullable(),
		}),
	)
	.handler(async ({ data, context }) => {
		const state = await lifecycle.decideSection(await lifecycleOf(), {
			...data,
			note: data.note || null,
			userId: requireUser(context.userId),
		})
		return { ...state, requestedAt: state.requestedAt.getTime() }
	})

/** A core's review: every section no one has edited approved as issued, in one step. */
export const approveAsIssued = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ reviewId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }) => {
		const { approved, state } = await lifecycle.approveAsIssued(await lifecycleOf(), {
			reviewId: data.reviewId,
			userId: requireUser(context.userId),
		})
		return { approved, decision: state.decision }
	})

/** A review: every section still undecided approved, in one step (decision 199). */
export const approveUndecided = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ reviewId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }) => {
		const { approved, state } = await lifecycle.approveUndecided(await lifecycleOf(), {
			reviewId: data.reviewId,
			userId: requireUser(context.userId),
		})
		return { approved, decision: state.decision }
	})

/** A pathway's current edition withdrawn: the draft again (decision 199). */
export const withdrawEdition = createServerFn({ method: 'POST' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) =>
		lifecycle.withdrawEdition(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
		}),
	)

export const publishReadiness = createServerFn({ method: 'GET' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) =>
		lifecycle.publishReadiness(await lifecycleOf(), data.documentId, requireUser(context.userId)),
	)

export const publishDocument = createServerFn({ method: 'POST' })
	.inputValidator(
		documentIdSchema.extend({
			label: z.string().trim().max(120).nullable(),
			releaseNotes: z.string().trim().max(5000).nullable(),
			overrideReason: z.string().trim().min(1).max(PUBLISH_OVERRIDE_REASON_MAX).optional(),
		}),
	)
	.handler(async ({ data, context }) =>
		lifecycle.publish(await lifecycleOf(), {
			documentId: data.documentId,
			userId: requireUser(context.userId),
			label: data.label || null,
			releaseNotes: data.releaseNotes || null,
			overrideReason: data.overrideReason,
		}),
	)

export const versionsOf = createServerFn({ method: 'GET' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) => {
		const lc = await lifecycleOf()
		// Membership is checked the same way every read is.
		await lifecycle.listComments(lc, data.documentId, requireUser(context.userId))
		return lifecycle.versionsOf(lc, data.documentId)
	})

/** A comment as the page carries it: timestamps as epoch ms. */
export type CommentWire = Omit<lifecycle.CommentRow, 'createdAt' | 'resolvedAt'> & {
	createdAt: number
	resolvedAt: number | null
}

const commentWire = (c: lifecycle.CommentRow): CommentWire => ({
	...c,
	createdAt: c.createdAt.getTime(),
	resolvedAt: c.resolvedAt?.getTime() ?? null,
})

export const listComments = createServerFn({ method: 'GET' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) =>
		(
			await lifecycle.listComments(
				await lifecycleOf(),
				data.documentId,
				requireUser(context.userId),
			)
		).map(commentWire),
	)

export const addComment = createServerFn({ method: 'POST' })
	.inputValidator(
		documentIdSchema.extend({
			sectionId: z.string().min(1).max(64),
			kind: z.enum(['comment', 'suggestion']),
			body: z.string().trim().min(1).max(5000),
			replyTo: z.string().min(1).max(64).nullable().optional(),
			mentions: z.array(z.string().min(1).max(64)).max(20).optional(),
			// The block it is about, the words selected there, and who it is for (V-6).
			anchor: z.string().min(1).max(120).nullable().optional(),
			quote: z.string().max(2000).nullable().optional(),
			audiences: z.array(z.enum(AUDIENCES)).max(AUDIENCES.length).optional(),
		}),
	)
	.handler(async ({ data, context }) =>
		commentWire(
			await lifecycle.addComment(await lifecycleOf(), {
				...data,
				userId: requireUser(context.userId),
			}),
		),
	)

export const resolveComment = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ commentId: z.string().min(1).max(64), resolved: z.boolean() }))
	.handler(async ({ data, context }) =>
		commentWire(
			await lifecycle.resolveComment(await lifecycleOf(), {
				...data,
				userId: requireUser(context.userId),
			}),
		),
	)

export const suggestionsForCore = createServerFn({ method: 'GET' })
	.inputValidator(documentIdSchema)
	.handler(async ({ data, context }) =>
		lifecycle.suggestionsForCore(await lifecycleOf(), data.documentId, requireUser(context.userId)),
	)

export const replyToSuggestion = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			suggestionId: z.string().min(1).max(64),
			body: z.string().trim().max(5000).nullable(),
			resolve: z.boolean(),
		}),
	)
	.handler(async ({ data, context }) => {
		const reply = await lifecycle.replyToSuggestion(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
		return reply ? commentWire(reply) : null
	})

/** Tick one of the template's notes done in a section the document holds (decision 177);
 *  the section's notes as they now stand. */
export const markNoteDone = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({
			sectionId: z.string().min(1).max(64),
			noteId: z.string().min(1).max(80),
			done: z.boolean(),
			by: z.string().max(200),
		}),
	)
	.handler(async ({ data, context }) =>
		lifecycle.markNoteDone(await lifecycleOf(), { ...data, userId: requireUser(context.userId) }),
	)

/** A core change under one of the pathway's blocks, seen (decision 164). */
export const acknowledgeDrift = createServerFn({ method: 'POST' })
	.inputValidator(
		z.object({ sectionId: z.string().min(1).max(64), blockId: z.string().min(1).max(120) }),
	)
	.handler(async ({ data, context }) => {
		await lifecycle.acknowledgeDrift(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
		return { ok: true }
	})

export const divergeSection = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ sectionId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }) => {
		await lifecycle.divergeSection(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
		return { ok: true }
	})

export const revertSection = createServerFn({ method: 'POST' })
	.inputValidator(z.object({ sectionId: z.string().min(1).max(64) }))
	.handler(async ({ data, context }) => {
		await lifecycle.revertSection(await lifecycleOf(), {
			...data,
			userId: requireUser(context.userId),
		})
		return { ok: true }
	})
