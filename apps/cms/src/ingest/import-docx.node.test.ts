/**
 * The Word import of the redrafts under way (I-1, I-2; decisions 165, 175, 182, 183), over
 * the real files. They are confidential and never committed (background_material/), so the
 * suite runs where they are and is skipped elsewhere.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { deterministicId } from '../../scripts/ids.ts'
import { walkNodes } from '../content/derived.ts'
import { layeredBody, sameWords, wordsOf } from '../content/layers.ts'
import type { JsonNode } from '../content/schema.ts'
import { legacyBySlug } from '../legacy/catalogue.ts'
import { type LegacyImport, mapLegacy } from '../legacy/map-legacy.ts'
import { type MappedTemplate, mapCoreDocument } from '../template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../template/extract/model.ts'
import { readDocx } from '../template/extract/read-docx.ts'
import { TEMPLATE_ISSUE, templateByKey } from '../template/templates.ts'
import { redraftCorrections, redraftReadOptions } from './corrections.ts'
import { type DocxComment, readDocxComments } from './docx-comments.ts'
import { type DocxImport, importDocx } from './import-docx.ts'
import { audiencesOf, LEGENDS, legendComment } from './legends.ts'

const appDir = join(import.meta.dirname, '..', '..')
const repoDir = join(appDir, '..', '..')
const read = (path: string): ExtractedDocument => JSON.parse(readFileSync(path, 'utf8'))

interface Redraft {
	slug: string
	subject: string
	templateKey: string
	legacy: string
	file: string
}

const COLORECTAL: Redraft = {
	slug: 'colorectal-cancer',
	subject: 'colorectal cancer',
	templateKey: 'cancer-template',
	legacy: 'colorectal-cancer-2nd-edition',
	file: join(
		repoDir,
		'background_material/20261105/colorectal_cancer_update/DRAFT Optimal care pathway for people with colorectal cancer v3 201026.docx',
	),
}

const OLDER_PEOPLE: Redraft = {
	slug: 'older-people-with-cancer',
	subject: 'older people with cancer',
	templateKey: 'population-template',
	legacy: 'optimal-care-pathway-for-older-people-with-cancer',
	file: join(
		repoDir,
		'background_material/20261105/older_people_update/DRAFT Optimal care pathway for older people with cancer 04 Nov 2026.docx',
	),
}

const legacyModelOf = (r: Redraft) => join(appDir, `legacy/extracted/${r.legacy}.model.json`)
const present = (r: Redraft) => existsSync(r.file) && existsSync(legacyModelOf(r))

function importRedraft(r: Redraft): {
	comments: DocxComment[]
	imported: DocxImport
	core: MappedTemplate
	redraft: ExtractedDocument
	draft: LegacyImport
} {
	const template = templateByKey(r.templateKey)
	const extracted = (key: string) =>
		read(join(appDir, `template/${TEMPLATE_ISSUE}/extracted/${key}.model.json`))
	const core = mapCoreDocument({
		model: extracted(r.templateKey),
		guide: template.guide ? extracted(template.guide.key) : null,
		template,
		orgId: 'central',
		id: deterministicId,
	})
	const pathway = legacyBySlug(r.legacy)
	if (!pathway) throw new Error('catalogue entry missing')
	const draft = mapLegacy({
		model: read(legacyModelOf(r)),
		pathway,
		core,
		id: deterministicId,
		orgId: `pending:${r.slug}`,
		actorId: 'test',
	})
	const bytes = new Uint8Array(readFileSync(r.file))
	const comments = readDocxComments(bytes)
	const redraft = readDocx(bytes, r.file, redraftReadOptions(r.templateKey, r.slug))
	const templateFile = join(appDir, `template/${TEMPLATE_ISSUE}/source/${template.sourceFile}`)
	const imported = importDocx({
		slug: r.slug,
		subject: r.subject,
		redraft: redraft.model,
		media: redraft.media,
		templateMedia: readDocx(new Uint8Array(readFileSync(templateFile)), templateFile).media,
		comments,
		template,
		core,
		draft,
		id: deterministicId,
		templateModel: extracted(r.templateKey),
	})
	return { comments, imported, core, redraft: redraft.model, draft }
}

/** The sections hidden as dropped whose heading the redraft still has (by its Word id, or the
 *  one its corrections retyped): a section of the draft lost whole. Every hidden section's
 *  words are out of `lostWords`'s sight, so this is what stands for them. */
function hiddenButDrafted(
	imported: DocxImport,
	core: MappedTemplate,
	redraft: ExtractedDocument,
	slug: string,
): string[] {
	const headings = new Set<string>()
	const visit = (sections: ExtractedDocument['sections']) => {
		for (const s of sections) {
			if (s.paraId) headings.add(redraftCorrections(slug).sections[s.paraId]?.core ?? s.paraId)
			visit(s.children)
		}
	}
	visit(redraft.sections)
	return imported.sections
		.filter((s) => s.hidden)
		.flatMap((s) => {
			const source = core.sections.find((c) => c.id === s.coreSectionId)?.source
			return source && headings.has(source) ? [`${s.address} (${source})`] : []
		})
}

