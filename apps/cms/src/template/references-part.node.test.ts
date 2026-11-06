/**
 * The References parts are true to the seeds: each template's key names a top-level section
 * of that template headed "References" with no words of its own, the one part of it that is.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { JsonNode } from '#/content/schema.ts'
import { seededCores } from '#/ingest/redrafts.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { mapTemplate } from './extract/map-to-content.ts'
import type { ExtractedDocument } from './extract/model.ts'
import { holdsReferences, REFERENCES_PARTS } from './references-part.ts'
import { TEMPLATE_ISSUE, TEMPLATES } from './templates.ts'

const appDir = join(import.meta.dirname, '..', '..')

const words = (node: JsonNode | null): string =>
	node
		? typeof node.text === 'string'
			? node.text
			: (node.content ?? []).map((n) => words(n)).join('')
		: ''

describe('the References parts', () => {
	const { cores } = seededCores(deterministicId)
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
	const sectionsOf = {
		cancer: cores.get('cancer')?.sections ?? [],
		population: cores.get('population')?.sections ?? [],
		principles: principles.sections,
	}

	for (const kind of ['cancer', 'population', 'principles'] as const) {
		it(`names the ${kind} template’s References heading, a part with no words of its own`, () => {
			const parts = sectionsOf[kind].filter((s) => holdsReferences(s.key))
			expect(parts.map((s) => [s.key, s.title, s.parentId])).toEqual([
				[REFERENCES_PARTS[kind], 'References', null],
			])
			expect(words(parts[0]?.bodyJson ?? null).trim()).toBe('')
		})
	}
})
