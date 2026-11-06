/**
 * The Principles' population panels' registry (P-4) is true to the seeds: every note it names
 * is a note of the Principles under that principle, and every key a section of the population
 * template titled as the principle; the eight principles, once each.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { seededCores } from '#/ingest/redrafts.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { mapTemplate } from './extract/map-to-content.ts'
import type { ExtractedDocument } from './extract/model.ts'
import { PRINCIPLE_PANELS } from './principle-panels.ts'
import { TEMPLATE_ISSUE, TEMPLATES } from './templates.ts'

const appDir = join(import.meta.dirname, '..', '..')

describe('the Principles’ population panels', () => {
	const principlesTemplate = TEMPLATES.find((t) => t.kind === 'principles')
	if (!principlesTemplate) throw new Error('no Principles template')
	const model: ExtractedDocument = JSON.parse(
		readFileSync(
			join(appDir, 'template', TEMPLATE_ISSUE, 'extracted', `${principlesTemplate.key}.model.json`),
			'utf8',
		),
	)
	const principles = mapTemplate({
		model,
		template: principlesTemplate,
		orgId: 'central',
		id: deterministicId,
	})
	const population = seededCores(deterministicId).cores.get('population')

	it('names each principle once', () => {
		expect(PRINCIPLE_PANELS.map((p) => p.principle)).toEqual([
			'Person-centred care',
			'Equity',
			'Safe and quality care',
			'Multidisciplinary care',
			'Supportive care',
			'Navigation and care coordination',
			'Communication',
			'Research and clinical trials',
		])
	})

	it('stands each panel in place of a note of the Principles, under its principle', () => {
		const byId = new Map(principles.sections.map((s) => [s.id, s]))
		const topOf = (id: string | null | undefined): string | null => {
			let at = id ? byId.get(id) : undefined
			while (at?.parentId) at = byId.get(at.parentId)
			return at?.title ?? null
		}
		for (const panel of PRINCIPLE_PANELS) {
			const holder = principles.sections.find((s) => s.notes.some((n) => n.id === panel.note))
			expect(holder, panel.principle).toBeDefined()
			expect(topOf(holder?.id), panel.principle).toBe(panel.principle)
		}
	})

	it('reads each from the population template’s section for the principle', () => {
		for (const panel of PRINCIPLE_PANELS) {
			const section = population?.sections.find((s) => s.key === panel.population)
			expect(section?.title, panel.principle).toBe(panel.principle)
		}
	})
})
