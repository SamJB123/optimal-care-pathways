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
 * which RESETS the pathway's draft to the import. Run it before authors start, or not at all:
 * a pathway whose update a team has started in the CMS (decision 192) loses that update.
 *
 * A pathway with no update under way is written as its printed record alone, no draft; one
 * under way in Word (its redraft here) with its draft, its baseline and the edition's
 * passages as its drafters placed them (U-6, I-2). Every edition's read model goes to the
 * files bucket, where "Start an update" migrates it from.
 * Column names come from the drizzle schema, never typed by hand here.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { layeredBody, ownWords } from '../src/content/layers.ts'
import { publishableHash } from '../src/content/publish.ts'
import { type JsonNode, normalBody, parseBody } from '../src/content/schema.ts'
import * as schema from '../src/db/schema.ts'
import type { CommentInsert, DocxImport } from '../src/ingest/import-docx.ts'
import {
	draftFromGuide,
	draftFromRedraft,
	guideRedraftPath,
	redraftPath,
	seededCores,
} from '../src/ingest/redrafts.ts'
import { reimportPlan } from '../src/ingest/reimport.ts'
import { LEGACY_PATHWAYS, type LegacyFamily, type LegacyPathway } from '../src/legacy/catalogue.ts'
import { type LegacyImport, mapLegacy } from '../src/legacy/map-legacy.ts'
import { seedForm } from '../src/legacy/seed-form.ts'
import { searchText } from '../src/server/search-index.ts'
import type { ExtractedDocument } from '../src/template/extract/model.ts'
import { type Opening, openingOf } from '../src/update/opening.ts'
import { passagesInDraft } from '../src/update/passages.ts'
import { SEEDED_RULES } from '../src/update/rules.ts'
import { deterministicId } from './ids.ts'
import { legacyPdfKey } from './legacy-files.ts'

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

