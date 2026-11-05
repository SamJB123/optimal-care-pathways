/**
 * The leftovers (decision 176). These are roles in Cancer Australia's October 2026 Word files
 * that Word's metadata does not carry and that no rule may guess. Each is decided one by one,
 * with the owner, by Word's own paragraph id.
 *
 * Every entry is also a template issue for Cancer Australia. When a later issue's Word file
 * carries the role itself (the right style, a highlight instead of shading), its entry goes.
 * An entry names its paragraph, never a page or a position, so it cannot drift onto another
 * paragraph.
 */

import { publishedHref } from '#/lib/hrefs.ts'
import { templateByKey } from '../templates.ts'

export type ParagraphRole =
	/** Text for the template's developers (or Cancer Australia's own editorial notes), though
	 *  Word does not set it so. */
	| 'instruction'
	/** Pathway content, though Word sets it in the instruction colour. */
	| 'content'
	/** A box's title band, though not set in a band style. */
	| 'band'
	/** A header cell, though not set in Table col head. */
	| 'header'
	/** A shaded row inside another box that is a callout of its own. */
	| 'callout'

export interface Leftovers {
	/** By Word paragraph id. */
	paragraphs: Readonly<Record<string, { role: ParagraphRole; why: string }>>
	/** Slots Word shades yellow instead of highlighting them, by paragraph id: the run's text. */
	slots: Readonly<Record<string, readonly { text: string; why: string }[]>>
	/** Heading paragraphs, by id, whose text after a line break is body text typed into the
	 *  heading. Every other line break in a heading breaks the heading's own line. */
	headingTails: Readonly<Record<string, string>>
	/** Resource entries, by their first paragraph's id, whose title Word's bold does not mark
	 *  (the description set bold with it): the title's exact text. */
	titles: Readonly<Record<string, { title: string; why: string }>>
	/** Resource entries, by their first paragraph's id, whose address Word does not carry as
	 *  a link and whose typed address is broken: the address. */
	urls: Readonly<Record<string, { url: string; why: string }>>
	/** Links, by paragraph id, that Word carries to an address no reader can open: the
	 *  address exactly as Word has it, and the address it stands for. */
	links: Readonly<Record<string, readonly { from: string; to: string; why: string }[]>>
	/** Tables drawn as a layout rather than a table of data, by their first row's Word id
	 *  (Word has no flag for a layout grid): side-by-side tiles, row by row, or a diagram
	 *  whose cells span rows. Every other table of several columns is a table. */
	layouts: Readonly<Record<string, { layout: 'tiles' | 'diagram'; why: string }>>
}

export const NO_LEFTOVERS: Leftovers = {
	paragraphs: {},
	slots: {},
	headingTails: {},
	titles: {},
	urls: {},
	links: {},
	layouts: {},
}

/** "Consult eviQ Referral Guidelines …" in 3.2.1 Germline testing, in both OCP templates. */
const EVIQ_REFERRAL = {
	from: 'file:///C:/Users/Jenhe/Dropbox/Cancer%20Australia%20OCP%20template%20review/Template%20planning/Draft%20templates/eviq.org.au/cancer-genetics/referral-guidelines',
	to: 'https://www.eviq.org.au/cancer-genetics/referral-guidelines',
	why: 'Word resolved "eviq.org.au/cancer-genetics/referral-guidelines", typed without its scheme, against a local Dropbox folder. Checked live 2026-11-05: the address serves eviQ\'s "Referral guidelines for cancer genetics assessment".',
}

const tiles = (why: string) => ({ layout: 'tiles' as const, why })
const diagram = (why: string) => ({ layout: 'diagram' as const, why })
const OCP_LAYOUTS = {
	types: tiles('"Types of Optimal Care Pathways": the three kinds side by side, in the box.'),
	audiences: tiles('"Using Optimal Care Pathways": its audiences side by side.'),
	resources: tiles(
		'"Using Optimal Care Pathways": OCPs, clinical practice guidelines and eviQ protocols side by side.',
	),
	pathway: tiles('"Pathway resources": the four resources side by side.'),
}

const RACS = {
	title: 'Royal Australasian College of Surgeons',
	why: 'The description ("Resources on surgical oncology standards, …") is set bold with the name.',
}

/** What the reader needs of a template's leftovers: its headings that end in body text. */
export const readOptionsFor = (key: string): { headingTails: ReadonlySet<string> } => ({
	headingTails: new Set(Object.keys((LEFTOVERS[key] ?? NO_LEFTOVERS).headingTails)),
})

const PHARMACOGENETICS =
	'Body text typed after a line break inside the 3.2.3 Pharmacogenetics heading paragraph.'

