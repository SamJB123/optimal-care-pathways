/**
 * The three templates as Cancer Australia issued them in October 2026 (decision 159: the
 * Word files are the source): which file each is, what kind of core document it seeds,
 * and the issue. One registry for the extractor, the mapper and the seed.
 */

import type { TemplateKind } from '#/db/schema.ts'

/** The issue the registry names: its files sit under template/<issue>/ (source/, the Word
 *  files; extracted/, the models `pnpm template:extract` writes). */
export const TEMPLATE_ISSUE = '2026-10'

export interface TemplateInfo {
	/** The key scripts take and the extracted files are named by. */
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
}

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
const OCTOBER = { issuedOn: '7 October 2026', label: 'Draft for NCEG review' } as const

export const TEMPLATES: readonly TemplateInfo[] = [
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
	},
]

export function templateByKey(key: string): TemplateInfo {
	const found = TEMPLATES.find((t) => t.key === key)
	if (!found)
		throw new Error(`unknown template '${key}'; one of ${TEMPLATES.map((t) => t.key).join(', ')}`)
	return found
}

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
