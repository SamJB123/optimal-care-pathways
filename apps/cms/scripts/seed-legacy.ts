/**
 * Seeds the legacy pathways (decisions 129–140): reads each pathway's extracted model
 * (`legacy/extracted/<slug>.model.json`, from `pnpm legacy:extract`), maps it onto the
 * template kind's core spine with `mapLegacy`, checks every body against the content
 * schema, and writes one SQL file per design family for wrangler to apply:
 *
 *   pnpm exec tsx scripts/seed-legacy.ts <slug|family|all> [--out <file>]
 *   → .wrangler/seed/legacy-<name>.sql
 *
 * The core documents must be seeded first (`pnpm db:seed:build` + apply): a pathway's
 * shared sections point at their rows. Each pathway's organisation does not exist yet:
 * `documents.org_id` is written as `pending:<slug>` and the admin door "finalise legacy
 * imports" creates the organisation. Nothing is published: the printed edition is the
 * record until the pathway publishes its next edition (decision 166); the draft is the
 * migration of it into the current template.
 *
 * Rows are `INSERT OR REPLACE` on deterministic ids, so re-running replaces the same rows —
 * which RESETS the pathway's draft to the import. Run it before authors start, or not at all.
 * Column names come from the drizzle schema, never typed by hand here.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { withAuthorYears } from '../src/content/author-year.ts'
import { layeredBody, ownWords } from '../src/content/layers.ts'
import { publishableHash } from '../src/content/publish.ts'
import { type JsonNode, normalBody, normalNode, parseBody } from '../src/content/schema.ts'
import * as schema from '../src/db/schema.ts'
import { redraftReadOptions } from '../src/ingest/corrections.ts'
import { readDocxComments } from '../src/ingest/docx-comments.ts'
import { type CommentInsert, importDocx } from '../src/ingest/import-docx.ts'
import { LEGACY_PATHWAYS, type LegacyFamily, type LegacyPathway } from '../src/legacy/catalogue.ts'
import { type LegacyImport, mapLegacy } from '../src/legacy/map-legacy.ts'
import { searchText } from '../src/server/search-index.ts'
import { hyperlinkTargets } from '../src/template/extract/hyperlinks.ts'
import { mapCoreDocument, mapTemplate } from '../src/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../src/template/extract/model.ts'
import { readDocx } from '../src/template/extract/read-docx.ts'
import { TEMPLATE_ISSUE, TEMPLATES } from '../src/template/templates.ts'
import { deterministicId } from './ids.ts'

const args = process.argv.slice(2)
const which = args[0]
if (!which) {
	console.error(
		'usage: tsx scripts/seed-legacy.ts <slug|design-2021|design-2020|population|all> [--out <file>]',
	)
	process.exit(2)
}
const appDir = join(import.meta.dirname, '..')
const families: LegacyFamily[] = ['design-2021', 'design-2020', 'population']
const targets: LegacyPathway[] =
	which === 'all'
		? [...LEGACY_PATHWAYS]
		: families.some((family) => family === which)
			? LEGACY_PATHWAYS.filter((p) => p.family === which)
			: LEGACY_PATHWAYS.filter((p) => p.slug === which)
if (targets.length === 0) {
	console.error(`unknown pathway or family "${which}"`)
	process.exit(2)
}

/** The import records the same actor the versions name; a real user replaces it when the
 *  admin door runs. */
const ACTOR = 'legacy-import'

const readModel = (dir: string, key: string): ExtractedDocument =>
	JSON.parse(readFileSync(join(appDir, dir, `${key}.model.json`), 'utf8'))

// The cores as the template seed writes them, their "<hyperlink to be added>" notes
// resolved the same way (seed-templates.ts): a pathway's own copy of a template section
// must not keep a note the template itself has turned into a link.
const principles = TEMPLATES.find((t) => t.kind === 'principles')
if (!principles) throw new Error('the Principles template is not catalogued')
const hyperlinks = hyperlinkTargets(
	mapTemplate({
		model: readModel(`template/${TEMPLATE_ISSUE}/extracted`, principles.key),
		template: principles,
		orgId: 'central',
		id: deterministicId,
	}),
	LEGACY_PATHWAYS,
)
const cores = new Map(
	TEMPLATES.filter((t) => t.kind !== 'principles').map((t) => [
		t.kind,
		// With its quick reference guide as its QRG part (Q-1), which the edition's guide is
		// placed into (Q-3).
		mapCoreDocument({
			model: readModel(`template/${TEMPLATE_ISSUE}/extracted`, t.key),
			guide: t.guide ? readModel(`template/${TEMPLATE_ISSUE}/extracted`, t.guide.key) : null,
			template: t,
			orgId: 'central',
			id: deterministicId,
			hyperlinks,
		}),
	]),
)

