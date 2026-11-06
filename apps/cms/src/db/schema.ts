/**
 * The content schema — the SQL source of truth. D1, one database.
 *
 * WHAT A DOCUMENT IS. Either a CORE-CONTENT document (one per template kind, owned by the
 * central organisation: Cancer Australia's black "core content", and the Principles) or a
 * PATHWAY (one per cancer type or population group, owned by its own organisation). Both
 * have the same shape and the same lifecycle: a tree of sections, drafted live, snapshotted
 * at submit-for-review and at publish.
 *
 * WHAT A SECTION IS. A heading-delimited region, at the template's own depth, with the
 * template's addressing: a numbered heading IS its number ('3', '3.1', '3.1.1'), which the
 * template declares immutable; an unnumbered section is addressed by parent plus its own
 * name ('3/supportive-care'). A section is OWNED — it holds this document's draft body as
 * ProseMirror JSON (a core section, a section a pathway added) — or SHARED — it holds no
 * body and renders the core document's section it points at with this pathway's layers
 * over it, block by block (decision 161). Whether a template section is shared core content
 * or the pathway's to write is the template's rule, `pathway_ownership` (decision 186);
 * taking an own copy, of a block or of the whole section, is a layer (Diverge, 162, 186).
 *
 * WHERE LIVE EDITING GOES. The section room (a Durable Object per document) hosts one yjs
 * body per section and folds it into `sections.body_json` on a short debounce. The DO holds
 * only yjs state, replaceable from this row at any time. Nothing here is written by a DO
 * except that column and its `updated_*` pair.
 *
 * WHAT A VERSION IS (decisions 115–117). Every document has, at any time, exactly one
 * DRAFT version (whose content is the live `sections` rows), at most one PUBLISHED
 * version and any number of ARCHIVED ones. Publishing freezes the draft's sections —
 * body RESOLVED (a shared section's core body as published) and rendered to HTML and
 * Markdown — into `version_sections`, marks the draft published, archives the incumbent
 * and opens the next draft. `last_changed_version_no` on a version section is the
 * partner site's per-section "last updated". A review is of the draft version and pins
 * each reviewed section's body hash; decisions live per section and roll up in a view.
 *
 * SHARED CONTENT IS STORED ONCE (decision 118). A shared section holds no body; a
 * citation names a reference row by id wherever that row lives, so a pathway's
 * references list is the union of the rows its resolved bodies cite. Nothing of the
 * core is copied into a pathway: what a pathway writes, even in the sections the template
 * hands it to write, is its layers over core's blocks (decision 161).
 *
 * Timestamps are epoch-ms integers. Ids are UUIDs. Every user reference is a better-auth
 * user id; membership and roles live in the auth worker, keyed by `documents.org_id`.
 */

