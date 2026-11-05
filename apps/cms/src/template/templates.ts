/**
 * The templates as Cancer Australia issues them (decision 159: the Word files are the
 * source): which file each is, what kind of core document it seeds, and the issue it came
 * in. One registry for the extractor, the mapper and the seed.
 *
 * An ISSUE is a set of templates Cancer Australia sends together (October 2026: the cancer
 * and population templates and the Principles, with the two quick reference guides), its
 * files under template/<issue>/ (source/, the Word files; extracted/, the models
 * `pnpm template:extract` writes). The registry holds every issue the CMS has taken in, so
 * two revisions of a kind stand side by side (F-3): the core documents follow the current
 * issue's, and a version records the revision it followed (`versions.template_id`). A kind's
 * revisions share one core document, which moves from one to the next (T-4).
 */

import type { TemplateKind } from '#/db/schema.ts'

export interface TemplateInfo {
	/** The issue it came in (its folder under template/). */
	issue: string
	/** The key scripts take and the extracted files are named by, the same in every issue. */
	key: string
	kind: TemplateKind
	/** The Word file under template/<issue>/source. */
	sourceFile: string
	/** When Cancer Australia issued it. */
	issuedOn: string
	/** What the issue is, as the template row records it ("Draft for NCEG review"); a
	 *  consultation draft when unset. */
	label?: string
	/** `templates.id`: kind and issue month. The core document it seeds is the kind's, the
	 *  same document from one issue to the next. */
	templateId: string
	/** The core document's slug and subject placeholder. */
	coreSlug: string
	coreSubject: string
	/** Sections whose printed table or figure is a VIEW of other content (decisions 50,
	 *  63): the seed replaces it with the named derived node and the CMS renders it. */
	derived: readonly { address: string; node: 'timeframeSnapshot' | 'pathwayMap' }[]
	/** The steps schematic's topology (decision 72), when the template has one. */
	map: PathwayMapTopology | null
	/** The quick reference guide template issued with it (Q-1, D-2): seeded as the QRG part
	 *  of the kind's core document, under `QRG_PART`, so a pathway holds its guide as it
	 *  holds the rest — core's text and checklists by reference, developer boxes as slots. */
	guide?: {
		/** The key its extracted files are named by. */
		key: string
		/** Its Word file under template/<issue>/source. */
		sourceFile: string
	}
}

/** The part of a core document (and of each pathway) the quick reference guide is (D-2). */
export const QRG_PART = {
	address: 'quick-reference-guide',
	title: 'Quick reference guide',
} as const

/**
 * Whether a section is the QRG part or in it: read from the guide's own Word file, so its
 * Word ids (`source`) are that file's. Word's ids are unique within one file only, and the
 * guides reuse some of their templates' (the cancer guide 63 of the cancer template's): a
 * lookup by Word id is always within one file, the part's or the rest's.
 */
export const inQrgPart = (address: string): boolean =>
	address === QRG_PART.address || address.startsWith(`${QRG_PART.address}/`)

/** A guide as the extractor and the mapper take it: its own key and file, its kind's revision. */
export const guideTemplate = (template: TemplateInfo): TemplateInfo | null =>
	template.guide
		? {
				...template,
				key: template.guide.key,
				sourceFile: template.guide.sourceFile,
				derived: [],
				map: null,
				guide: undefined,
			}
		: null

/**
 * The steps schematic as the template draws it (decisions 63, 69, 72): which step sits
 * where on the wide grid, the note boxes that are not steps, the connectors, the rail
 * that spans every step and the band beneath. Titles, icons and states come from the
 * document's sections at render; only the SHAPE is declared here.
 */
export interface PathwayMapTopology {
	steps: readonly { step: number; column: number; row: number; rowSpan?: number }[]
	notes: readonly { id: string; label: string; column: number; row: number }[]
	/** Node ids: `step-<n>` for a step, a note's id for a note. */
	edges: readonly {
		from: string
		to: string
		route: 'down' | 'side' | 'elbow'
		kind?: 'arrow' | 'both' | 'line'
	}[]
	rail: {
		label: string
		/** Each step's own section for the rail's subject, by address suffix
		 *  ("supportive-care" → `<step>/supportive-care`). */
		sectionSuffix: string
	}
	footer: { label: string }
	caption: string
}