// ---- SQL from drizzle rows ------------------------------------------------------------------

const q = (value: unknown): string => {
	if (value === null || value === undefined) return 'NULL'
	if (typeof value === 'number') return String(value)
	if (typeof value === 'boolean') return value ? '1' : '0'
	if (value instanceof Date) return String(value.getTime())
	if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`
	return `'${JSON.stringify(value).replace(/'/g, "''")}'`
}

/** D1 refuses a statement over 100 KB; a row that would make one is written in pieces. */
const STATEMENT_BYTES = 90_000
const PIECE_CHARS = 20_000

/** One INSERT OR REPLACE for a row, its column names read off the drizzle table. A row
 *  too long for one statement (the older-people pathway's reference list) goes in with its
 *  longest value empty, which then grows by `col = col || '…'` appends on its primary key. */
function insert(table: SQLiteTable, row: Record<string, unknown>): string[] {
	const present = Object.entries(getTableColumns(table)).filter(
		([key]) => key in row && row[key] !== undefined,
	)
	const values = present.map(([key]) => q(row[key]))
	const statement = (vals: string[]) =>
		`INSERT OR REPLACE INTO "${getTableName(table)}" (${present.map(([, c]) => `"${c.name}"`).join(', ')}) VALUES (${vals.join(', ')});`
	const whole = statement(values)
	if (Buffer.byteLength(whole) <= STATEMENT_BYTES) return [whole]
	const longest = values.reduce(
		(best, v, i) => (v.length > (values[best]?.length ?? 0) ? i : best),
		0,
	)
	const entry = present[longest]
	if (!entry) return [whole]
	const [key, column] = entry
	const raw = row[key]
	const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
	const config = getTableConfig(table)
	const keyColumns = config.primaryKeys[0]?.columns ?? config.columns.filter((c) => c.primary)
	const where = keyColumns
		.map((c) => {
			const field = Object.entries(getTableColumns(table)).find(
				([, col]) => col.name === c.name,
			)?.[0]
			return `"${c.name}" = ${q(field ? row[field] : null)}`
		})
		.join(' AND ')
	const out = [statement(values.map((v, i) => (i === longest ? "''" : v)))]
	// Pieces cut on code points, never inside a surrogate pair.
	const points = Array.from(text)
	for (let at = 0; at < points.length; at += PIECE_CHARS)
		out.push(
			`UPDATE "${getTableName(table)}" SET "${column.name}" = "${column.name}" || ${q(points.slice(at, at + PIECE_CHARS).join(''))} WHERE ${where};`,
		)
	return out
}

/** Every core section's body: what a pathway's shared section renders until the core
 *  publishes, and so what its change hash starts from. */
const coreBodies = new Map(
	[...cores.values()].flatMap((c) => c.sections.map((s) => [s.id, s.bodyJson ?? null] as const)),
)

/** Every seeded section row is stamped with the seed's own time, as the template seed does:
 *  a document room that holds an older live body for the section sees the row moved and
 *  re-hydrates from it, every open editor with it. (Unstamped, a reseed left the clock
 *  NULL before and after, and a room holding the section wrote its old body back over it.) */
const seededAt = new Date()

/** The import with its change hashes: a draft section's (`publishableHash` of what it
 *  would publish). */
async function withHashes(result: LegacyImport): Promise<LegacyImport> {
	const subject = result.document.subject
	// Bodies in the schema's normal form (every attribute's default written), as the
	// editor holds them: a section's first open in its room then changes nothing.
	const normal = (body: JsonNode | null | undefined) => (body ? normalBody(body) : null)
	return {
		...result,
		sections: await Promise.all(
			result.sections.map(async (s) => {
				const bodyJson = normal(s.bodyJson)
				// A shared section's placed blocks in the same normal form; what it would
				// publish is core with them laid over it (decision 161).
				// Each block on its own: an added table row cannot stand in a body.
				const layers = s.layersJson
					? {
							...s.layersJson,
							copies: s.layersJson.copies.map((c) => ({ ...c, node: normalNode(c.node) })),
							inserts: s.layersJson.inserts.map((i) => ({ ...i, nodes: i.nodes.map(normalNode) })),
						}
					: null
				return {
					...s,
					bodyJson,
					layersJson: layers,
					updatedAt: seededAt,
					draftHash: await publishableHash(
						s.ownership === 'shared' && s.coreSectionId
							? layeredBody(normal(coreBodies.get(s.coreSectionId)), layers)
							: bodyJson,
						subject,
					),
				}
			}),
		),
	}
}

