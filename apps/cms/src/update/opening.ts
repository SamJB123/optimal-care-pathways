/**
 * An update's opening (U-6, decision 192): the rows a pathway's update starts with, from its
 * migration (or, for an update already under way in Word, its imported draft). One function
 * for the seed (scripts/seed-legacy.ts) and for "Start an update" in the CMS (start.ts), so
 * both open an update the same way:
 *
 *   - its draft sections, each with the hash of what it would publish;
 *   - the draft version, and the BASELINE: the opening frozen as a version of its own, never
 *     published, that "changed since the migration" reads against;
 *   - its references, its sections' origins in the printed edition, and every passage of the
 *     edition in its state (decision 188).
 */

import { layeredBody } from '#/content/layers.ts'
import { publishableHash } from '#/content/publish.ts'
import { type JsonNode, normalBody } from '#/content/schema.ts'
import type * as schema from '#/db/schema.ts'
import type { LegacyImport } from '#/legacy/map-legacy.ts'
import { seedForm } from '#/legacy/seed-form.ts'

type SectionInsert = typeof schema.sections.$inferInsert
type VersionInsert = typeof schema.versions.$inferInsert
type VersionSectionInsert = typeof schema.versionSections.$inferInsert

export interface Opening {
	sections: SectionInsert[]
	versions: VersionInsert[]
	baseline: VersionSectionInsert[]
	references: LegacyImport['references']
	origins: LegacyImport['origins']
	passages: LegacyImport['passages']
}

/** The baseline's version number: the printed edition migrated, before the draft. */
export const BASELINE_VERSION_NO = 1

export async function openingOf(input: {
	result: LegacyImport
	/** Core section id → its body as the pathway's shared sections read it. */
	coreBodies: ReadonlyMap<string, JsonNode | null>
	actorId: string
	at: Date
	id: (kind: string, key: string) => string
}): Promise<Opening> {
	const { result, at } = input
	const subject = result.document.subject
	const normal = (body: JsonNode | null | undefined) => (body ? normalBody(body) : null)
	const sections: SectionInsert[] = await Promise.all(
		result.sections.map(async (section) => {
			// In the seed's form (legacy/seed-form.ts); what a shared section would publish is
			// core with its layers laid over it (decision 161).
			const s = seedForm(section)
			return {
				...s,
				updatedAt: at,
				draftHash: await publishableHash(
					s.ownership === 'shared' && s.coreSectionId
						? layeredBody(normal(input.coreBodies.get(s.coreSectionId)), s.layersJson)
						: (s.bodyJson ?? null),
					subject,
				),
			}
		}),
	)
	const baselineId = input.id('version', `baseline:${result.document.id}`)
	const versions: VersionInsert[] = [
		...result.versions,
		{
			id: baselineId,
			documentId: result.document.id,
			status: 'baseline',
			versionNo: BASELINE_VERSION_NO,
			label: 'The update’s baseline: the printed edition migrated into the template',
			createdBy: input.actorId,
		},
	]
	const addressOf = new Map(sections.map((s) => [s.id, s.address]))
	const baseline: VersionSectionInsert[] = sections.map((s) => ({
		versionId: baselineId,
		sectionId: s.id ?? '',
		parentAddress: s.parentId ? (addressOf.get(s.parentId) ?? null) : null,
		address: s.address,
		key: s.key ?? null,
		title: s.title ?? null,
		titleCitations: s.titleCitations ?? null,
		printedNumber: s.printedNumber ?? null,
		orderIndex: s.orderIndex,
		ownership: s.ownership ?? 'owned',
		hidden: s.hidden ?? false,
		pointOfCare: s.pointOfCare ?? false,
		bodyJson: s.bodyJson ?? null,
		notesJson: s.notesJson ?? null,
		layersJson: s.layersJson ?? null,
		bodyHash: s.draftHash ?? null,
		lastChangedVersionNo: BASELINE_VERSION_NO,
	}))
	return {
		sections,
		versions,
		baseline,
		references: result.references,
		origins: result.origins,
		passages: result.passages,
	}
}
