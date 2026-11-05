/**
 * Server functions for the public read page (/p/{slug}): the published document in
 * full, through the same operation the API serves, with each body checked against the
 * content schema so the page renders typed nodes. No identity: published content.
 */

import { createServerFn } from '@tanstack/solid-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { parseNotes } from '#/content/notes.ts'
import { contentNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import { citationStyleOf } from '#/server/citation-style.ts'
import { envOf } from '#/server/env.ts'
import { getDocumentFull, getQuickReferenceGuide, listVersions } from './operations.ts'
import { apiContext } from './server.ts'

/** References with their Word-set words as typed nodes (V-8), checked as bodies are. */
const typedReferences = <R extends { content: unknown[] | null }>(refs: R[]) =>
	refs.map((r) => ({
		...r,
		content: r.content ? r.content.flatMap((n) => contentNode(n) ?? []) : null,
	}))

/** The derived quick reference guide for /p/{slug}/quick-reference-guide. */
export const publishedGuide = createServerFn({ method: 'GET' })
	.inputValidator(
		z.object({ slug: z.string().min(1).max(120), version: z.number().int().positive().optional() }),
	)
	.handler(async ({ data }) => {
		const { env } = await envOf()
		const ctx = apiContext(env)
		// The page renders typed nodes: the json form, checked against the content schema.
		const guide = await getQuickReferenceGuide.handler({ ...data, format: 'json' }, ctx)
		const row = await ctx.d
			.select({ accent: schema.documents.accent })
			.from(schema.documents)
			.where(eq(schema.documents.slug, guide.document.slug))
			.limit(1)
		return {
			...guide,
			// The guide prints a pathway's point-of-care lists: never a template's notes.
			sections: guide.sections.map(({ content, notes: _notes, ...section }) => ({
				...section,
				body: contentNode(content),
			})),
			items: guide.items.map(({ content, ...item }) => ({ ...item, list: contentNode(content) })),
			references: typedReferences(guide.references),
			accent: row[0]?.accent ?? null,
		}
	})

/** The published page (/p/{slug}, and /p/{slug}/v/{n} for an earlier edition): the document
 *  in full at that version, its family colour, and every edition readers can open, for the
 *  imprint's list. */
export const publishedDocumentFull = createServerFn({ method: 'GET' })
	.inputValidator(
		z.object({ slug: z.string().min(1).max(120), version: z.number().int().positive().optional() }),
	)
	.handler(async ({ data }) => {
		const { env } = await envOf()
		const ctx = apiContext(env)
		const full = await getDocumentFull.handler({ ...data, format: 'json' }, ctx)
		const [versions, row] = await Promise.all([
			listVersions.handler({ slug: full.document.slug }, ctx),
			ctx.d
				.select({ accent: schema.documents.accent, templateId: schema.documents.templateId })
				.from(schema.documents)
				.where(eq(schema.documents.slug, full.document.slug))
				.limit(1),
		])
		return {
			...full,
			// The page prints the document's citation style (V-8).
			citationStyle: await citationStyleOf(ctx.d, row[0]?.templateId ?? null),
			// A template's page prints its notes where they stood (decision 177).
			sections: full.sections.map(({ content, notes, ...section }) => ({
				...section,
				body: contentNode(content),
				notes: parseNotes(notes),
			})),
			references: typedReferences(full.references),
			accent: row[0]?.accent ?? null,
			editions: versions.versions.filter((v) => v.status !== 'draft'),
		}
	})