const statements: string[] = []
/** The documents this run writes. */
const written: string[] = []
const emit = (result: LegacyImport) => {
	written.push(result.document.id)
	statements.push(...insert(schema.legacyDocuments, result.legacyDocument))
	for (const s of result.legacySections) {
		parseBody(s.bodyJson)
		statements.push(...insert(schema.legacySections, s))
	}
	statements.push(...insert(schema.documents, result.document))
	// A re-run must not leave sections of an earlier import behind.
	statements.push(
		`DELETE FROM sections WHERE document_id = ${q(result.document.id)} AND id NOT IN (${result.sections.map((s) => q(s.id)).join(', ')});`,
	)
	for (const s of result.sections) {
		if (s.bodyJson) parseBody(s.bodyJson)
		statements.push(...insert(schema.sections, s))
	}
	// The search index holds the words each section holds itself (server/search-index.ts):
	// an owned section's body; a shared section's placed text (its layers), its core words
	// being found through its core section.
	statements.push(`DELETE FROM section_search WHERE document_id = ${q(result.document.id)};`)
	for (const s of result.sections) {
		const words = s.ownership === 'owned' ? (s.bodyJson ?? null) : ownWords(s.layersJson ?? null)
		if (words)
			statements.push(
				`INSERT INTO section_search (section_id, document_id, title, body) VALUES (${q(s.id)}, ${q(result.document.id)}, ${q([s.printedNumber, s.title].filter(Boolean).join(' '))}, ${q(searchText(words).slice(0, 60_000))});`,
			)
	}
	for (const r of result.references) statements.push(...insert(schema.references, r))
	// The draft alone (decision 166). A version an earlier seed wrote, such as the
	// published version 1 made from the migration, goes, and its frozen sections with it.
	statements.push(
		`DELETE FROM versions WHERE document_id = ${q(result.document.id)} AND id NOT IN (${result.versions.map((v) => q(v.id ?? '')).join(', ')});`,
	)
	for (const v of result.versions) statements.push(...insert(schema.versions, v))
	statements.push(
		`DELETE FROM section_origins WHERE section_id IN (${result.sections.map((s) => q(s.id)).join(', ')});`,
	)
	for (const o of result.origins) statements.push(...insert(schema.sectionOrigins, o))
}

const ledgerDir = join(appDir, 'legacy', 'ledgers')
mkdirSync(ledgerDir, { recursive: true })
/** The visual pass over each pathway's pages (decision 141), kept by hand beside the ledgers. */
const verificationPath = join(appDir, 'legacy', 'verification.json')
const verification: Record<string, unknown> = existsSync(verificationPath)
	? JSON.parse(readFileSync(verificationPath, 'utf8'))
	: {}
/**
 * Updates already under way outside the CMS, imported from their Word drafts as their drafts
 * (decision 165, I-2), the printed edition beside them as the record. Confidential: read from
 * background_material, never committed. A pathway whose file is absent keeps its migration
 * from the printed edition as its draft.
 */
const REDRAFTS: Readonly<Record<string, string>> = {
	'colorectal-cancer':
		'background_material/20261105/colorectal_cancer_update/DRAFT Optimal care pathway for people with colorectal cancer v3 201026.docx',
	'older-people-with-cancer':
		'background_material/20261105/older_people_update/DRAFT Optimal care pathway for older people with cancer 04 Nov 2026.docx',
}
const repoDir = join(appDir, '..', '..')

