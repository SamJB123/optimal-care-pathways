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
import { guideHeading } from '#/lib/labels.ts'
import { citationStyleOf } from '#/server/citation-style.ts'
import { envOf } from '#/server/env.ts'
import {
	getComposed,
	getDocumentFull,
	getQuickReferenceGuide,
	listDocuments,
	listVersions,
} from './operations.ts'
import { principleAddresses } from './principle-addresses.ts'
import { populationPanels } from './principle-panels.ts'
import { type ApiContext, versionOf } from './published.ts'
import { apiContext } from './server.ts'

/** These pages print editions published in the template. A pathway still on its printed
 *  edition is read in the legacy reader (decision 166), where its page sends the reader:
 *  here it has no edition, though the API serves its print (decision 198). */
async function inTemplate(ctx: ApiContext, slug: string, version?: number): Promise<void> {
	const v = await versionOf(ctx.d, slug, version)
	if (v.printed)
		throw new Error(
			version === undefined
				? `"${v.title}" has no published version.`
				: `"${v.title}" has no published version ${version}.`,
		)
}

/** A population pathway a cancer pathway can be read with: one published in the template,
 *  whose blocks the layered reading lays in (a printed edition has none, decision 198). */
const readsWith = (d: { kind: string; audience: string; structure: string }): boolean =>
	d.kind === 'pathway' && d.audience === 'population' && d.structure === 'template'

/** References with their Word-set words as typed nodes (V-8), checked as bodies are. */
const typedReferences = <R extends { content: unknown[] | null }>(refs: R[]) =>
	refs.map((r) => ({
		...r,
		content: r.content ? r.content.flatMap((n) => contentNode(n) ?? []) : null,
	}))

/** The quick reference guide for /p/{slug}/quick-reference-guide (Q-4): the pathway's guide
 *  part, with what the reading frame needs; and the population pathways it reads with. */
export const publishedGuide = createServerFn({ method: 'GET' })
	.inputValidator(
		z.object({ slug: z.string().min(1).max(120), version: z.number().int().positive().optional() }),
	)
	.handler(async ({ data }) => {
		const { env } = await envOf()
		const ctx = apiContext(env)
		await inTemplate(ctx, data.slug, data.version)
		// The page renders typed nodes: the json form, checked against the content schema.
		const guide = await getQuickReferenceGuide.handler({ ...data, format: 'json' }, ctx)
		const row = await ctx.d
			.select({ accent: schema.documents.accent, templateId: schema.documents.templateId })
			.from(schema.documents)
			.where(eq(schema.documents.slug, guide.document.slug))
			.limit(1)
		return {
			...guide,
			// A pathway's guide prints no template notes.
			sections: guide.sections.map(({ content, notes: _notes, ...section }) => ({
				...section,
				title: guideHeading(section.title, guide.document),
				body: contentNode(content),
			})),
			references: typedReferences(guide.references),
			citationStyle: await citationStyleOf(ctx.d, row[0]?.templateId ?? null),
			accent: row[0]?.accent ?? null,
			// A link to a Principle goes where the Principles have it now (P-5).
			principles: await principleAddresses(ctx.d),
			// A cancer pathway's guide reads with the population pathways' guides (Q-4).
			readWith:
				guide.document.kind === 'pathway' && guide.document.audience === 'cancer'
					? (await listDocuments.handler({}, ctx)).documents
							.filter(readsWith)
							.map((d) => ({ slug: d.slug, title: d.title }))
					: [],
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
		await inTemplate(ctx, data.slug, data.version)
		const full = await getDocumentFull.handler({ ...data, format: 'json' }, ctx)
		const [versions, row, principles] = await Promise.all([
			listVersions.handler({ slug: full.document.slug }, ctx),
			ctx.d
				.select({ accent: schema.documents.accent, templateId: schema.documents.templateId })
				.from(schema.documents)
				.where(eq(schema.documents.slug, full.document.slug))
				.limit(1),
			principleAddresses(ctx.d),
		])
		return {
			...full,
			// A link to a Principle goes where the Principles have it now (P-5).
			principles,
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
			// The Principles gather every published population pathway's considerations (P-4).
			...(full.document.audience === 'principles' ? { panels: await populationPanels(ctx.d) } : {}),
			// A cancer pathway reads with any published population pathway (P-1).
			readWith:
				full.document.kind === 'pathway' && full.document.audience === 'cancer'
					? (await listDocuments.handler({}, ctx)).documents
							.filter(readsWith)
							.map((d) => ({ slug: d.slug, title: d.title }))
					: [],
		}
	})

/**
 * The published reading for its page (P-1). Use the same headings, groups
 * and references as the API, with the colours and choices for this page.
 */
export const composedReading = createServerFn({ method: 'GET' })
	.inputValidator(
		z.object({
			cancer: z.string().min(1).max(120),
			population: z.string().min(1).max(600),
			// The pathways' guides read together (Q-4).
			guide: z.boolean().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { env } = await envOf()
		const ctx = apiContext(env)
		const composed = await getComposed.handler(
			{
				cancer: data.cancer,
				population: data.population,
				format: 'json',
				part: data.guide ? 'guide' : undefined,
			},
			ctx,
		)
		const sources = new Map([composed.cancer, ...composed.populations].map((d) => [d.slug, d]))
		const rows = await ctx.d
			.select({
				slug: schema.documents.slug,
				partnerSlug: schema.documents.partnerSlug,
				accent: schema.documents.accent,
			})
			.from(schema.documents)
		const accentOf = new Map(
			rows.flatMap((r) => [
				[r.slug, r.accent] as const,
				...(r.partnerSlug ? [[r.partnerSlug, r.accent] as const] : []),
			]),
		)
		return {
			cancer: composed.cancer,
			readWith: (await listDocuments.handler({}, ctx)).documents
				.filter(readsWith)
				.map((d) => ({ slug: d.slug, title: d.title })),
			guide: data.guide === true,
			populations: composed.populations,
			accents: Object.fromEntries([...sources.keys()].map((s) => [s, accentOf.get(s) ?? null])),
			sections: composed.sections.map(({ content, notes: _notes, ...section }) => {
				const body = contentNode(content)
				return {
					...section,
					...(data.guide && {
						title: guideHeading(section.title, sources.get(section.from)),
						headings: section.headings.map((h) => ({
							...h,
							title: guideHeading(h.title, sources.get(h.from)),
						})),
					}),
					// Each block beside its source, in order.
					blocks: section.blocks.map((b, i) => ({ ...b, node: body?.content?.[i] ?? null })),
				}
			}),
			references: typedReferences(composed.references),
			// A link to a Principle goes where the Principles have it now (P-5).
			principles: await principleAddresses(ctx.d),
		}
	})

/** The population pathways a cancer pathway can be read with: every published one. */
export const populationPathways = createServerFn({ method: 'GET' }).handler(async () => {
	const { env } = await envOf()
	const ctx = apiContext(env)
	const { documents } = await listDocuments.handler({}, ctx)
	return documents
		.filter(readsWith)
		.map((d) => ({ slug: d.slug, title: d.title, subject: d.subject }))
})