/** Every block of Word's text that does not read in the CMS with its words (the subject
 *  filled, as core's "[cancer type]" reads): under its own id, as the pathway's own
 *  (`_moved`), or inside a block that reads word for word under the same id. */
function lostWords(imported: DocxImport, core: MappedTemplate, subject: string): string[] {
	const lost: string[] = []
	const coreBodies = new Map(core.sections.map((s) => [s.id, s.bodyJson]))
	for (const s of imported.sections) {
		const whole = imported.full.get(s.id)
		if (!whole || s.hidden) continue
		const reading =
			s.ownership === 'shared' && s.coreSectionId
				? layeredBody(coreBodies.get(s.coreSectionId) ?? null, s.layersJson)
				: s.bodyJson
		const read = new Map<string, JsonNode>()
		walkNodes(reading as JsonNode, (n) => {
			const blockId = n.attrs?.blockId
			if (typeof blockId === 'string') read.set(blockId, n)
		})
		const check = (n: JsonNode) => {
			const blockId = n.attrs?.blockId
			const shown =
				typeof blockId === 'string'
					? (read.get(blockId) ?? read.get(`${blockId}_moved`) ?? null)
					: null
			if (shown && sameWords(shown, n, subject)) return
			if (n.content?.some((c) => c.type === 'text')) {
				lost.push(`${s.address}: ${wordsOf(n).slice(0, 80)} ≠ ${wordsOf(shown).slice(0, 80)}`)
				return
			}
			for (const c of n.content ?? []) check(c)
		}
		check(whole)
	}
	return lost
}

describe.skipIf(!present(OLDER_PEOPLE))('the older people redraft, imported from Word', () => {
	let imported: DocxImport
	let core: MappedTemplate
	let redraft: ExtractedDocument
	beforeAll(() => {
		;({ imported, core, redraft } = importRedraft(OLDER_PEOPLE))
	}, 120_000)

	it('opens and reads every section: its layers over core are valid bodies', () => {
		expect(imported.report.sections.invalid).toEqual([])
	})

	it('hides only the template sections the redraft does not have', () => {
		expect(hiddenButDrafted(imported, core, redraft, OLDER_PEOPLE.slug)).toEqual([])
	})

	it('is lossless: every drafted word of every section reads in the CMS as Word has it', () => {
		expect(lostWords(imported, core, OLDER_PEOPLE.subject)).toEqual([])
	})

	it('puts every reference in a comment in place of the words typed for it (183 as amended, 185)', () => {
		const r = imported.report.commentReferences
		expect(r.unplaced).toEqual([])
		expect(r.atBlockEnd).toEqual([])
		expect(r.listed).toBe(16)
		expect(r.notes).toBe(15)
		// van Walree et al. 2019, which no comment gives (corrections.ts, names).
		expect(r.added).toBe(1)
		expect(r.markers).toBe(161)
		expect(r.cited).toBe(211)
		// Hayes et al. 2019 once and van Walree et al. 2019 twice by correction; ten names
		// by the same name commented elsewhere.
		expect(r.names).toEqual({ byComment: 198, bySameName: 10, byCorrection: 3 })
	})

	it('makes Appendix F’s lettered list references, its raised letters citations, all as the drafters set them (V-4, 187)', () => {
		// a–gg: 33 references, each cited once by the table's raised letters ("a,b" two at once);
		// no raised text in the section is left unread.
		expect(imported.report.lettered).toEqual({
			lists: 1,
			references: 33,
			citations: 33,
			unconverted: [],
		})
		const podsiadlo = imported.references.find((r) => r.citation.startsWith('Podsiadlo D'))
		expect(podsiadlo?.citation).toContain('The timed ‘Up & Go’')
		// The list stays where its drafters set it; each raised letter cites its item and prints
		// the letter, the commas between letters their raised text.
		let listed = false
		const letters: string[] = []
		for (const body of imported.full.values())
			walkNodes(body, (n) => {
				if (n.attrs?.source === '7C30555F') listed = true
				if (n.type === 'citation' && n.attrs?.referenceId === podsiadlo?.id)
					letters.push(String(n.attrs?.letter))
			})
		expect(listed).toBe(true)
		expect(letters).toHaveLength(1)
		expect(letters[0]).toMatch(/^[a-z]{1,2}$/)
	})

	it('joins the retyped Pharmacogenetics heading to core’s section by its correction', () => {
		const section = imported.sections.find((s) => s.address === '3.2.3')
		expect(section?.hidden).toBe(false)
		expect(section?.title).toBe('Pharmacogenetics')
	})
})