import { and, eq, sql } from 'drizzle-orm'
import {
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	sqliteView,
	text,
	uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import type { Layers } from '#/content/layers.ts'
import type { NoteTicks, SectionNote } from '#/content/notes.ts'
import type { JsonNode } from '#/content/schema.ts'
import type { Audience as CommentAudience } from '#/ingest/legends.ts'

const timestampMs = (name: string) => integer(name, { mode: 'timestamp_ms' })
const bool = (name: string) => integer(name, { mode: 'boolean' })
const createdAt = () =>
	timestampMs('created_at').default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull()

// ---------------------------------------------------------------------------
// Templates — Cancer Australia's structure, versioned
// ---------------------------------------------------------------------------

export const TEMPLATE_KINDS = ['cancer', 'population', 'principles'] as const
export type TemplateKind = (typeof TEMPLATE_KINDS)[number]

/** Open only while a template migration moves the documents to a new revision (T-4): the
 *  one door past the fixed numbered spine (`sections_canonical_fixed`), opened and shut in
 *  the same batch as the migration's own writes. Empty at every other moment. */
export const templateMigrationGate = sqliteTable('template_migration_gate', {
	id: text('id').primaryKey(),
	/** The revision the documents move to. */
	toTemplateId: text('to_template_id').notNull(),
	openedAt: integer('opened_at').notNull(),
})

/** One row per template revision Cancer Australia issues. The core-content document
 *  for a kind follows its template; a pathway pins the template it was seeded from and
 *  moves to a newer one only by an explicit, reported migration. */
export const templates = sqliteTable('templates', {
	id: text('id').primaryKey(), // e.g. 'cancer-2026-10'
	kind: text('kind').$type<TemplateKind>().notNull(),
	/** As printed: 'Public consultation draft, July 2026'. */
	label: text('label').notNull(),
	sourceFile: text('source_file').notNull(),
	issuedOn: text('issued_on'), // as printed, e.g. '20 July 2026'
	pageCount: integer('page_count'),
	/** How documents following this revision print their citations (V-8, decision 185):
	 *  'numbered' endnotes, as the October templates do, or 'author-date' when Cancer Australia
	 *  switches. A setting, never a rewrite of the bodies: a citation names its reference. */
	citationStyle: text('citation_style').$type<CitationStyle>().notNull().default('numbered'),
	createdAt: createdAt(),
})

export const CITATION_STYLES = ['numbered', 'author-date'] as const
export type CitationStyle = (typeof CITATION_STYLES)[number]

// ---------------------------------------------------------------------------
// Documents — core content and pathways, one shape
// ---------------------------------------------------------------------------

export const DOCUMENT_KINDS = ['core', 'pathway'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export const AUDIENCES = ['cancer', 'population', 'principles'] as const
export type Audience = (typeof AUDIENCES)[number]

export const documents = sqliteTable(
	'documents',
	{
		id: text('id').primaryKey(),
		kind: text('kind').$type<DocumentKind>().notNull(),
		templateId: text('template_id')
			.notNull()
			.references(() => templates.id),
		/** The better-auth organisation whose members draft, review and view this document.
		 *  The central organisation for core documents, which therefore exists before any
		 *  document does: creating it is the first step of a fresh deployment. */
		orgId: text('org_id').notNull(),
		/** This system's own address, e.g. 'breast-cancer'. */
		slug: text('slug').notNull(),
		/** The partner site's slug for this document (Cancer Council controls it). */
		partnerSlug: text('partner_slug'),
		title: text('title').notNull(),
		/** What the document is about — 'Breast cancer', 'Older people with cancer'.
		 *  Substituted into shared prose at render time. */
		subject: text('subject').notNull(),
		audience: text('audience').$type<Audience>().notNull(),
		/** The document's family colour (#rrggbb): for a pathway, the accent its printed
		 *  edition set its step bands in, read by the legacy import, or chosen for a new
		 *  pathway; for a core document, the colour its template's headings are printed in.
		 *  Editable by the central team (lib/family.ts derives the legible text pair). */
		accent: text('accent'),
		/** The colour the print gave the document, as the import or the seed read it: what
		 *  "Back to the print colour" returns `accent` to. Null for a pathway made here. */
		printAccent: text('print_accent'),
		/** Who has the document open now, as its room last announced it: the atlas's dot. */
		present: text('present', { mode: 'json' }).$type<{ id: string; name: string }[]>(),
		/** The Word file a pathway's draft was imported from (a redraft, I-2), by its key in the
		 *  FILES bucket: the template with its drafters' work in it. The draft's Word export is
		 *  written onto it, the template behind it, so each block it holds is written as its own
		 *  paragraph was (decisions 181, 187). Confidential: stored, never served. */
		wordFile: text('word_file'),
		/** The Word file its quick reference guide was redrafted in (Q-3), by its key in the
		 *  FILES bucket: the guide template with its drafters' work in it, which the guide's
		 *  export (draft-guide.docx) is written onto, as the document's is onto `word_file`.
		 *  Confidential: stored, never served. */
		guideWordFile: text('guide_word_file'),
		createdAt: createdAt(),
		updatedAt: timestampMs('updated_at'),
	},
	(t) => [uniqueIndex('documents_slug').on(t.slug), index('documents_org').on(t.orgId)],
)

// ---------------------------------------------------------------------------
// Sections — the tree, the addresses, the draft bodies
// ---------------------------------------------------------------------------

export const OWNERSHIPS = ['shared', 'owned'] as const
export type Ownership = (typeof OWNERSHIPS)[number]

export const sections = sqliteTable(
	'sections',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		parentId: text('parent_id'),
		/** THE CANONICAL ADDRESS within the document (see the file comment). */
		address: text('address').notNull(),
		/** The section's stable key, which outlives its number and title (decisions 174,
		 *  175): opaque, made once when the section is first seeded and kept from issue to
		 *  issue, carried by the core section and every pathway section seeded from it.
		 *  Cross-references (`sectionRef`) find their section by it. Null on a section a
		 *  pathway adds. */
		key: text('key'),
		/** Where the section came from: its heading's Word paragraph id. Provenance, not
		 *  identity: a later template issue's sections are matched to these by it (T-3). */
		source: text('source'),
		/** True where the address is the template's printed number, and therefore
		 *  immutable: cannot be renamed or reordered, only hidden. */
		canonical: bool('canonical').notNull().default(false),
		printedNumber: text('printed_number'),
		title: text('title'),
		headingLevel: integer('heading_level'),
		/** REAL, so an unnumbered section can be inserted between two that cannot move. */
		orderIndex: real('order_index').notNull(),
		/** Denormalised pathway step (1–7), null outside the steps. */
		stepNumber: integer('step_number'),
		ownership: text('ownership').$type<Ownership>().notNull().default('owned'),
		/** For a shared section: the core document's section it renders. */
		coreSectionId: text('core_section_id'),
		/** The template's rule for this section (decision 186), read from Word's metadata:
		 *  'owned', the template hands it to each pathway to write (its notes, a slot, a
		 *  developer box: ◑ in the template, ● in a pathway); 'shared', core content every
		 *  pathway reads as written (○). Set on a core section by the seed and carried onto
		 *  each pathway section made from it, which is held block by block over core's either
		 *  way (decision 161); its marks and its editor follow it. Null on a section a pathway
		 *  added. */
		pathwayOwnership: text('pathway_ownership').$type<Ownership>(),
		/** Template scaffolding a document never renders: the developer instructions,
		 *  the cover banner, the contents page. */
		apparatus: bool('apparatus').notNull().default(false),
		/** The template's instructions to authors (its "Instructions for developers" page):
		 *  part of a core document, rendered and published as the template prints it; never
		 *  copied into a pathway, whose drafters read it in their margin by reference. */
		instructions: bool('instructions').notNull().default(false),
		/** A subsection the document's own team added (the template permits unnumbered
		 *  subheadings within sections): never canonical, and the only kind of section that
		 *  may be renamed, moved or deleted. Listed in a review request, as the template asks. */
		added: bool('added').notNull().default(false),
		/** Removed sections are hidden, not deleted: the canonical spine stays comparable. */
		hidden: bool('hidden').notNull().default(false),
		/** Belongs in the quick reference guide (a derived view). */
		pointOfCare: bool('point_of_care').notNull().default(false),
		/** The draft body, ProseMirror JSON in the content schema (src/content/schema.ts),
		 *  folded from the section room: content only. Null when shared. */
		bodyJson: text('body_json', { mode: 'json' }).$type<JsonNode>(),
		/** The section's notes (decision 177): the template's instructions to the people
		 *  who write a pathway, each anchored by block id to what it governs, kept beside
		 *  the body, never in it. A pathway section made from the core copies them with its
		 *  body and keeps its own ticks. Null when shared (the core's are read) or none. */
		notesJson: text('notes_json', { mode: 'json' }).$type<SectionNote[]>(),
		/** A shared section's layers (decision 161, content/layers.ts): what this pathway did
		 *  to its core section, block by block — the core blocks it leaves out, its own
		 *  copies and fills, the blocks it adds and where. Never core's words: every block not
		 *  named reads core's current one. Written by the room's fold. Null when the section
		 *  reads core as it is, and on owned sections. */
		layersJson: text('layers_json', { mode: 'json' }).$type<Layers>(),
		/** A shared section's ticks on its core section's notes (decision 177), by note id:
		 *  who marked each done, and when. Apart from the layers, so a tick and an edit never
		 *  write over each other. Owned sections keep theirs in their own notes. */
		ticksJson: text('ticks_json', { mode: 'json' }).$type<NoteTicks>(),
		/** Provenance: the pages of the source PDF this section was extracted from, as
		 *  printed ("13" or "13-14"). Set by the seed for core documents and by the legacy
		 *  import; null on sections an author created. The review page reads it. */
		sourcePages: text('source_pages'),
		/** The glyph printed beside the heading (a principle's icon), as a URL the app
		 *  serves; null for most sections (decision 65). */
		icon: text('icon'),
		/** Reference ids cited ON the heading itself ("Principles of multidisciplinary
		 *  care⁵²"): a title is plain text, so its markers live here and render after it,
		 *  counted first in the section's citation order. */
		titleCitations: text('title_citations', { mode: 'json' }).$type<string[]>(),
		/** Set by the legacy import on a section whose place in the template was not
		 *  declared by the template itself — legacy content appended under a step with no
		 *  matching section ('unplaced: …'), or moved to a destination chosen by reading
		 *  ('proposed: …'). An author clears it by keeping, moving or removing the section.
		 *  Null on every other section. */
		migrationNote: text('migration_note'),
		/** A hash of what the section would publish now (`publishableHash`: its body — a
		 *  shared section's core body — guidance stripped, subject filled). Beside the
		 *  published version's `version_sections.body_hash` it answers "changed since
		 *  published" without reading a body, which is how the atlas paints every section of
		 *  every document at once. Written wherever the publishable body moves: the room's
		 *  fold, diverge and revert, a core document's publish (for the pathways' shared
		 *  sections it renders), a new pathway, the seeds. */
		draftHash: text('draft_hash'),
		updatedAt: timestampMs('updated_at'),
		updatedBy: text('updated_by'),
	},
	(t) => [
		uniqueIndex('sections_document_address').on(t.documentId, t.address),
		index('sections_document').on(t.documentId),
		index('sections_parent').on(t.parentId),
		index('sections_core').on(t.coreSectionId),
		index('sections_key').on(t.documentId, t.key),
	],
)

// ---------------------------------------------------------------------------
// References — cited from a body by a typed mark carrying the reference id
// ---------------------------------------------------------------------------

export const references = sqliteTable(
	'references',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		/** The citation as printed in the References list, as one line: what is searched,
		 *  matched and edited. */
		citation: text('citation').notNull(),
		url: text('url'),
		/** The citation as Word sets it, for a reference read from Word (V-8): inline nodes,
		 *  links on the words that carry them, italics, raised text. Null for one read from a
		 *  PDF or written in the CMS, which prints `citation` and `url`. */
		citationJson: text('citation_json', { mode: 'json' }).$type<JsonNode[]>(),
		/** The Word paragraphs of its endnote, by id (175): whose formatting the export
		 *  carries (181). */
		source: text('source'),
		/** The number the source document printed, kept for provenance; numbering in the
		 *  rendered document is derived from citation order. */
		printedNumber: integer('printed_number'),
		/** The reference as an author–date citation names it (V-8, decision 185), read at
		 *  import from the list's own notation (authors, then the year and its letter): the
		 *  author part ("Hayes et al.", "Podsiadlo & Richardson", "AIHW"), the year, and the
		 *  letter that tells two of one author and year apart ("a"), printed or given by the
		 *  list's order. Null where the source cites by number only (a template's endnotes). */
		author: text('author'),
		year: integer('year'),
		suffix: text('suffix'),
		/** The reference this one replaced: editing a reference a published edition cites
		 *  writes a new row and repoints the draft's citations, so the edition keeps exactly
		 *  what it printed. */
		supersedes: text('supersedes'),
		createdBy: text('created_by'),
		createdAt: createdAt(),
	},
	(t) => [index('references_document').on(t.documentId)],
)

