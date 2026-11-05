/**
 * The Word import of the redrafts under way (I-1, I-2; decisions 165, 175, 182, 183), over
 * the real files. They are confidential and never committed (background_material/), so the
 * suite runs where they are and is skipped elsewhere.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { deterministicId } from '../../scripts/ids.ts'
import { legacyBySlug } from '../legacy/catalogue.ts'
import { mapLegacy } from '../legacy/map-legacy.ts'
import { readOptionsFor } from '../template/extract/leftovers.ts'
import { mapTemplate } from '../template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../template/extract/model.ts'
import { readDocx } from '../template/extract/read-docx.ts'
import { TEMPLATE_ISSUE, templateByKey } from '../template/templates.ts'
import { type DocxComment, readDocxComments } from './docx-comments.ts'
import { type DocxImport, importDocx } from './import-docx.ts'
import { audiencesOf, LEGENDS, legendComment } from './legends.ts'

const appDir = join(import.meta.dirname, '..', '..')
const repoDir = join(appDir, '..', '..')
const redraft = join(
	repoDir,
	'background_material/20261105/colorectal_cancer_update/DRAFT Optimal care pathway for people with colorectal cancer v3 201026.docx',
)
const legacyModel = join(appDir, 'legacy/extracted/colorectal-cancer-2nd-edition.model.json')
const read = (path: string): ExtractedDocument => JSON.parse(readFileSync(path, 'utf8'))

describe.skipIf(!existsSync(redraft) || !existsSync(legacyModel))(
	'the colorectal redraft, imported from Word',
	() => {
		let comments: DocxComment[]
		let imported: DocxImport
		beforeAll(() => {
			const template = templateByKey('cancer-template')
			const core = mapTemplate({
				model: read(
					join(appDir, `template/${TEMPLATE_ISSUE}/extracted/cancer-template.model.json`),
				),
				template,
				orgId: 'central',
				id: deterministicId,
			})
			const pathway = legacyBySlug('colorectal-cancer-2nd-edition')
			if (!pathway) throw new Error('catalogue entry missing')
			const draft = mapLegacy({
				model: read(legacyModel),
				pathway,
				core,
				id: deterministicId,
				orgId: 'pending:colorectal-cancer',
				actorId: 'test',
			})
			const bytes = new Uint8Array(readFileSync(redraft))
			comments = readDocxComments(bytes)
			imported = importDocx({
				slug: 'colorectal-cancer',
				subject: 'colorectal cancer',
				redraft: readDocx(bytes, redraft, readOptionsFor('cancer-template')).model,
				comments,
				template,
				core,
				draft,
				id: deterministicId,
			})
		}, 120_000)

		it('opens and reads every section: its layers over core are valid bodies', () => {
			expect(imported.report.sections.invalid).toEqual([])
			expect(imported.report.sections.layered).toBeGreaterThan(0)
			expect(imported.report.sections.asCore).toBeGreaterThan(0)
		})

		it('gives core’s blocks core’s ids by provenance, so most of the redraft reads as core', () => {
			expect(imported.report.blocks.coreIds).toBeGreaterThan(imported.report.blocks.pathwayOwn)
		})

		it('reads every comment, with its thread, anchor and words', () => {
			expect(comments).toHaveLength(71)
			expect(comments.filter((c) => c.parent)).toHaveLength(7)
			expect(comments.every((c) => c.anchor !== null && c.quote !== '')).toBe(true)
			expect(imported.comments).toHaveLength(71)
			expect(imported.comments.filter((c) => c.replyTo)).toHaveLength(7)
		})

		it('takes each comment’s audience from the document’s own legend (decision 182)', () => {
			expect(imported.report.comments.byAudience).toEqual({
				digitisation: 9,
				'cancer-australia': 3,
				developer: 0,
				template: 27,
				none: 32,
			})
		})

		it('cites a published reference only where a comment’s words match it (decision 183)', () => {
			const r = imported.report.commentReferences
			expect(r.cited + r.onCoreText).toBe(r.matched)
			expect(imported.report.references.pathway).toBe(0)
		})
	},
)

describe('a document’s legend', () => {
	const comment = (id: string, text: string, highlights: string[] = []): DocxComment => ({
		id,
		author: 'A',
		date: null,
		text,
		highlights,
		colours: [],
		anchor: null,
		quote: '',
		parent: null,
		done: false,
	})
	const legend = LEGENDS['older-people-with-cancer']
	if (!legend) throw new Error('legend missing')
	const key = comment('1', legend.says.join('\n'), ['green', 'cyan', 'magenta'])

	it('is found by what it says, and a document whose legend says otherwise is refused', () => {
		expect(legendComment([key, comment('2', 'Agreed.')], legend).id).toBe('1')
		expect(() => legendComment([comment('2', 'Agreed.')], legend)).toThrow(/legend has changed/)
	})

	it('names a comment’s audiences by its highlights, and none for the legend itself', () => {
		expect(audiencesOf(comment('3', 'Note', ['magenta', 'cyan']), legend, '1')).toEqual([
			'cancer-australia',
			'developer',
		])
		expect(audiencesOf(comment('4', 'Agreed.'), legend, '1')).toEqual([])
		expect(audiencesOf(key, legend, '1')).toEqual([])
	})
})
