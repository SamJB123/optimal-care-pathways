/**
 * The import corrections for Cancer Australia's October 2026 Word files (decision 176 and
 * its addendum). What Word's metadata does not carry, or carries wrongly, and that no rule
 * may guess: each is decided one by one, by Word's own paragraph id, and the import applies
 * it to the template and to every redraft written in it (a redraft keeps the template's
 * paragraph ids).
 *
 * The list is both the correction and its record: every entry is a template issue for
 * Cancer Australia. When a later issue's Word file is right (the right style, a highlight
 * instead of shading, a nested list level, a working address), its entry goes. An entry names
 * its paragraph, never a page or a position, so it cannot drift onto another paragraph.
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
	/** List items that belong under a check item, by the check item's paragraph id: the
	 *  items' paragraph ids, in order. Word has them as items of the same list at the same
	 *  level, indented by hand (`w:ind`), so its numbering does not nest them. The import
	 *  refuses a file where they no longer follow the check item. */
	nested: Readonly<Record<string, { items: readonly string[]; why: string }>>
	/** Obvious printed slips the import normalises (decision 45), by paragraph id: spaces
	 *  typed at the edge of a heading or a title (trimmed), two citations printed with
	 *  nothing between them (printed as a run, "49,50"). */
	slips: Readonly<Record<string, Slip>>
}

export type Slip = 'edge spaces' | 'citations run together'

export const NO_LEFTOVERS: Leftovers = {
	paragraphs: {},
	slots: {},
	headingTails: {},
	titles: {},
	urls: {},
	links: {},
	layouts: {},
	nested: {},
	slips: {},
}

/** Paragraphs whose heading or title has spaces typed at its edge. */
const edgeSpaces = (ids: readonly string[]): Record<string, Slip> =>
	Object.fromEntries(ids.map((id) => [id, 'edge spaces' as const]))

const HAND_INDENTED =
	'The items under the check item are bullets indented by hand, not a nested level of its list: Word does not nest them.'
const nest = (items: string[]) => ({ items, why: HAND_INDENTED })

/** The COG-IMPACT entry's title links to a COSA page that no longer exists; its typed
 *  address is the tool's own page. */
const COG_IMPACT = {
	from: 'https://www.cosa.org.au/advocacy/endorsed-publications/the-mascc-cog-impact/',
	to: 'https://mascc.org/resources/assessment-tools/mascc-unmet-needs-assessment-of-cancer-related-cognitive-impairment-impact-mascc-cog-impact/',
	why: 'Checked live 2026-11-05: the linked COSA address is 404; the typed MASCC address serves "MASCC Unmet Needs Assessment of Cancer-Related Cognitive Impairment Impact (MASCC COG-IMPACT)", which notes the COSA endorsement.',
}

/** The VCCC survivorship course's title links to an eviQ Education address. */
const VCCC_SURVIVORSHIP = {
	from: 'https://education.eviq.org.au/courses/cancer-survivorship',
	to: 'https://vcccalliancelearn.org.au/cancer-survivorship',
	why: 'Checked live 2026-11-05: the linked eviQ Education address is 404 ("Page Not Found"); the typed address serves "Cancer Survivorship | VCCC Alliance Centre for Cancer Education", the entry\'s course.',
}