describe.skipIf(!present(COLORECTAL))('the colorectal redraft, imported from Word', () => {
	let comments: DocxComment[]
	let imported: DocxImport
	let core: MappedTemplate
	let redraft: ExtractedDocument
	let draft: LegacyImport
	beforeAll(() => {
		;({ comments, imported, core, redraft, draft } = importRedraft(COLORECTAL))
	}, 120_000)

	it('opens and reads every section: its layers over core are valid bodies', () => {
		expect(imported.report.sections.invalid).toEqual([])
		expect(imported.report.sections.layered).toBeGreaterThan(0)
		expect(imported.report.sections.asCore).toBeGreaterThan(0)
	})

	it('hides only the template sections the redraft does not have', () => {
		// 1.1, 2.3 and 3.2 were hidden while the QRG part's sections of the same Word ids
		// stood for them (inQrgPart).
		expect(hiddenButDrafted(imported, core, redraft, COLORECTAL.slug)).toEqual([])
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

	it('reads drafted text as drafted, in the template’s instruction colour only (176 addendum)', () => {
		// The redraft keeps one resource entry in an instruction style, its title in link
		// blue: read from the redraft itself, link blue was taken for the instruction colour
		// and every linked word left its sentence.
		const about = imported.sections.find((s) => s.address === 'about-optimal-care-pathways')
		const coreAbout = core.sections.find((s) => s.id === about?.coreSectionId)
		const reading = layeredBody(coreAbout?.bodyJson ?? null, about?.layersJson)
		expect(wordsOf(reading)).toContain(
			'OCPs are embedded within the Australian Cancer Plan as national standards for delivery of high-quality, consistent cancer care. Their development is guided by the National Optimal Care Pathways Framework, which',
		)
	})

	it('is lossless: every drafted word of every section reads in the CMS as Word has it', () => {
		expect(lostWords(imported, core, COLORECTAL.subject)).toEqual([])
	})

	it('puts the original figure in place of the snip pasted from the PDF (I-3)', () => {
		expect(imported.report.figures.replaced).toBe(1)
		const srcs: string[] = []
		for (const body of imported.full.values())
			walkNodes(body, (n) => {
				if (n.type === 'image' && typeof n.attrs?.src === 'string') srcs.push(n.attrs.src)
			})
		expect(srcs).toContain('/redraft-figures/colorectal-cancer/ifobt-triage.png')
		// Nothing of the redraft's own is served from the template's figures.
		expect(srcs.filter((s) => s.includes('/cancer-template/image39'))).toEqual([])
	})

	it('puts every reference in a comment in place of the words typed for it (183 as amended, 185)', () => {
		const r = imported.report.commentReferences
		// Every uncoloured comment is a published reference or listed in corrections.ts (the
		// import refuses otherwise).
		expect(r.unplaced).toEqual([])
		expect(r.atBlockEnd).toEqual([])
		expect(r.listed).toBe(7)
		expect(r.notes).toBe(3)
		// "Updated 2023" (three comments, one reference). Scottish Government 2025, AIHW
		// 2018c, Ball 2022, Mowat 2021 and Pin-Vieito 2021, which the redraft's comments gave
		// as new, are the published edition's own since its June 2026 amendment.
		expect(r.added).toBe(1)
		expect(r.matched).toBe(19)
		expect(r.markers).toBe(19)
		expect(r.cited).toBe(22)
		// The two names after "distress", whose comments sit on the word before them.
		expect(r.names).toEqual({ byComment: 20, bySameName: 0, byCorrection: 2 })
		// "… in 2020 (Cancer Australia 2020b)." still reads so (decision 187): the name is the
		// citation, printing the drafters' words; the parentheses round it are their text.
		let paragraph: JsonNode | undefined
		for (const body of imported.full.values())
			walkNodes(body, (n) => {
				if (n.attrs?.source === '4FB6BC1E') paragraph = n
			})
		const printed = (paragraph?.content ?? [])
			.map((n) => (n.type === 'citation' ? String(n.attrs?.authorDate) : (n.text ?? '')))
			.join('')
		expect(printed).toContain(
			'the fourth most commonly diagnosed cancer in 2020 (Cancer Australia 2020b).',
		)
		expect(paragraph?.content?.find((n) => n.type === 'citation')?.attrs?.authorDate).toBe(
			'Cancer Australia 2020b',
		)
		// Comment 97's Scottish referral guidelines are the published edition's reference, cited
		// as that one and never added a second time.
		const published = draft.references.filter((ref) =>
			ref.citation.startsWith('Scottish Government 2025'),
		)
		expect(published).toHaveLength(1)
		expect(
			imported.references.filter((ref) => ref.citation.startsWith('Scottish Government 2025')),
		).toEqual([])
		const cited = new Set<string>()
		for (const body of imported.full.values())
			walkNodes(body, (n) => {
				if (n.type === 'citation' && typeof n.attrs?.referenceId === 'string')
					cited.add(n.attrs.referenceId)
			})
		expect(cited.has(published[0]?.id ?? '')).toBe(true)
	})
})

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
		before: null,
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