// ---------------------------------------------------------------------------
// Versions — draft, published, archived (decisions 115–117)
// ---------------------------------------------------------------------------

/** 'baseline': an update's migration as it stood when the update started (decision 192),
 *  frozen; what "changed since the migration" is read against. Never published. */
export const VERSION_STATUSES = ['draft', 'published', 'archived', 'baseline'] as const
export type VersionStatus = (typeof VERSION_STATUSES)[number]

/**
 * One row per version of a document. Exactly one 'draft' per document at any time (its
 * content is the live `sections`); at most one 'published' (publishing archives the
 * incumbent in the same batch); the rest 'archived'. `version_no` is assigned when the
 * draft is opened (the incumbent's number plus one), so a draft is "Version 3 (draft)".
 */
export const versions = sqliteTable(
	'versions',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		status: text('status').$type<VersionStatus>().notNull().default('draft'),
		versionNo: integer('version_no').notNull(),
		/** An edition label such as 'Second edition'; set at publish. */
		label: text('label'),
		/** What changed in this version, written for readers of the published document
		 *  (public release notes); set at publish. */
		releaseNotes: text('release_notes'),
		/** For a pathway: the core document's PUBLISHED version its shared sections were
		 *  resolved against at publish. */
		coreVersionId: text('core_version_id'),
		/** The template revision this version follows (F-3): its document's when the version
		 *  was opened, set by the database on every insert (the `versions_follow_template`
		 *  trigger), so no door can open a version without it. Kept as it was when the
		 *  version publishes; a document moving to a newer revision moves its draft with it
		 *  (T-4), never a version already published. */
		templateId: text('template_id').references(() => templates.id),
		createdAt: createdAt(),
		createdBy: text('created_by').notNull(),
		publishedAt: timestampMs('published_at'),
		publishedBy: text('published_by'),
	},
	(t) => [
		index('versions_document').on(t.documentId),
		uniqueIndex('versions_document_no').on(t.documentId, t.versionNo),
		index('versions_status').on(t.documentId, t.status),
	],
)

