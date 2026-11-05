/**
 * The redrafts under way in Word (decision 165, I-2), and the draft each one makes: the
 * pathway's migration from its printed edition, with the redraft imported over it as the
 * draft (import-docx.ts). One place for both the seed (scripts/seed-legacy.ts) and the
 * round trip (export/round-trip.ts, T-6), so the round trip reads what the seed writes.
 *
 * Confidential: the files are read from background_material, never committed. A pathway
 * whose file is absent keeps its migration from the printed edition as its draft. Node only
 * (it reads the files).
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withAuthorYears } from '#/content/author-year.ts'
import { LEGACY_PATHWAYS, type LegacyPathway } from '#/legacy/catalogue.ts'
import type { LegacyImport } from '#/legacy/map-legacy.ts'
import { type HyperlinkTargets, hyperlinkTargets } from '#/template/extract/hyperlinks.ts'
import {
	type MappedTemplate,
	mapCoreDocument,
	mapTemplate,
} from '#/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import {
	guideTemplate,
	TEMPLATE_ISSUE,
	TEMPLATES,
	type TemplateInfo,
} from '#/template/templates.ts'
import { redraftReadOptions } from './corrections.ts'
import { readDocxComments } from './docx-comments.ts'
import { type CommentInsert, type DocxImport, importDocx } from './import-docx.ts'

const appDir = join(import.meta.dirname, '..', '..')
export const repoDir = join(appDir, '..', '..')

const extracted = (key: string): ExtractedDocument =>
	JSON.parse(
		readFileSync(
			join(appDir, 'template', TEMPLATE_ISSUE, 'extracted', `${key}.model.json`),
			'utf8',
		),
	)

/**
 * The cores as the template seed writes them (seed-templates.ts), by kind, each with its quick
 * reference guide as its QRG part (Q-1), which the edition's guide is placed into (Q-3); their
 * "<hyperlink to be added>" notes resolved the same way, so a pathway's own copy of a template
 * section does not keep a note the template itself has turned into a link.
 */
export function seededCores(id: (kind: string, key: string) => string): {
	hyperlinks: HyperlinkTargets
	cores: Map<TemplateInfo['kind'], MappedTemplate>
} {
	const principles = TEMPLATES.find((t) => t.kind === 'principles')
	if (!principles) throw new Error('the Principles template is not catalogued')
	const hyperlinks = hyperlinkTargets(
		mapTemplate({
			model: extracted(principles.key),
			template: principles,
			orgId: 'central',
			id,
		}),
		LEGACY_PATHWAYS,
	)
	const cores = new Map(
		TEMPLATES.filter((t) => t.kind !== 'principles').map((t) => [
			t.kind,
			mapCoreDocument({
				model: extracted(t.key),
				guide: t.guide ? extracted(t.guide.key) : null,
				template: t,
				orgId: 'central',
				id,
				hyperlinks,
			}),
		]),
	)
	return { hyperlinks, cores }
}

/** Each redraft's Word file, by pathway slug, from the repository's root. */
export const REDRAFTS: Readonly<Record<string, string>> = {
	'colorectal-cancer':
		'background_material/20261105/colorectal_cancer_update/DRAFT Optimal care pathway for people with colorectal cancer v3 201026.docx',
	'older-people-with-cancer':
		'background_material/20261105/older_people_update/DRAFT Optimal care pathway for older people with cancer 04 Nov 2026.docx',
}

/** A pathway's redraft file, where it is on this machine. */
export function redraftPath(pathwaySlug: string): string | null {
	const file = REDRAFTS[pathwaySlug]
	const path = file ? join(repoDir, file) : null
	return path && existsSync(path) ? path : null
}

/** Each quick reference guide redrafted in Word, its own file written on the guide template
 *  (decision 187), by pathway slug, from the repository's root. None has been sent yet: the
 *  two redrafts name their guides as resources, never hold them. */
export const GUIDE_REDRAFTS: Readonly<Record<string, string>> = {}

/** A pathway's guide redraft file, where it is on this machine. */
export function guideRedraftPath(pathwaySlug: string): string | null {
	const file = GUIDE_REDRAFTS[pathwaySlug]
	const path = file ? join(repoDir, file) : null
	return path && existsSync(path) ? path : null
}

export interface RedraftDraft {
	/** The migration with the redraft as its draft: its sections, references and origins. */
	drafted: LegacyImport
	comments: CommentInsert[]
	imported: DocxImport
	/** The redraft as the Word reader reads it, and its embedded files by path. */
	model: ExtractedDocument
	media: ReadonlyMap<string, Uint8Array>
	template: TemplateInfo
}

