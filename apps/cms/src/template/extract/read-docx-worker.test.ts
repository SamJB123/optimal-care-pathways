/**
 * The Word reader in the Workers runtime (workerd, with the deployment's `nodejs_compat`):
 * reading each template's Word file as the worker carries it (decision 180) gives the model
 * the extractor wrote in Node, field for field. The reader inflates with node:zlib and parses
 * with xml-dom.ts; this is the proof that both hold in the runtime the CMS deploys to, and
 * that the parser reads Word exactly as jsdom's did (the committed models were jsdom's).
 */

import { describe, expect, it } from 'vitest'
import { templateFile } from '#/export/template-files.ts'
import cancer from '../../../template/2026-10/extracted/cancer-template.model.json' with {
	type: 'json',
}
import population from '../../../template/2026-10/extracted/population-template.model.json' with {
	type: 'json',
}
import principles from '../../../template/2026-10/extracted/principles.model.json' with {
	type: 'json',
}
import { TEMPLATES } from '../templates.ts'
import { readOptionsFor } from './leftovers.ts'
import { readDocx } from './read-docx.ts'

const COMMITTED: Readonly<Record<string, unknown>> = {
	'cancer-template': cancer,
	'population-template': population,
	principles,
}

describe('the Word reader in workerd', () => {
	for (const template of TEMPLATES)
		it(`reads ${template.key} as the extractor did in Node`, () => {
			const { model } = readDocx(
				templateFile(template.key),
				template.sourceFile,
				readOptionsFor(template.key),
			)
			expect(JSON.parse(JSON.stringify(model))).toEqual(COMMITTED[template.key])
		})
})