/** One row per section as it stood when the version was published: body RESOLVED (a
 *  shared section's core body as published) and rendered. Written only at publish; a
 *  draft's sections are the live `sections` rows. */
export const versionSections = sqliteTable(
	'version_sections',
	{
		versionId: text('version_id')
			.notNull()
			.references(() => versions.id, { onDelete: 'cascade' }),
		sectionId: text('section_id').notNull(),
		parentAddress: text('parent_address'),
		address: text('address').notNull(),
		/** The section's stable key as it was published (`sections.key`). */
		key: text('key'),
		title: text('title'),
		/** The heading's own citation markers, as the section had them: numbered before
		 *  the body's (`citedBody`). */
		titleCitations: text('title_citations', { mode: 'json' }).$type<string[]>(),
		printedNumber: text('printed_number'),
		orderIndex: real('order_index').notNull(),
		ownership: text('ownership').$type<Ownership>().notNull(),
		hidden: bool('hidden').notNull(),
		pointOfCare: bool('point_of_care').notNull(),
		bodyJson: text('body_json', { mode: 'json' }).$type<JsonNode>(),
		/** A core version's notes as published (decision 177): what the template's own page
		 *  prints at their anchors, and what a pathway's shared section reads. */
		notesJson: text('notes_json', { mode: 'json' }).$type<SectionNote[]>(),
		/** A pathway's shared section's layers as published (decision 161): with the core
		 *  version the edition was resolved against (`versions.core_version_id`), what tells a
		 *  later change core's from the pathway's (L-4). Null on every other section. */
		layersJson: text('layers_json', { mode: 'json' }).$type<Layers>(),
		/** `bodyHash` of `body_json`: the published side of `sections.draft_hash`. */
		bodyHash: text('body_hash'),
		html: text('html'),
		markdown: text('markdown'),
		/** The version in which this section's resolved body last changed — the partner
		 *  site's per-section "last updated". */
		lastChangedVersionNo: integer('last_changed_version_no').notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.versionId, t.sectionId] }),
		index('version_sections_address').on(t.versionId, t.address),
	],
)