/** The draft a redraft makes over the pathway's migration (`migrated`). */
export function draftFromRedraft(input: {
	pathway: LegacyPathway
	/** The Word file. */
	path: string
	core: MappedTemplate
	migrated: LegacyImport
	id: (kind: string, key: string) => string
	hyperlinks?: HyperlinkTargets
}): RedraftDraft {
	const { pathway, migrated } = input
	const template = TEMPLATES.find((t) => t.kind === pathway.audience)
	if (!template) throw new Error(`no template for ${pathway.audience}`)
	const bytes = new Uint8Array(readFileSync(input.path))
	const read = readDocx(bytes, input.path, redraftReadOptions(template.key, pathway.pathwaySlug))
	// The template's own media, which tell its figures carried in the redraft from the
	// redraft's own (I-3).
	const templatePath = join(appDir, 'template', TEMPLATE_ISSUE, 'source', template.sourceFile)
	const templateMedia = readDocx(new Uint8Array(readFileSync(templatePath)), templatePath).media
	const imported = importDocx({
		slug: pathway.pathwaySlug,
		subject: pathway.subject,
		redraft: read.model,
		media: read.media,
		templateMedia,
		comments: readDocxComments(bytes),
		template,
		core: input.core,
		draft: migrated,
		id: input.id,
		...(input.hyperlinks ? { hyperlinks: input.hyperlinks } : {}),
		templateModel: extracted(template.key),
	})
	return {
		drafted: {
			...migrated,
			sections: imported.sections,
			// The published edition's references and the redraft's own, lettered as one list
			// (V-8): two of one author and year are told apart across both.
			references: withAuthorYears([...migrated.references, ...imported.references]),
			origins: imported.origins,
		},
		comments: imported.comments,
		imported,
		model: read.model,
		media: read.media,
		template,
	}
}

/**
 * The draft a quick reference guide redrafted in Word makes over the pathway's draft (Q-3):
 * its QRG part read from the guide's own file, as the document's file is read into the rest
 * (I-1, `draftFromRedraft`). The guide is its template's Word file revised, so it joins the
 * QRG part's sections by the guide's own Word ids; the document's sections stand as `drafted`
 * has them.
 */
export function draftFromGuide(input: {
	pathway: LegacyPathway
	/** The guide's Word file (its name, where its bytes are given). */
	path: string
	/** Its bytes, where they are not read from `path` (an export read back). */
	bytes?: Uint8Array
	core: MappedTemplate
	/** The pathway's draft as it stands: its migration, or its document redraft's. */
	drafted: LegacyImport
	id: (kind: string, key: string) => string
	hyperlinks?: HyperlinkTargets
}): RedraftDraft {
	const { pathway, drafted } = input
	const template = TEMPLATES.find((t) => t.kind === pathway.audience)
	if (!template) throw new Error(`no template for ${pathway.audience}`)
	const guide = guideTemplate(template)
	if (!guide) throw new Error(`the ${template.kind} template issues no quick reference guide`)
	const bytes = input.bytes ?? new Uint8Array(readFileSync(input.path))
	// Read with the guide template's corrections and the guide file's own (corrections.ts,
	// `<slug>:guide`): a file's Word ids are its own.
	const read = readDocx(
		bytes,
		input.path,
		redraftReadOptions(guide.key, `${pathway.pathwaySlug}:guide`),
	)
	const guidePath = join(appDir, 'template', TEMPLATE_ISSUE, 'source', guide.sourceFile)
	const templateMedia = readDocx(new Uint8Array(readFileSync(guidePath)), guidePath).media
	const imported = importDocx({
		slug: pathway.pathwaySlug,
		subject: pathway.subject,
		redraft: read.model,
		media: read.media,
		templateMedia,
		comments: readDocxComments(bytes),
		template,
		core: input.core,
		draft: drafted,
		id: input.id,
		...(input.hyperlinks ? { hyperlinks: input.hyperlinks } : {}),
		templateModel: extracted(guide.key),
		file: 'guide',
	})
	return {
		drafted: {
			...drafted,
			sections: imported.sections,
			references: withAuthorYears([...drafted.references, ...imported.references]),
			origins: imported.origins,
		},
		comments: imported.comments,
		imported,
		model: read.model,
		media: read.media,
		template: guide,
	}
}
