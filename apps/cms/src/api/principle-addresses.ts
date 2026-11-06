/**
 * Where the Principles' sections are now, by key (P-5): what a link to a Principle finds its
 * address by wherever it is rendered, and what publishing checks a pathway's links against.
 * Their published edition's live sections; the draft's, while the Principles have never
 * published (as a shared section reads core's draft, decision 98). Null where the Principles
 * are not in the system.
 */

import { and, eq } from 'drizzle-orm'
import type { PrincipleAddresses } from '#/content/typed-links.ts'
import { type Db, schema } from '#/db/index.ts'
import { outlineOrder } from '#/lib/outline.ts'

export async function principleAddresses(d: Db): Promise<PrincipleAddresses | null> {
	const doc = (
		await d
			.select({ id: schema.documents.id, slug: schema.documents.slug })
			.from(schema.documents)
			.where(and(eq(schema.documents.kind, 'core'), eq(schema.documents.audience, 'principles')))
			.limit(1)
	)[0]
	if (!doc) return null
	const published = (
		await d
			.select({ versionId: schema.publishedVersions.versionId })
			.from(schema.publishedVersions)
			.where(eq(schema.publishedVersions.documentId, doc.id))
			.limit(1)
	)[0]
	const byKey: Record<string, string> = {}
	if (published) {
		const rows = await d
			.select({ key: schema.versionSections.key, address: schema.versionSections.address })
			.from(schema.versionSections)
			.where(
				and(
					eq(schema.versionSections.versionId, published.versionId),
					eq(schema.versionSections.hidden, false),
				),
			)
		for (const r of rows) if (r.key) byKey[r.key] = r.address
		return { slug: doc.slug, byKey }
	}
	const rows = await d
		.select({
			id: schema.sections.id,
			parentId: schema.sections.parentId,
			orderIndex: schema.sections.orderIndex,
			key: schema.sections.key,
			address: schema.sections.address,
			hidden: schema.sections.hidden,
			apparatus: schema.sections.apparatus,
		})
		.from(schema.sections)
		.where(eq(schema.sections.documentId, doc.id))
	// A hidden or apparatus section takes its subtree with it: the page shows none of it.
	const left = new Set<string>()
	for (const s of outlineOrder(rows)) {
		const out = s.hidden || s.apparatus || (s.parentId !== null && left.has(s.parentId))
		if (out) left.add(s.id)
		else if (s.key) byKey[s.key] = s.address
	}
	return { slug: doc.slug, byKey }
}
