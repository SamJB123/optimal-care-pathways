/**
 * Moves a kind's core document, and every pathway with an update under way, to the kind's
 * newest template revision (T-4, T-5), by its reviewed section map (T-3):
 *
 *   pnpm exec tsx scripts/migrate-template.ts <cancer|population|principles> [--remote]
 *   → .wrangler/migrate/<to>.sql and .wrangler/migrate/<to>.md (the report)
 *
 * Reads the database through wrangler (local unless --remote), maps the new revision with the
 * map, plans the moves (src/template/revisions/migrate.ts) and writes the SQL and the report:
 * nothing is applied here. Applying is `wrangler d1 execute DB --file <sql>` (with --remote,
 * on the owner's word): one batch, the gate past the fixed spine opened first and shut last.
 * The central team then reviews the core's draft section by section and publishes it; each
 * pathway's report names its sections that moved and its own work whose core block is gone.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mapTemplate } from '../src/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../src/template/extract/model.ts'
import {
	planCoreMigration,
	planPathwayMove,
	type StandingSection,
} from '../src/template/revisions/migrate.ts'
import type { SectionMap } from '../src/template/revisions/section-map.ts'
import { TEMPLATE_REGISTRY } from '../src/template/templates.ts'
import { deterministicId } from './ids.ts'

const appDir = join(import.meta.dirname, '..')
const kind = process.argv[2]
const remote = process.argv.includes('--remote')
if (kind !== 'cancer' && kind !== 'population' && kind !== 'principles') {
	console.error('Usage: tsx scripts/migrate-template.ts <cancer|population|principles> [--remote]')
	process.exit(1)
}
const [from, to] = TEMPLATE_REGISTRY.revisionsOf(kind).slice(-2)
if (!from || !to) {
	console.log(`Only one revision of the ${kind} template is registered: nothing to move.`)
	process.exit(0)
}
const mapFile = join(
	appDir,
	'src',
	'template',
	'revisions',
	`${kind}-${from.templateId}-to-${to.templateId}.ts`,
)
if (!existsSync(mapFile)) {
	console.error(
		`No reviewed section map at ${mapFile}: run scripts/section-map.ts ${kind} and review it.`,
	)
	process.exit(1)
}
const { MAP } = (await import(mapFile)) as { MAP: SectionMap }

/** Rows from the database through wrangler. */
const query = <T>(sql: string): T[] => {
	const out = execFileSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'd1',
			'execute',
			'DB',
			remote ? '--remote' : '--local',
			'--json',
			'--command',
			sql,
		],
		{ cwd: appDir, encoding: 'utf8', maxBuffer: 1 << 30 },
	)
	return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? []
}
type Raw = Record<string, unknown>
const standingOf = (rows: Raw[]): StandingSection[] =>
	rows.map((r) => ({
		id: String(r.id),
		key: (r.key as string | null) ?? null,
		address: String(r.address),
		title: (r.title as string | null) ?? null,
		printedNumber: (r.printed_number as string | null) ?? null,
		parentId: (r.parent_id as string | null) ?? null,
		orderIndex: Number(r.order_index),
		canonical: r.canonical === 1,
		hidden: r.hidden === 1,
		bodyJson: r.body_json ? JSON.parse(String(r.body_json)) : null,
		coreSectionId: (r.core_section_id as string | null) ?? null,
		layersJson: r.layers_json ? JSON.parse(String(r.layers_json)) : null,
	}))
const COLUMNS =
	'id, key, address, title, printed_number, parent_id, order_index, canonical, hidden, body_json, core_section_id, layers_json'

const core = query<{ id: string }>(
	`SELECT id FROM documents WHERE kind = 'core' AND template_id = '${from.templateId}'`,
)[0]
if (!core) {
	console.error(`No core document follows ${from.templateId}.`)
	process.exit(1)
}
const model: ExtractedDocument = JSON.parse(
	readFileSync(join(appDir, 'template', to.issue, 'extracted', `${to.key}.model.json`), 'utf8'),
)
const next = mapTemplate({
	model,
	template: to,
	orgId: 'central',
	id: deterministicId,
	sectionMap: MAP,
})
const at = Date.now()
const plan = planCoreMigration({
	map: MAP,
	documentId: core.id,
	now: standingOf(query<Raw>(`SELECT ${COLUMNS} FROM sections WHERE document_id = '${core.id}'`)),
	next: next.sections.map((s) => ({ ...s, documentId: core.id })),
	newId: (address) => deterministicId('section', `core:${kind}:${to.issue}:${address}`),
	at,
})
const report = [`# ${kind}: ${from.templateId} → ${to.templateId}`, '', '## Core', '']
for (const c of plan.changes)
	report.push(
		`- ${c.address}${c.was && c.was !== c.address ? ` (was ${c.was})` : ''} ${c.title ?? ''}: ${c.change}`,
	)
const statements = [...plan.statements]
// Only a pathway with an update under way moves; any other starts its next update on the new revision.
const underWay = query<{ id: string; title: string }>(
	`SELECT DISTINCT d.id, d.title FROM documents d JOIN versions v ON v.document_id = d.id WHERE d.kind = 'pathway' AND d.template_id = '${from.templateId}' AND v.status = 'draft'`,
)
for (const p of underWay) {
	const moved = planPathwayMove({
		documentId: p.id,
		toTemplateId: to.templateId,
		sections: standingOf(
			query<Raw>(`SELECT ${COLUMNS} FROM sections WHERE document_id = '${p.id}'`),
		),
		core: plan.moved,
		newId: (address) => deterministicId('section', `${p.id}:${to.issue}:${address}`),
		at,
	})
	statements.push(...moved.statements)
	report.push('', `## ${p.title}`, '')
	for (const c of moved.report.changes.filter((x) => x.change !== 'unchanged'))
		report.push(
			`- ${c.address}${c.was && c.was !== c.address ? ` (was ${c.was})` : ''}: ${c.change}`,
		)
	for (const a of moved.report.anchors)
		report.push(
			`- ${a.address}: its ${a.what} on block ${a.block}, which the new revision no longer has`,
		)
}
const outDir = join(appDir, '.wrangler', 'migrate')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, `${to.templateId}.sql`), `${statements.join('\n')}\n`)
writeFileSync(join(outDir, `${to.templateId}.md`), `${report.join('\n')}\n`)
console.log(`${statements.length} statements, ${underWay.length} pathway(s) under way → ${outDir}`)