// The cores as the template seed writes them, with their QRG parts (ingest/redrafts.ts).
const { hyperlinks, cores } = seededCores(deterministicId)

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
	const normal = (body: JsonNode | null | undefined) => (body ? normalBody(body) : null)
	return {
		...result,
		sections: await Promise.all(
			result.sections.map(async (section) => {
				// In the seed's form (legacy/seed-form.ts); what a shared section would publish
				// is core with its layers laid over it (decision 161).
				const s = seedForm(section)
				return {
					...s,
					updatedAt: seededAt,
					draftHash: await publishableHash(
						s.ownership === 'shared' && s.coreSectionId
							? layeredBody(normal(coreBodies.get(s.coreSectionId)), s.layersJson)
							: (s.bodyJson ?? null),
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
/** The printed edition, its document and its reference list: every pathway's record. */
const emitPrinted = (result: LegacyImport) => {
	written.push(result.document.id)
	statements.push(...insert(schema.legacyDocuments, result.legacyDocument))
	// What public search holds of the printed edition (decision 198) is of the sections as
	// they were: it goes, and Finalise legacy imports indexes the edition as it now reads.
	statements.push(
		`DELETE FROM published_search WHERE version_id = ${q(`printed:${result.legacyDocument.id}`)};`,
	)
	for (const s of result.legacySections) {
		parseBody(s.bodyJson)
		statements.push(...insert(schema.legacySections, s))
	}
	statements.push(...insert(schema.documents, result.document))
	for (const r of result.references) statements.push(...insert(schema.references, r))
}
/** A pathway with no update under way (decision 192): its printed record and no draft. What
 *  an earlier seed drafted for it goes. */
const emitRecord = (result: LegacyImport) => {
	emitPrinted(result)
	const doc = q(result.document.id)
	statements.push(
		`DELETE FROM migration_passages WHERE document_id = ${doc};`,
		`DELETE FROM section_origins WHERE section_id IN (SELECT id FROM sections WHERE document_id = ${doc});`,
		`DELETE FROM section_search WHERE document_id = ${doc};`,
		`DELETE FROM sections WHERE document_id = ${doc};`,
		`DELETE FROM versions WHERE document_id = ${doc};`,
	)
}
/** The central migration rules the marked-up editions record (U-4), once: the central team
 *  keeps them from then on, so a reseed never writes over its changes. */
for (const rule of SEEDED_RULES)
	statements.push(
		`INSERT OR IGNORE INTO migration_rules (id, heading, opens, sentences, why, decided_by, decided_on, recorded_in, created_by) VALUES (${q(rule.id)}, ${q(rule.heading)}, ${q(rule.opens ?? null)}, ${q(rule.sentences ?? null)}, ${q(rule.why)}, ${q(rule.decidedBy)}, ${q(rule.decidedOn ?? null)}, ${q(rule.recordedIn ?? null)}, ${q(ACTOR)});`,
	)
/** An update under way: its record, its draft, its baseline and the edition's passages. */
const emit = (result: LegacyImport, opening: Opening) => {
	emitPrinted(result)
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
	// The draft and its baseline (decision 192). A version an earlier seed wrote goes, and its
	// frozen sections with it.
	statements.push(
		`DELETE FROM versions WHERE document_id = ${q(result.document.id)} AND id NOT IN (${opening.versions.map((v) => q(v.id ?? '')).join(', ')});`,
	)
	for (const v of opening.versions) statements.push(...insert(schema.versions, v))
	statements.push(
		`DELETE FROM version_sections WHERE version_id IN (${opening.versions.map((v) => q(v.id ?? '')).join(', ')});`,
	)
	for (const s of opening.baseline) statements.push(...insert(schema.versionSections, s))
	statements.push(
		`DELETE FROM section_origins WHERE section_id IN (${result.sections.map((s) => q(s.id)).join(', ')});`,
	)
	for (const o of result.origins) statements.push(...insert(schema.sectionOrigins, o))
	// Every passage of the printed edition, in its state (decision 188).
	statements.push(`DELETE FROM migration_passages WHERE document_id = ${q(result.document.id)};`)
	for (const p of opening.passages) statements.push(...insert(schema.migrationPassages, p))
}

const ledgerDir = join(appDir, 'legacy', 'ledgers')
mkdirSync(ledgerDir, { recursive: true })
/** The visual pass over each pathway's pages (decision 141), kept by hand beside the ledgers. */
const verificationPath = join(appDir, 'legacy', 'verification.json')
const verification: Record<string, unknown> = existsSync(verificationPath)
	? JSON.parse(readFileSync(verificationPath, 'utf8'))
	: {}
/**
 * RE-IMPORT (I-1, I-2): `seed-legacy.ts <slug> --reimport <newer.docx> [--remote]`. The
 * newer Word draft is imported as the first was, and compared with the pathway's draft as it
 * stands in the database (local, or the deployed one with --remote): a row nobody has touched
 * since the last import takes the newer draft, a row the team has worked on keeps the team's
 * work (the report names it where the newer draft changed it too), new comments and
 * references come in, and the report says what moved, block by block
 * (.wrangler/seed/reimport-<slug>.json). Nothing else is written: the document, its
 * organisation and its versions stay as they are.
 */
const reimportAt = args.indexOf('--reimport')
const reimportFile = reimportAt > 0 ? (args[reimportAt + 1] ?? null) : null
if (reimportFile && targets.length !== 1) {
	console.error('a re-import names one pathway and its newer Word draft')
	process.exit(2)
}
const database = args.includes('--remote') ? '--remote' : '--local'
/** Rows of the database, read through wrangler as the seeds' SQL is applied. */
function queryDb<T>(sql: string): T[] {
	const out = execFileSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ocp-cms-d1', database, '--json', '--command', sql],
		{
			cwd: appDir,
			encoding: 'utf8',
			maxBuffer: 512 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'ignore'],
		},
	)
	return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? []
}

/** The FILES bucket (wrangler.jsonc) the worker reads a pathway's own Word file from. */
const FILES_BUCKET = 'ocp-cms-files'

/**
 * A pathway's Word redraft put where the draft's export reads it (`documents.word_file`,
 * decision 187): the FILES bucket, local or the deployed one as the database is. Its key, by
 * the file's bytes, so a newer draft is stored beside the older, never over it.
 */
function storeWordFile(slug: string, path: string): string {
	const bytes = readFileSync(path)
	const key = `word/${slug}/${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.docx`
	execFileSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'r2',
			'object',
			'put',
			`${FILES_BUCKET}/${key}`,
			'--file',
			path,
			'--content-type',
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			// The local bucket where the dev server reads it (as scripts/upload-legacy-pdfs.ts).
			...(database === '--local'
				? ['--local', '--persist-to', join(appDir, '.wrangler', 'state')]
				: ['--remote']),
		],
		{ cwd: appDir, stdio: ['ignore', 'ignore', 'inherit'] },
	)
	return key
}

/**
 * The edition as the layout reader read it (its model), put where "Start an update" reads it
 * (`legacy_documents.model_key`, U-6): the FILES bucket, by its bytes. Never served.
 */
function storeModel(slug: string): string {
	const path = join(appDir, 'legacy', 'extracted', `${slug}.model.json`)
	const bytes = readFileSync(path)
	const key = `legacy-model/${slug}/${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.json`
	execFileSync(
		'pnpm',
		[
			'exec',
			'wrangler',
			'r2',
			'object',
			'put',
			`${FILES_BUCKET}/${key}`,
			'--file',
			path,
			'--content-type',
			'application/json',
			...(database === '--local'
				? ['--local', '--persist-to', join(appDir, '.wrangler', 'state')]
				: ['--remote']),
		],
		{ cwd: appDir, stdio: ['ignore', 'ignore', 'inherit'] },
	)
	return key
}

/** What a re-import writes over the draft as it stands, and its report. */
function reimport(result: LegacyImport, comments: CommentInsert[]) {
	const documentId = result.document.id
	const rows = queryDb<{
		id: string
		address: string
		title: string | null
		hidden: number
		layers_json: string | null
		body_json: string | null
		updated_at: number | null
	}>(
		`SELECT id, address, title, hidden, layers_json, body_json, updated_at FROM sections WHERE document_id = ${q(documentId)}`,
	)
	if (rows.length === 0)
		throw new Error(`${result.document.slug} has no draft in the database to re-import over`)
	// Every row an import writes carries its stamp; an edit only moves a row's clock on.
	const stamps = rows.flatMap((r) => (r.updated_at === null ? [] : [r.updated_at]))
	const importedAt = Math.min(...stamps)
	const plan = reimportPlan({
		current: rows.map((r) => ({
			id: r.id,
			address: r.address,
			title: r.title,
			hidden: r.hidden === 1,
			layersJson: r.layers_json ? JSON.parse(r.layers_json) : null,
			bodyJson: r.body_json ? JSON.parse(r.body_json) : null,
			updatedAt: r.updated_at,
		})),
		next: result.sections.map((s) => ({
			id: s.id,
			address: s.address,
			title: s.title ?? null,
			hidden: s.hidden ?? false,
			layersJson: s.layersJson ?? null,
			bodyJson: s.bodyJson ?? null,
			updatedAt: null,
		})),
		importedAt,
		subject: result.document.subject,
		comments: {
			current: queryDb<{ import_key: string; resolved_at: number | null }>(
				`SELECT import_key, resolved_at FROM comments WHERE document_id = ${q(documentId)} AND import_key LIKE 'docx:%'`,
			).map((c) => ({ key: c.import_key, resolved: c.resolved_at !== null })),
			next: comments.map((c) => ({ key: c.importKey ?? '', resolved: !!c.resolvedAt })),
		},
		references: {
			current: queryDb<{ id: string }>(
				`SELECT id FROM "references" WHERE document_id = ${q(documentId)}`,
			).map((r) => r.id),
			next: result.references.map((r) => r.id),
		},
	})
	const byId = new Map(result.sections.map((s) => [s.id, s]))
	for (const move of plan.sections) {
		if (move.action === 'kept') continue
		const row = byId.get(move.id)
		if (!row) {
			statements.push(
				`UPDATE sections SET hidden = 1, migration_note = 'no longer in the Word draft: confirm, or show it again' WHERE id = ${q(move.id)};`,
			)
			continue
		}
		if (row.bodyJson) parseBody(row.bodyJson)
		statements.push(...insert(schema.sections, row))
		statements.push(`DELETE FROM section_search WHERE section_id = ${q(row.id)};`)
		const words =
			row.ownership === 'owned' ? (row.bodyJson ?? null) : ownWords(row.layersJson ?? null)
		if (words)
			statements.push(
				`INSERT INTO section_search (section_id, document_id, title, body) VALUES (${q(row.id)}, ${q(documentId)}, ${q([row.printedNumber, row.title].filter(Boolean).join(' '))}, ${q(searchText(words).slice(0, 60_000))});`,
			)
		statements.push(`DELETE FROM section_origins WHERE section_id = ${q(row.id)};`)
		for (const o of result.origins)
			if (o.sectionId === row.id) statements.push(...insert(schema.sectionOrigins, o))
	}
	const added = new Set(plan.comments.added)
	for (const c of comments)
		if (c.importKey && added.has(c.importKey)) statements.push(...insert(schema.comments, c))
	for (const key of plan.comments.resolved) {
		const c = comments.find((x) => x.importKey === key)
		statements.push(
			`UPDATE comments SET resolved_at = ${q(c?.resolvedAt ?? new Date())}, resolved_by = ${q(c?.resolvedBy ?? null)} WHERE import_key = ${q(key)};`,
		)
	}
	const newRefs = new Set(plan.references.added)
	for (const r of result.references)
		if (newRefs.has(r.id)) statements.push(...insert(schema.references, r))
	// The draft's export is written onto the newer Word file, which the rows it updated were
	// read from; it keeps the lineage of the older (the template's ids), stored beside it.
	if (result.document.wordFile)
		statements.push(
			`UPDATE documents SET word_file = ${q(result.document.wordFile)} WHERE id = ${q(documentId)};`,
		)
	const outDir = join(appDir, '.wrangler', 'seed')
	mkdirSync(outDir, { recursive: true })
	const reportPath = join(outDir, `reimport-${result.document.slug}.json`)
	writeFileSync(reportPath, `${JSON.stringify(plan, null, '\t')}\n`)
	const count = (action: string) => plan.sections.filter((m) => m.action === action).length
	console.log(
		`${result.document.slug}: re-import — ${count('updated')} sections updated, ${count('added')} added, ${count('hidden')} hidden, ${count('shown')} shown, ${count('kept')} kept as the team left them (the newer draft changed them too), ${plan.unchanged} unchanged; ` +
			`${plan.sections.reduce((n, m) => n + m.blocks.length, 0)} blocks moved; comments +${plan.comments.added.length} −${plan.comments.removed.length} (${plan.comments.resolved.length} newly resolved); references +${plan.references.added.length} −${plan.references.removed.length} → ${reportPath}`,
	)
}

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
		// By its bytes, so an amended edition is a new key (scripts/legacy-files.ts).
		pdfKey: legacyPdfKey(pathway.file),
	})
	// Updates already under way outside the CMS are imported from their Word drafts as their
	// drafts (decision 165, I-2; ingest/redrafts.ts), the printed edition beside them as the
	// record; a re-import names its newer file.
	const path = reimportFile ? resolve(reimportFile) : redraftPath(pathway.pathwaySlug)
	if (reimportFile && !(path && existsSync(path)))
		throw new Error(`no Word draft at ${reimportFile}`)
	let comments: CommentInsert[] = []
	/** The review states and deferred slots the Word files' comments and sentences make. */
	let reviews: DocxImport['reviews'] = []
	let deferredSlots: DocxImport['deferred'] = []
	let drafted = migrated
	if (path) {
		const redraft = draftFromRedraft({
			pathway,
			path,
			core,
			migrated,
			id: deterministicId,
			hyperlinks,
		})
		// The draft's export is written onto the Word file it was drafted in (decision 187).
		drafted = {
			...redraft.drafted,
			document: {
				...redraft.drafted.document,
				wordFile: storeWordFile(pathway.pathwaySlug, path),
			},
		}
		comments = redraft.comments
		reviews = redraft.imported.reviews
		deferredSlots = redraft.imported.deferred
		console.log(
			`${pathway.pathwaySlug}: drafted from its Word redraft ${JSON.stringify(redraft.imported.report)}; ${reviews.length} review states, ${deferredSlots.length} deferred slots`,
		)
	}
	// A quick reference guide redrafted in Word, its own file (Q-3, decision 187): imported into
	// the QRG part over the draft as it stands, its export written onto that file.
	const guidePath = reimportFile ? null : guideRedraftPath(pathway.pathwaySlug)
	if (guidePath) {
		const guide = draftFromGuide({
			pathway,
			path: guidePath,
			core,
			drafted,
			id: deterministicId,
			hyperlinks,
		})
		drafted = {
			...guide.drafted,
			document: {
				...guide.drafted.document,
				guideWordFile: storeWordFile(pathway.pathwaySlug, guidePath),
			},
		}
		comments = [...comments, ...guide.comments]
		reviews = [...reviews, ...guide.imported.reviews]
		deferredSlots = [...deferredSlots, ...guide.imported.deferred]
		console.log(
			`${pathway.pathwaySlug}: its guide drafted from its Word redraft ${JSON.stringify(guide.imported.report)}`,
		)
	}
	// The edition as the layout reader read it, where "Start an update" reads it (U-6).
	const modelKey = storeModel(pathway.slug)
	drafted = { ...drafted, legacyDocument: { ...drafted.legacyDocument, modelKey } }
	if (reimportFile) {
		reimport(await withHashes(drafted), comments)
		continue
	}
	// An update under way (its Word draft here) opens with its draft, its baseline and the
	// edition's passages as its drafters placed them (I-2); any other pathway is its printed
	// edition, with no draft, until its update starts in the CMS (decision 192).
	const underWay = path !== null || guidePath !== null
	const result = underWay
		? { ...drafted, passages: passagesInDraft(migrated.passages, drafted) }
		: drafted
	if (underWay) {
		const decided = new Map<string, Set<string>>()
		for (const slot of deferredSlots)
			decided.set(slot.sectionId, new Set([...(decided.get(slot.sectionId) ?? []), slot.blockId]))
		const opening = await openingOf({
			result,
			coreBodies,
			decided,
			actorId: ACTOR,
			at: seededAt,
			id: deterministicId,
		})
		emit({ ...result, sections: opening.sections }, opening)
		// The redrafts' comments, as threads (V-6): an earlier import's go first, the document
		// file's ('docx:') and the guide file's ('docx-guide:').
		statements.push(
			`DELETE FROM comments WHERE document_id = ${q(result.document.id)} AND (import_key LIKE 'docx:%' OR import_key LIKE 'docx-guide:%');`,
		)
		for (const c of comments) statements.push(...insert(schema.comments, c))
		// The review states the comments ask for and the slots left for the next review (V-1,
		// V-2): an earlier import's go first; what a person raised, cleared or decided stays.
		statements.push(
			`DELETE FROM block_reviews WHERE document_id = ${q(result.document.id)} AND source = 'import';`,
			`DELETE FROM slot_decisions WHERE document_id = ${q(result.document.id)} AND decided_by LIKE 'word:%';`,
		)
		for (const r of reviews) statements.push(...insert(schema.blockReviews, r))
		for (const s of deferredSlots) statements.push(...insert(schema.slotDecisions, s))
	} else emitRecord(result)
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
if (which === 'all' && !reimportFile)
	statements.push(
		`DELETE FROM documents WHERE kind = 'pathway' AND org_id LIKE 'pending:%' AND id NOT IN (${written.map(q).join(', ')});`,
	)

const outDir = join(appDir, '.wrangler', 'seed')
mkdirSync(outDir, { recursive: true })
const outFlag = args.indexOf('--out')
const target =
	outFlag > 0 && args[outFlag + 1]
		? args[outFlag + 1]
		: join(outDir, reimportFile ? `reimport-${which}.sql` : `legacy-${which}.sql`)
writeFileSync(target, `${statements.join('\n')}\n`)
console.log(`${statements.length} statements → ${target}`)