// ---------------------------------------------------------------------------
// Reviews — decisions per section on the draft, rolled up in a view (decision 95, 119)
// ---------------------------------------------------------------------------

export const SECTION_DECISIONS = ['approved', 'changes_requested'] as const
export type SectionDecision = (typeof SECTION_DECISIONS)[number]

/**
 * A review is of the DRAFT version and covers everything that changed since the
 * published version (decision 112: review cycles are publish cycles). It stores no
 * decision of its own: `review_state` derives it from the sections. A later request on
 * the same draft supersedes an earlier one (the latest review per draft is the one that
 * counts).
 */
export const reviews = sqliteTable(
	'reviews',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		versionId: text('version_id')
			.notNull()
			.references(() => versions.id, { onDelete: 'cascade' }),
		requestedBy: text('requested_by').notNull(),
		requestedAt: createdAt(),
		note: text('note'),
	},
	(t) => [index('reviews_document').on(t.documentId), index('reviews_version').on(t.versionId)],
)

/**
 * One row per change the review must decide, pinned at request time (decision 120) so
 * that what was approved is what is published. A TEXT change is a live section whose
 * resolved body differs from the published version, pinned by the body's hash. A
 * REMOVAL is a section hidden since the published version (the top-most of a hidden
 * subtree), pinned by being hidden: showing it again undoes what was approved. Decision
 * null until a reviewer decides.
 */
export const REVIEW_CHANGES = ['text', 'removal'] as const
export type ReviewChange = (typeof REVIEW_CHANGES)[number]

export const reviewSections = sqliteTable(
	'review_sections',
	{
		reviewId: text('review_id')
			.notNull()
			.references(() => reviews.id, { onDelete: 'cascade' }),
		sectionId: text('section_id').notNull(),
		change: text('change').$type<ReviewChange>().notNull().default('text'),
		bodyHash: text('body_hash').notNull(),
		decision: text('decision').$type<SectionDecision>(),
		note: text('note'),
		decidedBy: text('decided_by'),
		decidedAt: timestampMs('decided_at'),
	},
	(t) => [primaryKey({ columns: [t.reviewId, t.sectionId] })],
)

// ---------------------------------------------------------------------------
// Comments — threads per section, at every stage (decision 99, 110)
// ---------------------------------------------------------------------------

/** A comment on a section, or — on a SHARED section — a suggested change addressed to
 *  the central organisation, which lists suggestions on the core document (decision 26). */
export const COMMENT_KINDS = ['comment', 'suggestion'] as const
export type CommentKind = (typeof COMMENT_KINDS)[number]

export const comments = sqliteTable(
	'comments',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<CommentKind>().notNull().default('comment'),
		/** A reply's comment: the central team answering a suggestion, a reviewer answering a
		 *  drafter. Null on a thread's first comment. */
		replyTo: text('reply_to'),
		body: text('body').notNull(),
		authorId: text('author_id').notNull(),
		authorName: text('author_name').notNull(),
		createdAt: createdAt(),
		resolvedAt: timestampMs('resolved_at'),
		resolvedBy: text('resolved_by'),
		/** The block it is anchored to (V-6), by block id; null when it is about the section. */
		anchor: text('anchor'),
		/** The words it was written against, as the source had them. */
		quote: text('quote'),
		/** Who it is for (V-6): from its document's legend when imported (decision 182). */
		audiences: text('audiences', { mode: 'json' }).$type<CommentAudience[]>(),
		/** Where an imported comment came from ('docx:<pathway>:<Word id>'), so a re-import
		 *  replaces it rather than adding it twice. Null on a comment written here. */
		importKey: text('import_key'),
	},
	(t) => [index('comments_section').on(t.sectionId), index('comments_document').on(t.documentId)],
)

// ---------------------------------------------------------------------------
// Views — "currently published" and the review roll-up, one shape for every reader
// ---------------------------------------------------------------------------

