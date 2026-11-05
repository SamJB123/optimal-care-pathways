/**
 * The legacy import on the breast cancer pathway (the design-2021 family's exemplar,
 * decision 133): every body the seed writes parses against the content schema; the
 * scaffold is the template's; the placements the visual pass settled hold; citations
 * resolve; nothing is published, the printed edition staying the record (decision 166).
 *
 * Needs `legacy/extracted/breast-cancer-2nd-edition.model.json` (pnpm legacy:extract).
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deterministicId } from '../../scripts/ids.ts'
import { layeredBody } from '../content/layers.ts'
import { type JsonNode, parseBody } from '../content/schema.ts'
import { mapCoreDocument, mapTemplate } from '../template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../template/extract/model.ts'
import { TEMPLATE_ISSUE, templateByKey } from '../template/templates.ts'
import { LEGACY_PATHWAYS, legacyBySlug } from './catalogue.ts'
import { type LegacyImport, mapLegacy } from './map-legacy.ts'
import { LEGACY_PLACEMENTS, placementFor, requirePlacement } from './placements.ts'

const appDir = join(import.meta.dirname, '..', '..')
const read = (path: string): ExtractedDocument =>
	JSON.parse(readFileSync(join(appDir, path), 'utf8'))
const modelPath = 'legacy/extracted/breast-cancer-2nd-edition.model.json'

describe.skipIf(!existsSync(join(appDir, modelPath)))(
	'legacy import: breast cancer (second edition)',
	() => {
		const pathway = legacyBySlug('breast-cancer-2nd-edition')
		if (!pathway) throw new Error('catalogue entry missing')
		// The core document as the seed makes it: the template, and its guide as its QRG part.
		const core = mapCoreDocument({
			model: read(`template/${TEMPLATE_ISSUE}/extracted/cancer-template.model.json`),
			guide: read(`template/${TEMPLATE_ISSUE}/extracted/qrg-cancer-template.model.json`),
			template: templateByKey('cancer-template'),
			orgId: 'central',
			id: deterministicId,
		})
		const result: LegacyImport = mapLegacy({
			model: read(modelPath),
			pathway,
			core,
			id: deterministicId,
			orgId: 'pending:breast-cancer',
			actorId: 'test',
		})
		/** What a section of the draft reads: its own body, or core's with the edition's text
		 *  laid over it (decision 161). */
		const reads = (address: string): JsonNode | null => {
			const s = result.sections.find((r) => r.address === address)
			if (!s) return null
			if (s.ownership !== 'shared' || !s.coreSectionId) return s.bodyJson ?? null
			const coreBody = core.sections.find((c) => c.id === s.coreSectionId)?.bodyJson ?? null
			return layeredBody(coreBody, s.layersJson)
		}

		it('writes bodies the content schema accepts, everywhere, read through their layers', () => {
			for (const s of result.sections) {
				if (s.bodyJson) parseBody(s.bodyJson)
				const body = reads(s.address)
				if (body) parseBody(body)
			}
			for (const s of result.legacySections) parseBody(s.bodyJson)
		})

		it('scaffolds the pathway from the template spine, each section carrying the template’s rule', () => {
			const addresses = new Set(result.sections.map((s) => s.address))
			for (const c of core.sections.filter((s) => !s.apparatus && !s.instructions))
				expect(addresses.has(c.address)).toBe(true)
			for (const c of core.sections.filter((s) => s.instructions))
				expect(addresses.has(c.address)).toBe(false)
			// Every template section is held block by block over core's (161), and carries
			// whether it is shared core content or the pathway's to write (186).
			const overCore = result.sections.filter((s) => s.ownership === 'shared')
			expect(overCore.length).toBe(
				core.sections.filter((s) => !s.apparatus && !s.instructions).length,
			)
			for (const s of overCore) {
				expect(s.bodyJson).toBeNull()
				const c = core.sections.find((r) => r.id === s.coreSectionId)
				expect(c).toBeDefined()
				expect(s.pathwayOwnership).toBe(c?.pathwayOwnership)
			}
			// The edition's text is fed into the templated sections as amendments over core
			// (decision 188): where the template hands a section over, it is the pathway's text
			// in core's place; in shared core content every core block stands and the
			// edition's follows, to place.
			for (const s of overCore) {
				if (!s.layersJson?.inserts.length) continue
				if (s.pathwayOwnership === 'shared') {
					expect(s.layersJson.omitted, s.address).toEqual([])
					expect(s.layersJson.inserts[0]?.after, s.address).not.toBeNull()
				}
			}
			// Every passage of the edition is in one state; what stands in the draft has its block,
			// to place only in shared sections.
			const byId = new Map(result.sections.map((s) => [s.id, s]))
			expect(result.passages.length).toBeGreaterThan(1000)
			for (const p of result.passages) {
				expect(['placed', 'to-place', 'covered', 'rule']).toContain(p.state)
				if (p.state === 'placed' || p.state === 'to-place') {
					expect(p.blockId, p.text).toBeTruthy()
					const at = byId.get(p.sectionId ?? '')
					expect(at, p.text).toBeDefined()
					if (p.state === 'to-place') expect(at?.pathwayOwnership).toBe('shared')
				} else expect(p.sectionId).toBeNull()
			}
			// Breast's printed prevention list stands beside core's 1.1 Prevention.
			const prevention = result.passages.find((p) =>
				p.text.startsWith('avoiding or limiting alcohol'),
			)
			expect(prevention?.state).toBe('to-place')
			expect(byId.get(prevention?.sectionId ?? '')?.address).toBe('1.1')
			expect(new Set(result.sections.map((s) => s.address)).size).toBe(result.sections.length)
			expect(new Set(result.sections.map((s) => s.id)).size).toBe(result.sections.length)
			for (const s of result.sections)
				if (s.parentId) expect(result.sections.some((p) => p.id === s.parentId)).toBe(true)
		})

		it('places the legacy step sections the visual pass settled', () => {
			const to = (key: string) =>
				result.ledger.placements
					.filter((p) => p.legacyKey === key)
					.map((p) => `${p.how}:${p.destination}`)
			expect(to('step-1/risk-factors-for-female-breast-cancer')).toEqual(['title:1.1.1'])
			expect(to('step-1/risk-reduction')).toEqual(['title:1.1.2'])
			expect(to('step-1/early-detection/screening-recommendations')).toEqual(['title:1.2.1'])
			expect(to('step-2/signs-and-symptoms')).toEqual(['title:2.1'])
			expect(to('step-2/initial-referral')).toEqual(['title:2.3'])
			expect(to('step-3/staging-investigations-for-distant-disease')).toEqual(['title:3.3'])
			expect(to('step-3/performance-status')).toEqual(['title:3.4'])
			expect(to('step-4/treatment-options/surgery')).toEqual(['title:4.4.1'])
			expect(to('step-4/treatment-options/radiation-therapy')).toEqual(['title:4.4.2'])
			expect(to('step-6/advance-care-planning')).toEqual(['title:6.8'])
			expect(to('step-6/palliative-care')).toEqual(['title:6.7'])
			// Every step's supportive care goes to the template's per-step section.
			for (const n of [2, 3, 4, 5, 6, 7])
				expect(to(`step-${n}/support-and-communication/supportive-care`)).toEqual([
					`title:${n}/supportive-care`,
				])
			// A shared match: the draft carries the core text; the legacy text stays in the
			// printed edition, joined to the section by its origin (decision 166).
			expect(to('step-1/prevention')).toEqual(['diverged:1.1'])
			expect(to('step-1')).toEqual(['diverged:1'])
			expect(result.sections.find((s) => s.address === '1.1')?.ownership).toBe('shared')
			expect(
				result.sections.some(
					(s) => s.address === '1/introduction' || s.address === '1.1/prevention',
				),
			).toBe(false)
			// Research into the step's own Research and clinical trials (October gives every
			// step one); standing homes (decisions 155–156): patient communication into the
			// step's supportive care, the GP's into the step's primary healthcare provider section.
			expect(to('step-3/research-and-clinical-trials')).toEqual(['title:3.7'])
			expect(
				to('step-3/support-and-communication/communication-with-patients-carers-and-families'),
			).toEqual(['rule:3/supportive-care'])
			expect(
				to('step-3/support-and-communication/communication-with-the-general-practitioner'),
			).toEqual(['diverged:3.6'])
			// What the template has no numbered place for goes where the placements table says:
			// an unnumbered subsection under a template section (the template's rule: added
			// headings are non-numbered and sit within a section), flagged for the reviewer.
			expect(to('step-1/risk-assessment-tools')).toEqual(['table:1.1.1/risk-assessment-tools'])
			const tools = result.sections.find((s) => s.address === '1.1.1/risk-assessment-tools')
			expect(tools?.printedNumber).toBeNull()
			expect(tools?.parentId).toBe(result.sections.find((s) => s.address === '1.1.1')?.id)
			expect(tools?.migrationNote).toMatch(
				/^unplaced: printed as 1\.4 under Step 1; placed under 1\.1\.1/,
			)
			const unplaced = result.sections.filter((s) => s.migrationNote?.startsWith('unplaced'))
			expect(unplaced.map((s) => s.address)).toEqual(['1.1.1/risk-assessment-tools'])
			for (const s of unplaced) {
				expect(s.canonical).toBe(false)
				expect(s.ownership).toBe('owned')
				expect(s.printedNumber).toBeNull()
			}
			// Nothing an added section carries reads as a template number.
			for (const s of result.sections)
				if (!s.canonical && s.coreSectionId === null) expect(s.printedNumber).toBeNull()
		})

		it('refuses an unplaced section the placements table does not know, by name', () => {
			expect(() => requirePlacement('breast-cancer', '9.9', 'No such heading', 9)).toThrow(
				/no placement for the legacy section "9\.9 No such heading" of breast-cancer \(Step 9\)/,
			)
			expect(placementFor('breast-cancer', '1.4', ' risk  assessment tools ')?.home).toBe('1.1.1')
		})

		it('names a template section of the right audience in every placements row', () => {
			const population = mapTemplate({
				model: read(`template/${TEMPLATE_ISSUE}/extracted/population-template.model.json`),
				template: templateByKey('population-template'),
				orgId: 'central',
				id: deterministicId,
			})
			const addresses = {
				cancer: new Set(core.sections.map((s) => s.address)),
				population: new Set(population.sections.map((s) => s.address)),
			}
			for (const row of LEGACY_PLACEMENTS) {
				const entry = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === row.pathway)
				expect(entry, `${row.pathway} is not a catalogued pathway`).toBeDefined()
				if (!entry) continue
				expect(
					addresses[entry.audience].has(row.home),
					`${row.pathway}: "${row.title}" → ${row.home} is not a ${entry.audience} template section`,
				).toBe(true)
				expect(row.why.length).toBeGreaterThan(20)
			}
			// One row per section: no two rows claim the same legacy heading.
			const keys = LEGACY_PLACEMENTS.map(
				(r) => `${r.pathway}|${r.printed}|${r.title.toLowerCase()}`,
			)
			expect(new Set(keys).size).toBe(keys.length)
		})

		it('turns timeframe subsections into timeframe boxes and checklists into point-of-care items', () => {
			const body = reads
			const types = (node: JsonNode | null | undefined): string[] => {
				const out: string[] = []
				const walk = (n: JsonNode) => {
					out.push(n.type)
					for (const c of n.content ?? []) walk(c)
				}
				if (node) walk(node)
				return out
			}
			expect(types(body('2.1'))).toContain('timeframe')
			expect(types(body('4.4.1'))).toContain('timeframe')
			// Every printed row of the summary table has a box (decision 148).
			expect(result.ledger.timeframes.figureRows).toBeGreaterThanOrEqual(8)
			expect(
				result.ledger.timeframes.rows.every((r) => r.source === 'body' || r.destination !== null),
			).toBe(true)
			// The guide is the pathway's QRG part, seeded from the guide template (Q-1), and the
			// edition's guide is placed into it (Q-3): every section of it point-of-care.
			const part = result.sections.find((s) => s.address === 'quick-reference-guide')
			expect(part?.pointOfCare).toBe(true)
			const inPart = result.sections.filter((s) => s.address.startsWith('quick-reference-guide/'))
			expect(inPart.every((s) => s.pointOfCare)).toBe(true)
			// No guide hangs under a step of the body any more.
			expect(result.sections.some((s) => /^\d\/quick-reference-guide/.test(s.address))).toBe(false)
			// A panel the guide template has a section of its title for goes there; one it has
			// none for (a Checklist) is a section of its own under the step's, flagged, its
			// check items point-of-care (decision 152).
			const into = (key: string) =>
				result.ledger.placements.filter((p) => p.legacyKey === key).map((p) => p.destination)
			expect(into('summary/step-1/risk-factors')).toEqual([
				expect.stringMatching(/^quick-reference-guide\/.*\/prevention\/risk-factors$/),
			])
			const checklists = inPart.filter((s) => s.title === 'Checklist')
			expect(checklists.length).toBeGreaterThan(0)
			for (const c of checklists) {
				expect(c.migrationNote).toMatch(/^proposed: the published guide’s “Checklist”/)
				expect(JSON.stringify(c.bodyJson)).toContain('"pointOfCare":true')
			}
		})

		it('carries the front matter as statements, nothing twice', () => {
			// The template's title placeholders read as the edition prints them: the title page
			// is the document's title, the edition slot's heading the edition.
			expect(
				result.sections.find((s) => s.address === 'optimal-care-pathway-for-people-with')?.title,
			).toBe('Optimal care pathway for people with breast cancer')
			const edition = result.sections.find((s) => s.address === 'x-edition')
			expect(edition?.title).toBe('Second edition')
			const text = JSON.stringify(reads('x-edition'))
			expect(text).not.toContain('Second edition')
			expect(text).toContain('Published June 2021')
			expect(text).not.toMatch(/S E C O N D|SECOND EDITION/)
			const front = result.legacySections.find((s) => s.key === 'front-matter')
			const printed = JSON.stringify(front?.bodyJson)
			expect(printed).not.toMatch(/S E C O N D/)
			expect((printed.match(/Second edition/g) ?? []).length).toBe(1)
		})

		it('reads the references and resolves the author–year citations', () => {
			expect(result.references.length).toBeGreaterThan(80)
			expect(result.ledger.citations.matched).toBeGreaterThan(180)
			expect(result.ledger.citations.unmatched.length).toBeLessThan(12)
			// The legacy bodies cite legacy references only (the template scaffold's own
			// bodies cite the core's rows, which is right: shared content is stored once).
			const cited = new Set<string>()
			const walk = (n: JsonNode) => {
				const referenceId = n.attrs?.referenceId
				if (n.type === 'citation' && typeof referenceId === 'string') cited.add(referenceId)
				for (const c of n.content ?? []) walk(c)
			}
			for (const s of result.legacySections) if (s.bodyJson) walk(s.bodyJson)
			expect(cited.size).toBeGreaterThan(60)
			const ids = new Set(result.references.map((r) => r.id))
			for (const id of cited) expect(ids.has(id)).toBe(true)
		})

		it('publishes nothing: the printed edition is the record, the migration the draft', () => {
			// Decision 166: no CMS version claims to be the published edition. The draft is
			// numbered 2, the print being the pathway's first.
			expect(result.versions).toHaveLength(1)
			const [draft] = result.versions
			expect(draft?.status).toBe('draft')
			expect(draft?.versionNo).toBe(2)
			// The print, as the reader holds it, with its edition and date.
			expect(result.legacyDocument.edition).toBe('Second edition')
			expect(result.legacyDocument.publicationDate?.slice(0, 7)).toBe('2021-06')
			expect(result.document.slug).toBe('breast-cancer')
			// The step's own introduction the edition printed stays in the print, joined to
			// the step section it belongs to by its origin.
			const step1 = result.sections.find((s) => s.address === '1')
			const origins = result.origins.filter((o) => o.sectionId === step1?.id)
			expect(origins.length).toBeGreaterThan(0)
			const intro = result.legacySections.find((s) => s.id === origins[0]?.legacySectionId)
			expect(JSON.stringify(intro?.bodyJson)).toContain(
				'This step outlines recommendations for the prevention',
			)
		})

		it('records where every placed body came from', () => {
			const sectionIds = new Set(result.sections.map((s) => s.id))
			const legacyIds = new Set(result.legacySections.map((s) => s.id))
			for (const o of result.origins) {
				expect(sectionIds.has(o.sectionId)).toBe(true)
				expect(legacyIds.has(o.legacySectionId)).toBe(true)
			}
			// Every legacy section is accounted for: placed, provenance, merged or derived.
			const seen = new Set(result.ledger.placements.map((p) => p.legacyKey))
			for (const s of result.legacySections) expect(seen.has(s.key ?? '')).toBe(true)
		})
	},
)