const TIMEFRAME_SNAPSHOT = {
	address: 'snapshot-of-optimal-timeframes',
	node: 'timeframeSnapshot',
} as const

const STEPS_MAP = {
	address: 'steps-of-the-optimal-care-pathway',
	node: 'pathwayMap',
} as const

/** The pathway templates' schematic: seven steps in two columns, 6 beside 4 and 5 and fed
 *  from 3, 7 under 6, Life after cancer under 5. October draws 3 and 4 both ways. */
const PATHWAY_MAP: PathwayMapTopology = {
	steps: [
		{ step: 1, column: 1, row: 1 },
		{ step: 2, column: 1, row: 2 },
		{ step: 3, column: 1, row: 3 },
		{ step: 4, column: 1, row: 4 },
		{ step: 5, column: 1, row: 5 },
		{ step: 6, column: 2, row: 4, rowSpan: 2 },
		{ step: 7, column: 2, row: 6 },
	],
	notes: [{ id: 'life-after-cancer', label: 'Life after cancer', column: 1, row: 6 }],
	edges: [
		{ from: 'step-1', to: 'step-2', route: 'down' },
		{ from: 'step-2', to: 'step-3', route: 'down' },
		{ from: 'step-3', to: 'step-4', route: 'down', kind: 'both' },
		{ from: 'step-4', to: 'step-5', route: 'down' },
		{ from: 'step-5', to: 'life-after-cancer', route: 'down' },
		{ from: 'step-3', to: 'step-6', route: 'elbow' },
		{ from: 'step-4', to: 'step-6', route: 'side', kind: 'both' },
		{ from: 'step-5', to: 'step-6', route: 'side', kind: 'both' },
		{ from: 'step-6', to: 'step-7', route: 'down' },
	],
	rail: { label: 'Supportive care', sectionSuffix: 'supportive-care' },
	footer: { label: 'Underpinned by the Principles for Optimal Cancer Care' },
	caption:
		'Optimal care is not always linear and is shaped by cancer type, stage of disease, and the person’s circumstances, needs and preferences.',
}

/** Sent to the National Cancer Expert Group for review on 7 October 2026. */
const OCTOBER = {
	issue: '2026-10',
	issuedOn: '7 October 2026',
	label: 'Draft for NCEG review',
} as const

/** One issue: the templates Cancer Australia sent together. */
export interface TemplateIssue {
	/** Its folder under template/: the month it was issued, 'YYYY-MM'. */
	issue: string
	issuedOn: string
	label: string
	templates: readonly TemplateInfo[]
}

const OCTOBER_TEMPLATES: readonly TemplateInfo[] = [
	{
		key: 'principles',
		kind: 'principles',
		sourceFile: 'principles.docx',
		...OCTOBER,
		templateId: 'principles-2026-10',
		coreSlug: 'principles',
		coreSubject: 'optimal cancer care',
		derived: [],
		map: null,
	},
	{
		key: 'cancer-template',
		kind: 'cancer',
		sourceFile: 'cancer-template.docx',
		...OCTOBER,
		templateId: 'cancer-2026-10',
		coreSlug: 'core-cancer',
		coreSubject: '[cancer type]',
		derived: [TIMEFRAME_SNAPSHOT, STEPS_MAP],
		map: PATHWAY_MAP,
		guide: { key: 'qrg-cancer-template', sourceFile: 'qrg-cancer-template.docx' },
	},
	{
		key: 'population-template',
		kind: 'population',
		sourceFile: 'population-template.docx',
		...OCTOBER,
		templateId: 'population-2026-10',
		coreSlug: 'core-population',
		coreSubject: '[population group]',
		// The October population template has no snapshot of timeframes.
		derived: [STEPS_MAP],
		map: PATHWAY_MAP,
		guide: { key: 'qrg-population-template', sourceFile: 'qrg-population-template.docx' },
	},
]

/** Every issue the CMS has taken in, oldest first. July 2026 left the CMS entirely
 *  (decision 160); the post-CAPS revision is the next. */
export const TEMPLATE_ISSUES: readonly TemplateIssue[] = [
	{ ...OCTOBER, templates: OCTOBER_TEMPLATES },
]