/** A resource entry set in an instruction style. */
const RESOURCE_IN_INSTRUCTION_STYLE = {
	role: 'content' as const,
	why: '"eviQ Haematology Protocols" is a resource entry set in OCP Instruction prompts, its title in link blue and none of it in the instruction colour: content, not an instruction.',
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
			'4F2E96CE': RESOURCE_IN_INSTRUCTION_STYLE,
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
		links: {
			'3C10FD13': [EVIQ_REFERRAL],
			'6C5AC24A': [COG_IMPACT],
			'24BE8172': [VCCC_SURVIVORSHIP],
		},
		layouts: {
			'17330A29': OCP_LAYOUTS.types,
			'3E36FC91': OCP_LAYOUTS.audiences,
			'5E7C1BB2': OCP_LAYOUTS.resources,
			'7D4B227B': OCP_LAYOUTS.pathway,
		},
		nested: {
			// Screen for practical barriers to attending specialist appointments …
			'7F089CCE': nest(['0874911C', '56094202', '7AEFA5D3', '56B99ADE', '2977235F']),
			// Provide a written treatment care plan that includes:
			'4A0DAE55': nest(['09E5D03E', '50729A70', '579B9234', '0644B4BA']),
			// Two-way communication should cover: (treatment)
			'2F2D5523': nest([
				'7927FD72',
				'0E330789',
				'56B4D5D4',
				'727C15A8',
				'1D57C099',
				'4A847D15',
				'57BF5DC1',
			]),
			// Recommendations for ongoing wellbeing and to reduce risk of recurrence …
			'6FC26129': nest(['0F16427B', '64012167', '1A6B5984', '2355E26A']),
			// Two-way communication should cover: (after treatment)
			'13501185': nest([
				'01BCDE75',
				'45AED864',
				'5FB03C69',
				'070A6EF3',
				'364F1BD9',
				'13EC16D2',
				'33A3B712',
				'63343899',
			]),
		},
		slips: {
			'46A68ABD': 'citations run together',
			...edgeSpaces([
				'7888F9AB',
				'5A45E7CD',
				'60E31CBB',
				'2434AB90',
				'0B8ED465',
				'5119A585',
				'46457193',
				'449DE13E',
				'4B3E3B66',
				'4D37106B',
				'1A172BF9',
				'11DF741C',
				'0BCAA8F3',
				'6BFA6F49',
				'0248B0BE',
				'7BBF8D6F',
				'7A16F11E',
				'3CB9E08E',
				'4D20DBA1',
				'6973F5B4',
				'21B49BC9',
				'25F9F650',
				'08A7449B',
				'45C3B534',
				'7F275949',
			]),
		},
	},
	'population-template': {
		paragraphs: {
			'62BD683F': {
				role: 'instruction',
				why: "Set in OCP Instruction prompts, but in a third purple (#8064a2), not the template's instruction purple.",
			},
			'4B9AB7C0': RESOURCE_IN_INSTRUCTION_STYLE,
		},
		slots: {},
		headingTails: { '05FDA88F': PHARMACOGENETICS },
		titles: { '65316CC1': RACS },
		urls: {},
		links: {
			'460CD01C': [EVIQ_REFERRAL],
			'16820AC0': [COG_IMPACT],
			'72D497C4': [VCCC_SURVIVORSHIP],
		},
		layouts: {
			'3ECA0079': OCP_LAYOUTS.types,
			'78FCD78B': OCP_LAYOUTS.audiences,
			'1085BB1C': OCP_LAYOUTS.resources,
			'55897CDB': OCP_LAYOUTS.pathway,
		},
		nested: {
			// Screen for practical barriers to attending specialist appointments …
			'496897C6': nest(['4C9373F3', '4FD41621', '1661DC90', '43573B5B', '048CF0FF']),
			// Provide a written treatment care plan that includes:
			'1DFFDA71': nest(['7B6BD2F3', '7288B36E', '0158663F', '375725ED']),
			// Two-way communication should cover: (treatment)
			'381CD29C': nest([
				'44C882B6',
				'5B4B6A5D',
				'773C615A',
				'626FA54A',
				'702501CA',
				'56C29087',
				'61ABDA42',
			]),
			// Recommendations for ongoing wellbeing and to reduce risk of recurrence …
			'6D3C52CA': nest(['3E41137B', '61953883', '34A5E9D5', '5C086DF7']),
			// Two-way communication should cover: (after treatment)
			'4909E063': nest([
				'1AF21B45',
				'550CEFB8',
				'6C5554E3',
				'20A669A6',
				'2B2FCF69',
				'6434BB45',
				'560134E2',
				'4C7F3832',
			]),
		},
		slips: {
			'1B697627': 'citations run together',
			...edgeSpaces([
				'160FB930',
				'5A45E7CD',
				'335EC549',
				'6D84BCCA',
				'78377D4D',
				'32BF1CE2',
				'7145D86B',
				'43576A54',
				'287511E5',
				'449DE13E',
				'2C62F677',
				'4D37106B',
				'3BB3EBE3',
				'53509B6E',
				'0F50381B',
				'3778AE54',
				'62AD1CF0',
				'18323FC2',
				'684F891D',
				'773FAFE2',
				'58107EDE',
				'5745ABA8',
				'32E19B45',
				'21F14F61',
				'781B11AC',
				'1D8A3D4F',
			]),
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
			'18BE9C87': [COG_IMPACT],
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
		nested: {
			// Ask what is important to the person, their families and carers …
			'5A1BD002': nest(['7807C3C0', '5CED9396']),
			// Provide timely and accessible information to enable informed choices …
			'3D335F2D': nest(['76D715F0', '34719B2A', '055A6138', '77505557']),
			// Ask people about how they like to communicate, including:
			'6379A33D': nest(['4C784C14', '3E0B6AD7', '570E9032', '64BEC30D', '4921BC35', '566C05AB']),
		},
		slips: edgeSpaces(['585A714F', '006204B6', '02E6DC4B', '19B9693A']),
	},
	// The quick reference guides (Q-1): spaces typed at the end of a heading.
	'qrg-cancer-template': {
		...NO_LEFTOVERS,
		slips: edgeSpaces(['4EB68F1F', '1F67F557', '606C4A8F', '49955FC6', '1511F0FE']),
	},
	'qrg-population-template': {
		...NO_LEFTOVERS,
		slips: edgeSpaces(['25999960', '2F1CD193', '51DBFBE0', '3BE0EB82', '317DBA43', '568E224B']),
	},
}
