/**
 * Every version records the template revision it follows (F-3), held by the database
 * (`versions_follow_template`): two revisions of a kind stand side by side in the templates
 * table, and a core document moving from one to the next leaves its published version on
 * the revision it was published under.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env } from 'cloudflare:test'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, schema } from '#/db/index.ts'

async function twoRevisions() {
	const d = db(env.DB)
	const suffix = crypto.randomUUID()
	const older = `cancer-older-${suffix}`
	const newer = `cancer-newer-${suffix}`
	await d.insert(schema.templates).values([
		{ id: older, kind: 'cancer', label: 'Older issue', sourceFile: 'cancer-template.docx' },
		{ id: newer, kind: 'cancer', label: 'Newer issue', sourceFile: 'cancer-template.docx' },
	])
	const documentId = `core-${suffix}`
	await d.insert(schema.documents).values({
		id: documentId,
		kind: 'core',
		templateId: older,
		orgId: 'central-test',
		slug: `core-cancer-${suffix}`,
		title: 'Core content',
		subject: '[cancer type]',
		audience: 'cancer',
	})
	return { d, suffix, older, newer, documentId }
}

const versionsOf = (d: ReturnType<typeof db>, documentId: string) =>
	d
		.select({ versionNo: schema.versions.versionNo, templateId: schema.versions.templateId })
		.from(schema.versions)
		.where(eq(schema.versions.documentId, documentId))
		.orderBy(asc(schema.versions.versionNo))

describe('versions follow their template revision (F-3)', () => {
	it('records the revision each version followed, two revisions of a kind side by side', async () => {
		const { d, suffix, older, newer, documentId } = await twoRevisions()
		// Published on the older revision.
		await d.insert(schema.versions).values({
			id: `v1-${suffix}`,
			documentId,
			status: 'published',
			versionNo: 1,
			createdBy: 'test',
		})
		// The core document moves to the newer revision (T-4's migration does this); the
		// draft it opens follows that one, and the published version keeps its own.
		await d
			.update(schema.documents)
			.set({ templateId: newer })
			.where(eq(schema.documents.id, documentId))
		await d.insert(schema.versions).values({
			id: `v2-${suffix}`,
			documentId,
			status: 'draft',
			versionNo: 2,
			createdBy: 'test',
		})
		expect(await versionsOf(d, documentId)).toEqual([
			{ versionNo: 1, templateId: older },
			{ versionNo: 2, templateId: newer },
		])
		const held = await d
			.select({ id: schema.templates.id })
			.from(schema.templates)
			.where(eq(schema.templates.kind, 'cancer'))
		expect(held.map((r) => r.id)).toEqual(expect.arrayContaining([older, newer]))
	})

	it('keeps the revision a door names itself', async () => {
		const { d, suffix, older, newer, documentId } = await twoRevisions()
		await d
			.update(schema.documents)
			.set({ templateId: newer })
			.where(eq(schema.documents.id, documentId))
		await d.insert(schema.versions).values({
			id: `v1-${suffix}`,
			documentId,
			status: 'archived',
			versionNo: 1,
			createdBy: 'test',
			templateId: older,
		})
		expect(await versionsOf(d, documentId)).toEqual([{ versionNo: 1, templateId: older }])
	})
})
