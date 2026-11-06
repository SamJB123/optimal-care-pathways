/**
 * The section map between revisions (T-3): proposed from the headings' Word ids, every row
 * with its why; checked whole before any migration; and taken by the mapper, so a section a
 * revision continues keeps its key and a new one has its revision's own.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deterministicId } from '../../../scripts/ids.ts'
import { mapTemplate } from '../extract/map-to-content.ts'
import type { ExtractedDocument } from '../extract/model.ts'
import { TEMPLATE_ISSUE, TEMPLATES } from '../templates.ts'
import { proposeSectionMap, type SectionMap, sectionMapProblems } from './section-map.ts'

const earlier = [
	{ key: 'K1', address: '1', title: 'Prevention', source: 'AAAA0001' },
	{ key: 'K2', address: '1.1', title: 'Risk factors', source: 'AAAA0002' },
	{ key: 'K3', address: '1.2', title: 'Screening', source: 'AAAA0003' },
]
// The revision renumbers screening to 1.1, retitles it, drops risk factors and adds one.
const next = [
	{ address: '1', title: 'Prevention', source: 'AAAA0001' },
	{ address: '1.1', title: 'Screening and early detection', source: 'AAAA0003' },
	{ address: '1.2', title: 'Prehabilitation', source: 'BBBB0001' },
]

describe('the section map between revisions (T-3)', () => {
	const map = proposeSectionMap({
		kind: 'cancer',
		from: { templateId: 'cancer-2026-10', sections: earlier },
		to: { templateId: 'cancer-2027-03', sections: next },
	})

	it('is proposed from the headings’ Word ids, each row with its why', () => {
		expect(map.rows.map((r) => [r.to, r.key, r.how])).toEqual([
			['1', 'K1', 'word-id'],
			['1.1', 'K3', 'word-id'],
			['1.2', null, 'new'],
		])
		expect(map.rows[1]?.why).toBe(
			'Its heading is Word paragraph AAAA0003, as 1.2 was; now 1.1; retitled from “Screening”.',
		)
		expect(map.removed.map((r) => [r.address, r.key])).toEqual([['1.1', 'K2']])
		expect(sectionMapProblems(map, { from: earlier, to: next })).toEqual([])
	})

	it('names everything that stops a migration: unmapped, twice, unaccounted, unexplained', () => {
		const broken: SectionMap = {
			...map,
			rows: [
				{ to: '1', key: 'K1', how: 'word-id', why: 'Same heading.' },
				{ to: '1.1', key: 'K1', how: 'decided', why: '' },
			],
			removed: [],
		}
		expect(sectionMapProblems(broken, { from: earlier, to: next })).toEqual([
			'1.1 has no why.',
			'1.2 of cancer-2027-03 is not mapped.',
			'K1 is continued 2 times.',
			'1.1 of cancer-2026-10 is neither continued nor removed.',
			'1.2 of cancer-2026-10 is neither continued nor removed.',
		])
	})

	it('keeps the earlier keys through the mapper, a new section’s its own revision’s', () => {
		const template = TEMPLATES.find((t) => t.kind === 'principles')
		if (!template) throw new Error('no Principles template')
		const model: ExtractedDocument = JSON.parse(
			readFileSync(
				join(
					import.meta.dirname,
					'..',
					'..',
					'..',
					'template',
					TEMPLATE_ISSUE,
					'extracted',
					`${template.key}.model.json`,
				),
				'utf8',
			),
		)
		const first = mapTemplate({ model, template, orgId: 'central', id: deterministicId })
		const [kept, ...rest] = first.sections
		if (!kept) throw new Error('no sections')
		// The same file read as a later revision: all but its first section continue.
		const later = { ...template, issue: '2027-03', templateId: 'principles-2027-03' }
		const sectionMap: SectionMap = {
			kind: 'principles',
			from: template.templateId,
			to: later.templateId,
			rows: [
				{ to: kept.address, key: null, how: 'new', why: 'Read as new for the test.' },
				...rest.map((s) => ({
					to: s.address,
					key: s.key,
					how: 'word-id' as const,
					why: 'Same heading.',
				})),
			],
			removed: [{ key: kept.key ?? '', address: kept.address, why: 'Read as new for the test.' }],
		}
		const second = mapTemplate({
			model,
			template: later,
			orgId: 'central',
			id: deterministicId,
			sectionMap,
		})
		expect(second.sections.slice(1).map((s) => s.key)).toEqual(rest.map((s) => s.key))
		expect(second.sections[0]?.key).not.toBe(kept.key)
		expect(second.sections[0]?.key).toBe(
			deterministicId('key', `core:principles:2027-03:${kept.address}`),
		)
	})
})