export interface TemplateRegistry {
	/** Every issue, oldest first. */
	issues: readonly TemplateIssue[]
	/** The newest issue: the one the core documents follow and every new seed reads. */
	current: TemplateIssue
	/** Every revision of every kind, oldest issue first. */
	revisions: readonly TemplateInfo[]
	/** A revision by its `templates.id`, in whichever issue it came. */
	byId(templateId: string): TemplateInfo
	/** A kind's revisions, oldest first. */
	revisionsOf(kind: TemplateKind): TemplateInfo[]
}

/** The registry over a list of issues, checked: issues named once, each template in the
 *  issue it says, a kind once per issue, every template id once, and each kind's core
 *  document the same in every issue (a core document moves between revisions; it is never
 *  a second document). */
export function registryOf(issues: readonly TemplateIssue[]): TemplateRegistry {
	const ordered = [...issues].sort((a, b) => a.issue.localeCompare(b.issue))
	const current = ordered.at(-1)
	if (!current) throw new Error('the template registry holds no issue')
	const named = new Set<string>()
	const ids = new Set<string>()
	const coreSlugOf = new Map<TemplateKind, string>()
	for (const issue of ordered) {
		if (named.has(issue.issue)) throw new Error(`template issue ${issue.issue} is registered twice`)
		named.add(issue.issue)
		const kinds = new Set<TemplateKind>()
		for (const t of issue.templates) {
			if (t.issue !== issue.issue)
				throw new Error(`${t.templateId} says issue ${t.issue} but is registered in ${issue.issue}`)
			if (kinds.has(t.kind)) throw new Error(`issue ${issue.issue} has two ${t.kind} templates`)
			kinds.add(t.kind)
			if (ids.has(t.templateId)) throw new Error(`template id ${t.templateId} is registered twice`)
			ids.add(t.templateId)
			const slug = coreSlugOf.get(t.kind)
			if (slug !== undefined && slug !== t.coreSlug)
				throw new Error(
					`${t.templateId} seeds core document '${t.coreSlug}', but its kind's is '${slug}': a kind's core document moves between revisions`,
				)
			coreSlugOf.set(t.kind, t.coreSlug)
		}
	}
	const revisions = ordered.flatMap((i) => i.templates)
	return {
		issues: ordered,
		current,
		revisions,
		byId(templateId) {
			const found = revisions.find((t) => t.templateId === templateId)
			if (!found)
				throw new Error(
					`unknown template revision '${templateId}'; one of ${revisions.map((t) => t.templateId).join(', ')}`,
				)
			return found
		},
		revisionsOf: (kind) => revisions.filter((t) => t.kind === kind),
	}
}

export const TEMPLATE_REGISTRY = registryOf(TEMPLATE_ISSUES)

/** The current issue: its files sit under template/<issue>/. */
export const TEMPLATE_ISSUE = TEMPLATE_REGISTRY.current.issue

/** The current issue's templates: what the core documents follow and the seeds read. */
export const TEMPLATES: readonly TemplateInfo[] = TEMPLATE_REGISTRY.current.templates

/** A current template by its key. */
export function templateByKey(key: string): TemplateInfo {
	const found = TEMPLATES.find((t) => t.key === key)
	if (!found)
		throw new Error(`unknown template '${key}'; one of ${TEMPLATES.map((t) => t.key).join(', ')}`)
	return found
}

/** Any revision the CMS holds, by its `templates.id`. */
export const templateById = (templateId: string): TemplateInfo => TEMPLATE_REGISTRY.byId(templateId)

/** Where a Word template's embedded figure is served: its own file, under the template's
 *  figure folder ("word/media/image30.png" → "/template-figures/<key>/image30.png"). A
 *  Windows metafile, which no browser shows, is served as the SVG drawn from it, named
 *  after it ("image2.emf" → "image2.emf.svg"); the export writes the metafile itself. */
export const mediaUrl = (key: string, media: string): string => {
	const name = media.split('/').pop() ?? ''
	return `/template-figures/${key}/${isMetafile(name) ? `${name}.svg` : name}`
}

/** A Windows metafile (EMF, WMF). */
export const isMetafile = (name: string): boolean => /\.(emf|wmf)$/i.test(name)

/** The metafile a served display copy stands for, if it is one. */
export const metafileOf = (served: string): string | null => {
	const m = /^(.*\.(?:emf|wmf))\.svg$/i.exec(served)
	return m?.[1] ?? null
}