/**
 * The published version of every document that has one (decision 98): the document row
 * beside its 'published' version row. Publishing archives the incumbent in the same
 * batch, so there is at most one such row per document and no "latest" to pick. The
 * public API, the composed view and a pathway's publish (which resolves shared sections
 * against the core's published version) read this and never re-derive "current".
 */
export const publishedVersions = sqliteView('published_versions').as((qb) =>
	qb
		.select({
			// Both tables have an `id`; a view's columns must be distinct, so each is aliased.
			documentId: sql<string>`${documents.id}`.as('document_id'),
			kind: documents.kind,
			templateId: documents.templateId,
			orgId: documents.orgId,
			slug: documents.slug,
			partnerSlug: documents.partnerSlug,
			title: documents.title,
			subject: documents.subject,
			audience: documents.audience,
			versionId: sql<string>`${versions.id}`.as('version_id'),
			versionNo: versions.versionNo,
			label: versions.label,
			releaseNotes: versions.releaseNotes,
			coreVersionId: versions.coreVersionId,
			publishedAt: versions.publishedAt,
			publishedBy: versions.publishedBy,
		})
		.from(versions)
		.innerJoin(documents, eq(documents.id, versions.documentId))
		.where(eq(versions.status, 'published')),
)

/** The sections of every published version, resolved and rendered, hidden ones left out. */
export const publishedSections = sqliteView('published_sections').as((qb) =>
	qb
		.select({
			documentId: versions.documentId,
			versionId: versionSections.versionId,
			versionNo: versions.versionNo,
			sectionId: versionSections.sectionId,
			parentAddress: versionSections.parentAddress,
			address: versionSections.address,
			key: versionSections.key,
			title: versionSections.title,
			titleCitations: versionSections.titleCitations,
			printedNumber: versionSections.printedNumber,
			orderIndex: versionSections.orderIndex,
			ownership: versionSections.ownership,
			pointOfCare: versionSections.pointOfCare,
			bodyJson: versionSections.bodyJson,
			notesJson: versionSections.notesJson,
			html: versionSections.html,
			markdown: versionSections.markdown,
			lastChangedVersionNo: versionSections.lastChangedVersionNo,
		})
		.from(versionSections)
		.innerJoin(versions, eq(versions.id, versionSections.versionId))
		.where(and(eq(versions.status, 'published'), eq(versionSections.hidden, false))),
)

/**
 * A review's state, derived from its sections (decision 119): how many sections it
 * covers, how many are decided, and the roll-up — 'changes_requested' as soon as any
 * section says so, 'approved' once every section is approved, null while open.
 * `superseded` is true when a later review exists on the same draft.
 */
export const reviewState = sqliteView('review_state').as((qb) =>
	qb
		.select({
			reviewId: reviews.id,
			documentId: reviews.documentId,
			versionId: reviews.versionId,
			requestedBy: reviews.requestedBy,
			requestedAt: reviews.requestedAt,
			note: reviews.note,
			total: sql<number>`count(${reviewSections.sectionId})`.as('total'),
			decided: sql<number>`count(${reviewSections.decision})`.as('decided'),
			approved:
				sql<number>`coalesce(sum(case when ${reviewSections.decision} = 'approved' then 1 else 0 end), 0)`.as(
					'approved',
				),
			changesRequested:
				sql<number>`coalesce(sum(case when ${reviewSections.decision} = 'changes_requested' then 1 else 0 end), 0)`.as(
					'changes_requested',
				),
			decision: sql<SectionDecision | null>`case
				when coalesce(sum(case when ${reviewSections.decision} = 'changes_requested' then 1 else 0 end), 0) > 0 then 'changes_requested'
				when count(${reviewSections.sectionId}) > 0 and count(${reviewSections.decision}) = count(${reviewSections.sectionId}) then 'approved'
				else null end`.as('decision'),
			// SQLite has no boolean: 1 when a later review exists on the same draft, else 0.
			superseded: sql<number>`exists (
				select 1 from ${reviews} later
				where later.version_id = ${reviews.versionId}
				and later.created_at > ${reviews.requestedAt}
			)`.as('superseded'),
		})
		.from(reviews)
		.leftJoin(reviewSections, eq(reviewSections.reviewId, reviews.id))
		.groupBy(reviews.id),
)

// ---------------------------------------------------------------------------
// Provenance — where a section's content came from
// ---------------------------------------------------------------------------

export const LEGACY_FORMATS = ['full', 'quick_reference_guide'] as const
export type LegacyFormat = (typeof LEGACY_FORMATS)[number]

/** The published documents that predate the 2026 template, as re-extracted from their
 *  PDFs. Read-only in this system; kept until every pathway is republished. */