for (const pathway of targets) {
	const core = cores.get(pathway.audience)
	if (!core) throw new Error(`no core mapping for ${pathway.audience}`)
	const model = readModel('legacy/extracted', pathway.slug)
	const migrated = mapLegacy({
		model,
		pathway,
		core,
		id: deterministicId,
		orgId: `pending:${pathway.pathwaySlug}`,
		actorId: ACTOR,
	})
	const redraftFile = REDRAFTS[pathway.pathwaySlug]
	const redraftPath = redraftFile ? join(repoDir, redraftFile) : null
	let comments: CommentInsert[] = []
	let drafted = migrated
	if (redraftPath && existsSync(redraftPath)) {
		const template = TEMPLATES.find((t) => t.kind === pathway.audience)
		if (!template) throw new Error(`no template for ${pathway.audience}`)
		const bytes = new Uint8Array(readFileSync(redraftPath))
		const read = readDocx(bytes, redraftPath, redraftReadOptions(template.key, pathway.pathwaySlug))
		// The template's own media, which tell its figures carried in the redraft from the
		// redraft's own (I-3).
		const templatePath = join(appDir, 'template', TEMPLATE_ISSUE, 'source', template.sourceFile)
		const templateMedia = readDocx(new Uint8Array(readFileSync(templatePath)), templatePath).media
		const imported = importDocx({
			slug: pathway.pathwaySlug,
			subject: pathway.subject,
			redraft: read.model,
			media: read.media,
			templateMedia,
			comments: readDocxComments(bytes),
			template,
			core,
			draft: migrated,
			id: deterministicId,
			hyperlinks,
		})
		drafted = {
			...migrated,
			sections: imported.sections,
			// The published edition's references and the redraft's own, lettered as one list
			// (V-8): two of one author and year are told apart across both.
			references: withAuthorYears([...migrated.references, ...imported.references]),
			origins: imported.origins,
		}
		comments = imported.comments
		console.log(
			`${pathway.pathwaySlug}: drafted from its Word redraft ${JSON.stringify(imported.report)}`,
		)
	}
	const result = await withHashes(drafted)
	emit(result)
	// The redraft's comments, as threads (V-6): an earlier import's go first.
	statements.push(
		`DELETE FROM comments WHERE document_id = ${q(result.document.id)} AND import_key LIKE 'docx:%';`,
	)
	for (const c of comments) statements.push(...insert(schema.comments, c))
	const { ledger } = result
	const by = (how: string) => ledger.placements.filter((p) => p.how === how).length
	console.log(
		`${pathway.pathwaySlug}: ${result.sections.length} draft sections (${result.sections.filter((s) => s.migrationNote?.startsWith('unplaced')).length} placed by the table as unnumbered subsections, ${result.sections.filter((s) => s.migrationNote?.startsWith('proposed')).length} proposed), ` +
			`${result.legacySections.length} legacy sections, ${result.references.length} references; ` +
			`placements: title ${by('title') + by('title-child')}, rule ${by('rule')}, table ${by('table')}, merged ${by('merged')}, timeframe ${by('timeframe')}, resources ${by('resources')}, diverged ${by('diverged')}, provenance ${by('provenance')}, proposed ${by('proposed')}, container headings without text ${by('unplaced')}, derived ${by('derived')}; ` +
			`citations ${ledger.citations.matched} matched / ${ledger.citations.unmatched.length} unmatched; ${ledger.checkItems} check lists; figure rows ${ledger.timeframes.figureRows} → timeframe boxes ${ledger.timeframes.boxes}; edition ${ledger.edition ?? '?'} ${ledger.publicationDate ?? '?'}`,
	)
	// The ledger records the migration of the printed edition, whatever the draft now is.
	writeFileSync(
		join(ledgerDir, `${pathway.slug}.ledger.json`),
		`${JSON.stringify({ pathway: pathway.pathwaySlug, visualPass: verification[pathway.slug] ?? null, ...ledger, notedSections: migrated.sections.filter((s) => s.migrationNote).map((s) => ({ address: s.address, title: s.title, note: s.migrationNote })) }, null, '\t')}\n`,
	)
}

// A full seed also removes an import it no longer writes — a pathway renamed in the
// catalogue leaves its old document behind — but only one never finalised (its
// organisation still the placeholder); sections, versions and the rest cascade.
// Pathways only: the core documents wait on a placeholder too (`pending:central`).
if (which === 'all')
	statements.push(
		`DELETE FROM documents WHERE kind = 'pathway' AND org_id LIKE 'pending:%' AND id NOT IN (${written.map(q).join(', ')});`,
	)

const outDir = join(appDir, '.wrangler', 'seed')
mkdirSync(outDir, { recursive: true })
const outFlag = args.indexOf('--out')
const target =
	outFlag > 0 && args[outFlag + 1] ? args[outFlag + 1] : join(outDir, `legacy-${which}.sql`)
writeFileSync(target, `${statements.join('\n')}\n`)
console.log(`${statements.length} statements → ${target}`)
