/**
 * Proposes the section map from a kind's revision before to its newest (T-3), for review:
 *
 *   pnpm exec tsx scripts/section-map.ts <cancer|population|principles>
 *   → src/template/revisions/<kind>-<from>-to-<to>.ts
 *
 * Each of the newest revision's sections continues the earlier section whose heading has its
 * Word paragraph id, or is new; each earlier section no heading continues is removed. A
 * reviewer corrects what Word's ids cannot say (how: 'decided', with the why), and commits
 * the file; the seed maps the revision with it and the core migration (T-4) refuses to run
 * while sectionMapProblems lists anything. Writes one file, never a database.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mapTemplate } from '../src/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../src/template/extract/model.ts'
import { proposeSectionMap, sectionMapProblems } from '../src/template/revisions/section-map.ts'
import { TEMPLATE_REGISTRY } from '../src/template/templates.ts'
import { deterministicId } from './ids.ts'

const kind = process.argv[2]
if (kind !== 'cancer' && kind !== 'population' && kind !== 'principles') {
	console.error('Usage: tsx scripts/section-map.ts <cancer|population|principles>')
	process.exit(1)
}
const revisions = TEMPLATE_REGISTRY.revisionsOf(kind)
const [from, to] = revisions.slice(-2)
if (!from || !to) {
	console.log(`Only one revision of the ${kind} template is registered: nothing to map.`)
	process.exit(0)
}
const read = (issue: string, key: string): ExtractedDocument =>
	JSON.parse(
		readFileSync(
			join(import.meta.dirname, '..', 'template', issue, 'extracted', `${key}.model.json`),
			'utf8',
		),
	)
const outFile = join(
	import.meta.dirname,
	'..',
	'src',
	'template',
	'revisions',
	`${kind}-${from.templateId}-to-${to.templateId}.ts`,
)
if (existsSync(outFile)) {
	console.error(`${outFile} exists: it is the reviewed map. Move it aside to propose afresh.`)
	process.exit(1)
}
const earlier = mapTemplate({
	model: read(from.issue, from.key),
	template: from,
	orgId: 'central',
	id: deterministicId,
})
const newest = mapTemplate({
	model: read(to.issue, to.key),
	template: to,
	orgId: 'central',
	id: deterministicId,
})
const map = proposeSectionMap({
	kind,
	from: {
		templateId: from.templateId,
		sections: earlier.sections.map((s) => ({
			key: s.key ?? '',
			address: s.address,
			title: s.title,
			source: s.source,
		})),
	},
	to: {
		templateId: to.templateId,
		sections: newest.sections.map((s) => ({
			address: s.address,
			title: s.title,
			source: s.source,
		})),
	},
})
writeFileSync(
	outFile,
	`/**\n * The ${kind} template's section map, ${from.templateId} to ${to.templateId} (T-3): proposed\n * from the headings' Word ids; reviewed, each row's why read and corrected, before commit.\n */\n\nimport type { SectionMap } from './section-map.ts'\n\nexport const MAP: SectionMap = ${JSON.stringify(map, null, '\t')}\n`,
)
const problems = sectionMapProblems(map, {
	from: earlier.sections.map((s) => ({ key: s.key ?? '', address: s.address })),
	to: newest.sections,
})
console.log(
	`${map.rows.filter((r) => r.how === 'word-id').length} continued, ${map.rows.filter((r) => r.how === 'new').length} new, ${map.removed.length} removed → ${outFile}`,
)
for (const p of problems) console.log(`  ${p}`)