/** The October 2026 issue, by template key. */
export const LEFTOVERS: Readonly<Record<string, Leftovers>> = {
	'cancer-template': {
		paragraphs: {
			'5EF51C7E': {
				role: 'callout',
				why: '"Notes on timeframes" is a callout of its own, stacked inside the snapshot\'s developer box in one Word table.',
			},
			'3DCB48DC': {
				role: 'content',
				why: '"Add sub-categories if required" is highlighted as words to replace, though set in the instruction colour: a slot, not guidance.',
			},
		},
		slots: {
			'7CB880A8': [
				{
					text: '[list any groups that are out of scope, e.g. children under 18 years]',
					why: 'Shaded yellow, not highlighted.',
				},
			],
			'5DF5363F': [
				{
					text: ' and dependencies',
					why: 'Shaded yellow, not highlighted: the rest of the "[insert intent and dependencies]" slot.',
				},
			],
		},
		headingTails: { '6A2CFE37': PHARMACOGENETICS },
		titles: { '64B23AA9': RACS },
		urls: {},
		links: { '3C10FD13': [EVIQ_REFERRAL] },
		layouts: {
			'17330A29': OCP_LAYOUTS.types,
			'3E36FC91': OCP_LAYOUTS.audiences,
			'5E7C1BB2': OCP_LAYOUTS.resources,
			'7D4B227B': OCP_LAYOUTS.pathway,
		},
	},
	'population-template': {
		paragraphs: {
			'62BD683F': {
				role: 'instruction',
				why: "Set in OCP Instruction prompts, but in a third purple (#8064a2), not the template's instruction purple.",
			},
		},
		slots: {},
		headingTails: { '05FDA88F': PHARMACOGENETICS },
		titles: { '65316CC1': RACS },
		urls: {},
		links: { '460CD01C': [EVIQ_REFERRAL] },
		layouts: {
			'3ECA0079': OCP_LAYOUTS.types,
			'78FCD78B': OCP_LAYOUTS.audiences,
			'1085BB1C': OCP_LAYOUTS.resources,
			'55897CDB': OCP_LAYOUTS.pathway,
		},
	},
	principles: {
		paragraphs: {
			'336937E4': {
				role: 'band',
				why: '"Key actions for enabling navigation" is the box\'s title band, set in Normal rather than White bold header.',
			},
			...Object.fromEntries(
				['56D91F08', '22C14E70', '7F944C2F', '0F29F671', '1ADBB49F', '1621704A'].map((id) => [
					id,
					{
						role: 'header' as const,
						why: 'A header cell of a real table, set in Table text or Body rather than Table col head.',
					},
				]),
			),
			...Object.fromEntries(
				['76FACE58', '0BEEAA2D', '26BFDE88', '36ACE60E'].map((id) => [
					id,
					{
						role: 'instruction' as const,
						why: '"<Additional information boxes linked from points above>" is Cancer Australia\'s note on the digital layout, not text for readers.',
					},
				]),
			),
			...Object.fromEntries(
				[
					'4574D798',
					'1115DB80',
					'0243EA05',
					'293504B4',
					'38FF34E7',
					'79D97B30',
					'6938575A',
					'3124823C',
				].map((id) => [
					id,
					{
						role: 'instruction' as const,
						why: '"<Links to population-specific considerations … from Population-based OCP developers>" notes links to come, which layering provides; not text for readers.',
					},
				]),
			),
			'270C8DD0': {
				role: 'instruction',
				why: '"<Links to other population-based OCPs to be added as published>" is a note of links to come, not text for readers.',
			},
		},
		slots: {},
		headingTails: {},
		titles: {},
		urls: {
			'6DAF14E1': {
				url: 'https://www.safetyandquality.gov.au/sites/default/files/resources/attachments/National-Safety-and-Quality-Health-Service-Standards-User-Guide-for-Aboriginal-and-Torres-Strait-Islander-Health.pdf',
				why: 'The address is typed, not linked, without its scheme and with spaces where it wrapped ("gov. au", "User- Guide"). Checked live 2026-11-05: the typed …/files/migrated/… address redirects to this one, which serves the same PDF and is the address Cancer Australia links for the same guide elsewhere in the Principles.',
			},
		},
		links: {
			'05C3BB8E': [
				{
					from: 'https://canceraustralia.sharepoint.com/:w:/r/sites/OCPFramework/Shared%20Documents/OCPs/OCP%20PROJECTS/OCP%20Template%20and%20Toolkit%20update/Template%20review/Templates%20at%2006%20Oct%202026/For%20NCEG%20review%20Oct%202026/DRAFT_Principles%20for%20Optimal%20Cancer%20Care%20for%20NCEG%20review%20021026.docx?d=we2255bcbaaf94519b61f2331b8dea8f3&csf=1&web=1&e=7vdgau',
					to: publishedHref(templateByKey('principles').coreSlug),
					why: "The paragraph, in the Principles' own introduction, links to Cancer Australia's internal SharePoint copy of this draft; the CMS publishes the Principles itself.",
				},
			],
		},
		layouts: {
			'113CC557': diagram(
				"The Principles overview: each Principle's row, its meaning and key elements spanning rows.",
			),
			'458ACBC1': diagram(
				'"Elements of communication": pathway steps beside the skills that span them.',
			),
			...Object.fromEntries(
				[
					'4E5B3F77',
					'4DE11A2F',
					'772099D5',
					'6F3CF8DC',
					'14897381',
					'22D9E976',
					'469221EA',
					'59C5ABDF',
				].map((id) => [
					id,
					tiles(
						"A Principle's population-specific considerations: one tile per population, side by side.",
					),
				]),
			),
			'7216F9E5': tiles('"Priority populations": two populations side by side, row by row.'),
			'1F29CED5': tiles(
				'"Sources of navigation support": People, Information, Tools and resources side by side.',
			),
		},
	},
}
