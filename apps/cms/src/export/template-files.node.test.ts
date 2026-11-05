/**
 * The templates' Word files built into the worker (decision 180): each is the source file,
 * byte for byte, and opens as the base an export writes onto.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TEMPLATE_ISSUE, TEMPLATES } from '#/template/templates.ts'
import { openTemplate } from './template-base.ts'
import { templateFile } from './template-files.ts'

describe('the templates built into the worker', () => {
	it('carries each template’s Word file as it is', async () => {
		for (const template of TEMPLATES) {
			const file = join(
				import.meta.dirname,
				'..',
				'..',
				'template',
				TEMPLATE_ISSUE,
				'source',
				template.sourceFile,
			)
			const built = templateFile(template.key)
			expect(Buffer.from(built).equals(readFileSync(file)), template.key).toBe(true)
			expect((await openTemplate(built)).paragraphs.size, template.key).toBeGreaterThan(500)
		}
	})

	it('carries each quick reference guide’s too, which the QRG part is written with', async () => {
		for (const { guide } of TEMPLATES) {
			if (!guide) continue
			const file = join(
				import.meta.dirname,
				'..',
				'..',
				'template',
				TEMPLATE_ISSUE,
				'source',
				guide.sourceFile,
			)
			const built = templateFile(guide.key)
			expect(Buffer.from(built).equals(readFileSync(file)), guide.key).toBe(true)
			expect((await openTemplate(built)).paragraphs.size, guide.key).toBeGreaterThan(100)
		}
	})
})