export const legacyDocuments = sqliteTable(
	'legacy_documents',
	{
		id: text('id').primaryKey(),
		slug: text('slug').notNull(),
		title: text('title').notNull(),
		audience: text('audience').$type<Audience>().notNull(),
		format: text('format').$type<LegacyFormat>().notNull(),
		edition: text('edition'),
		publicationDate: text('publication_date'),
		/** The source PDF's key in the files bucket. */
		pdfKey: text('pdf_key'),
		/** The edition as the layout reader read it (its extracted model), by its key in the
		 *  files bucket: what "Start an update" migrates into the current template (U-6). */
		modelKey: text('model_key'),
		createdAt: createdAt(),
	},
	(t) => [uniqueIndex('legacy_documents_slug').on(t.slug)],
)

export const legacySections = sqliteTable(
	'legacy_sections',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => legacyDocuments.id, { onDelete: 'cascade' }),
		parentId: text('parent_id'),
		level: integer('level').notNull(),
		orderIndex: real('order_index').notNull(),
		heading: text('heading'),
		/** The legacy identity key the section mapping addresses ('step-3/staging'). */
		key: text('key'),
		bodyJson: text('body_json', { mode: 'json' }).$type<JsonNode>(),
	},
	(t) => [
		index('legacy_sections_document').on(t.documentId),
		index('legacy_sections_parent').on(t.parentId),
	],
)

/** Which legacy sections fed a section's body. Survives renames and moves. */
export const sectionOrigins = sqliteTable(
	'section_origins',
	{
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, { onDelete: 'cascade' }),
		legacySectionId: text('legacy_section_id')
			.notNull()
			.references(() => legacySections.id, { onDelete: 'cascade' }),
		/** Characters this legacy section contributed, so a split is visible. */
		chars: integer('chars').notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.sectionId, t.legacySectionId] }),
		index('section_origins_legacy').on(t.legacySectionId),
	],
)

// ---------------------------------------------------------------------------
// Updates from the published editions — milestone 2 (decisions 188–194)
// ---------------------------------------------------------------------------

/** Where a passage of the printed edition ended up in an update (decision 188). */
export const PASSAGE_STATES = ['placed', 'to-place', 'covered', 'rule', 'moved', 'dropped'] as const
export type PassageState = (typeof PASSAGE_STATES)[number]

/**
 * Every passage of a pathway's printed edition (a block of a section as printed), in one
 * state: placed, to place, covered by core, not migrated under a rule, or moved or dropped by
 * the team. Written by the migration when an update starts (U-1, U-6); worked in the
 * reconciliation view (U-2).
 */
export const migrationPassages = sqliteTable(
	'migration_passages',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		legacySectionId: text('legacy_section_id').notNull(),
		/** Its place in the edition's reading order. */
		orderIndex: integer('order_index').notNull(),
		/** The page the edition printed it on. */
		page: integer('page'),
		/** The heading it is printed under, as printed. */
		heading: text('heading'),
		text: text('text').notNull(),
		state: text('state').$type<PassageState>().notNull(),
		/** Its section in the draft (placed, to place, moved), and its block there. */
		sectionId: text('section_id'),
		blockId: text('block_id'),
		/** The core block whose words are its, where it is covered by core. */
		coreBlockId: text('core_block_id'),
		/** The central rule that leaves it out (migration_rules). */
		ruleId: text('rule_id'),
		/** Why the team moved, covered or dropped it; the migration's note otherwise. */
		reason: text('reason'),
		decidedBy: text('decided_by'),
		decidedAt: timestampMs('decided_at'),
	},
	(t) => [index('migration_passages_document').on(t.documentId, t.orderIndex)],
)

/**
 * A decision taken once for every pathway's migration (U-4, decision 194): a passage the
 * editions print under `heading`, named by its opening words or by the exact sentences left
 * out, not migrated, with who decided, when and why. The central team keeps them.
 */
export const migrationRules = sqliteTable('migration_rules', {
	id: text('id').primaryKey(),
	/** The heading as the editions print it, without its number. */
	heading: text('heading').notNull(),
	/** The passage's opening words, where the whole passage is left out. */
	opens: text('opens'),
	/** The sentences left out, where only they are. */
	sentences: text('sentences', { mode: 'json' }).$type<string[]>(),
	why: text('why').notNull(),
	/** Who decided it, as recorded ('Cancer Australia, on advice from the CEO'). */
	decidedBy: text('decided_by').notNull(),
	decidedOn: text('decided_on'),
	/** Where the decision is recorded (a marked-up edition's note). */
	recordedIn: text('recorded_in'),
	createdBy: text('created_by').notNull(),
	createdAt: createdAt(),
	retiredAt: timestampMs('retired_at'),
})

export const BLOCK_REVIEW_NEEDS = ['developer', 'clinical', 'data', 'unsourced'] as const
export type BlockReviewNeed = (typeof BLOCK_REVIEW_NEEDS)[number]

