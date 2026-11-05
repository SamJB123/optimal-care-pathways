/**
 * The template registry holds more than one revision of a kind (F-3): issues side by side,
 * the core documents following the newest, every revision found by its id, and a kind's
 * revisions sharing one core document.
 */

import { describe, expect, it } from 'vitest'
import {
	registryOf,
	TEMPLATE_ISSUE,
	TEMPLATE_ISSUES,
	TEMPLATE_REGISTRY,
	TEMPLATES,
	type TemplateInfo,
	type TemplateIssue,
	templateById,
} from './templates.ts'

const october = TEMPLATE_ISSUES[0] as TemplateIssue

/** A later issue of every October template, as the post-CAPS revision will arrive. */
const next: TemplateIssue = {
	issue: '2027-02',
	issuedOn: '1 February 2027',
	label: 'After CAPS',
	templates: october.templates.map((t) => ({
		...t,
		issue: '2027-02',
		issuedOn: '1 February 2027',
		label: 'After CAPS',
		templateId: t.templateId.replace('2026-10', '2027-02'),
	})),
}

describe('the template registry', () => {
	it('holds October as the current issue, each revision found by its id', () => {
		expect(TEMPLATE_ISSUE).toBe('2026-10')
		expect(TEMPLATES.map((t) => t.templateId)).toEqual([
			'principles-2026-10',
			'cancer-2026-10',
			'population-2026-10',
		])
		for (const t of TEMPLATES) expect(templateById(t.templateId)).toBe(t)
		expect(TEMPLATE_REGISTRY.revisionsOf('cancer').map((t) => t.templateId)).toEqual([
			'cancer-2026-10',
		])
	})

	it('holds two revisions of a kind side by side: the newer current, both found, one core document', () => {
		// Registered newest first on purpose: the registry orders issues itself.
		const registry = registryOf([next, october])
		expect(registry.issues.map((i) => i.issue)).toEqual(['2026-10', '2027-02'])
		expect(registry.current.issue).toBe('2027-02')
		expect(registry.revisionsOf('cancer').map((t) => t.templateId)).toEqual([
			'cancer-2026-10',
			'cancer-2027-02',
		])
		expect(registry.byId('cancer-2026-10').issue).toBe('2026-10')
		expect(registry.byId('cancer-2027-02').issue).toBe('2027-02')
		// The core document is the kind's: the same slug in both revisions.
		expect(new Set(registry.revisionsOf('cancer').map((t) => t.coreSlug))).toEqual(
			new Set(['core-cancer']),
		)
		expect(() => registry.byId('cancer-2026-07')).toThrow(/unknown template revision/)
	})

	it('refuses a registry that would break those rules', () => {
		const cancer = october.templates.find((t) => t.kind === 'cancer') as TemplateInfo
		// The same issue twice.
		expect(() => registryOf([october, october])).toThrow(/registered twice/)
		// A template filed under an issue it does not name.
		expect(() =>
			registryOf([october, { ...next, templates: [{ ...cancer, templateId: 'cancer-2027-02' }] }]),
		).toThrow(/says issue 2026-10/)
		// Two of a kind in one issue.
		expect(() =>
			registryOf([
				{
					...october,
					templates: [...october.templates, { ...cancer, templateId: 'cancer-2026-10b' }],
				},
			]),
		).toThrow(/two cancer templates/)
		// A revision that would seed a second core document for its kind.
		expect(() =>
			registryOf([
				october,
				{
					...next,
					templates: [
						{
							...cancer,
							issue: '2027-02',
							templateId: 'cancer-2027-02',
							coreSlug: 'core-cancer-2027',
						},
					],
				},
			]),
		).toThrow(/a kind's core document moves between revisions/)
	})
})