/**
 * What a block still needs before it publishes (V-1, U-5; decisions 190, 191): developer,
 * clinical or data-team review, set by the import from the comment that asks for it or by a
 * person; or review of text with no source in the edition or the template, cleared for the
 * words it had (`contentHash`), so a changed block is flagged again.
 */
export const blockReviews = sqliteTable(
	'block_reviews',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		sectionId: text('section_id').notNull(),
		blockId: text('block_id').notNull(),
		need: text('need').$type<BlockReviewNeed>().notNull(),
		/** The comment, or the person's words, that asked for it. */
		note: text('note'),
		source: text('source').$type<'import' | 'person'>().notNull(),
		/** The block's words as cleared (an unsourced block's). */
		contentHash: text('content_hash'),
		raisedBy: text('raised_by').notNull(),
		raisedAt: createdAt(),
		clearedBy: text('cleared_by'),
		clearedAt: timestampMs('cleared_at'),
	},
	(t) => [index('block_reviews_document').on(t.documentId)],
)

export const CAPACITIES = ['clinical', 'data', 'developer'] as const
export type Capacity = (typeof CAPACITIES)[number]

/** A person's review capacity on a team, besides their role (decision 191). */
export const teamCapacities = sqliteTable(
	'team_capacities',
	{
		orgId: text('org_id').notNull(),
		userId: text('user_id').notNull(),
		capacity: text('capacity').$type<Capacity>().notNull(),
		grantedBy: text('granted_by').notNull(),
		grantedAt: createdAt(),
	},
	(t) => [primaryKey({ columns: [t.orgId, t.userId, t.capacity] })],
)

/**
 * A slot's decision (V-2, decision 193): "Nothing to add", recorded with who and when, or
 * deferred to the next review with a reason. Neither publishes the slot's block; a deferral
 * is listed on the proof sheet. A slot with neither, still unfilled, is an open item.
 */
export const slotDecisions = sqliteTable(
	'slot_decisions',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id')
			.notNull()
			.references(() => documents.id, { onDelete: 'cascade' }),
		sectionId: text('section_id').notNull(),
		blockId: text('block_id').notNull(),
		kind: text('kind').$type<'nothing' | 'deferred'>().notNull(),
		reason: text('reason'),
		decidedBy: text('decided_by').notNull(),
		decidedAt: createdAt(),
	},
	(t) => [uniqueIndex('slot_decisions_block').on(t.sectionId, t.blockId)],
)

// ---------------------------------------------------------------------------
// Events — the activity line
// ---------------------------------------------------------------------------

export const events = sqliteTable(
	'events',
	{
		id: text('id').primaryKey(),
		documentId: text('document_id').references(() => documents.id, { onDelete: 'cascade' }),
		/** 'document.created', 'section.diverged', 'review.requested', 'version.published'… */
		kind: text('kind').notNull(),
		actorId: text('actor_id').notNull(),
		actorName: text('actor_name').notNull(),
		detail: text('detail', { mode: 'json' }),
		at: createdAt(),
	},
	(t) => [index('events_document_at').on(t.documentId, t.at)],
)

// ---------------------------------------------------------------------------
// Invite links — a team's way in for a workshop room
// ---------------------------------------------------------------------------

/**
 * A link that brings whoever opens it, once signed in, into a team at a role. Made by
 * someone who may bring people in at that role, for 14 days, revocable; redeemed at
 * /join/{token} through the auth worker's grant door with the maker's authority, so a
 * maker who has since lost it makes the link fail. `document_id` is where the link was
 * made (a pathway's team page) and where it lands; null for the central team.
 */
export const inviteLinks = sqliteTable(
	'invite_links',
	{
		token: text('token').primaryKey(),
		orgId: text('org_id').notNull(),
		/** The team's name when the link was made, for the join page. */
		teamName: text('team_name').notNull(),
		role: text('role').$type<'viewer' | 'member' | 'admin' | 'owner'>().notNull(),
		documentId: text('document_id').references(() => documents.id, { onDelete: 'cascade' }),
		createdBy: text('created_by').notNull(),
		createdAt: createdAt(),
		expiresAt: timestampMs('expires_at').notNull(),
		revokedAt: timestampMs('revoked_at'),
	},
	(t) => [index('invite_links_org').on(t.orgId)],
)

// ---------------------------------------------------------------------------
// Deployments — which version last cleared the published cache
// ---------------------------------------------------------------------------

/**
 * The Worker version that last purged the published cache (worker.ts). Publishing purges a
 * document's pages and PDFs; a deploy that changes how every page or PDF looks must purge
 * them all, once, whichever instance of the new version serves first. One row.
 */
export const cacheGenerations = sqliteTable('cache_generations', {
	tag: text('tag').primaryKey(),
	versionId: text('version_id').notNull(),
	purgedAt: timestampMs('purged_at').notNull(),
})
