/**
 * The import corrections for each redraft under way in Word (I-1, I-2), by pathway slug: what
 * the redraft's own Word file carries wrongly or not at all, decided one by one by Word's own
 * paragraph and comment ids. The template's corrections (template/extract/leftovers.ts) apply
 * to a redraft as well; these are the redraft's own. Nothing here is a rule: an entry names
 * its paragraph or comment, never a position.
 *
 * Each entry is both the correction and its record, for the redraft's authors.
 */

import { readOptionsFor } from '#/template/extract/leftovers.ts'

/**
 * What an uncoloured comment is, where its words are not a published-edition reference's
 * (decision 183 as amended: the legends say "References in comments: references for added /
 * changed text"). Every comment stays a comment as well.
 */
export type CommentReading =
	/** It names references of the published edition: each by its citation as printed. */
	| { cites: readonly string[]; why: string }
	/** A reference the published edition does not have: added to the pathway's list, as
	 *  the comment gives it, its PDF line breaks undone. */
	| { adds: { citation: string; url: string | null }; why: string }
	/** A working note, not a reference. */
	| { note: true }

export interface RedraftCorrections {
	/** A redraft heading paragraph that stands for a template section whose heading
	 *  paragraph the redraft replaced: the template heading's paragraph id. */
	sections: Readonly<Record<string, { core: string; why: string }>>
	/** Heading paragraphs, by id, whose text after a line break is body text typed into the
	 *  heading (as the template's `headingTails`). */
	headingTails: Readonly<Record<string, string>>
	/** Uncoloured top-level comments whose words are not a published reference's, by Word
	 *  comment id. The import refuses a redraft with one not listed here. */
	comments: Readonly<Record<string, CommentReading>>
}

export const NO_REDRAFT_CORRECTIONS: RedraftCorrections = {
	sections: {},
	headingTails: {},
	comments: {},
}

const PHARMACOGENETICS =
	'The redraft retyped the 3.2.3 Pharmacogenetics heading paragraph (a new paragraph id) with the body text the template typed after a line break inside it, as the template does (05FDA88F).'

const NOTE = { note: true } as const

const CCA_GUIDELINES_2019 =
	'Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019, Clinical practice guidelines for the prevention, early detection and management of colorectal cancer, Cancer Council Australia, Sydney, viewed 9 December 2019, <https://wiki.cancer.org.au/australia/Guidelines:Colorectal_cancer>.'
const CCA_GUIDELINES_UPDATED = {
	adds: {
		citation:
			'Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019, Clinical practice guidelines for the prevention, early detection and management of colorectal cancer, Cancer Council Australia, Sydney, viewed 9 December 2019, <https://wiki.cancer.org.au/australia/Guidelines:Colorectal_cancer> Updated 2023.',
		url: 'https://wiki.cancer.org.au/australia/Guidelines:Colorectal_cancer',
	},
	why: 'The published edition\'s reference with "Updated 2023" added: the guidelines as updated, which the redraft cites as 2023.',
}

export const REDRAFT_CORRECTIONS: Readonly<Record<string, RedraftCorrections>> = {
	'colorectal-cancer': {
		sections: {},
		headingTails: {},
		comments: {
			'74': CCA_GUIDELINES_UPDATED,
			'77': CCA_GUIDELINES_UPDATED,
			'78': CCA_GUIDELINES_UPDATED,
			'97': {
				adds: {
					citation:
						'Scottish Government 2025, Scottish referral guidelines for suspected cancer 2025, viewed 11 August 2026, <https://www.gov.scot/binaries/content/documents/govscot/publications/advice-and-guidance/2025/08/scottish-referral-guidelines-suspected-cancer-2025/documents/scottish-referral-guidelines-suspected-cancer-2025/scottish-referral-guidelines-suspected-cancer-2025/govscot%3Adocument/scottish-referral-guidelines-suspected-cancer-2025.pdf>.',
					url: 'https://www.gov.scot/binaries/content/documents/govscot/publications/advice-and-guidance/2025/08/scottish-referral-guidelines-suspected-cancer-2025/documents/scottish-referral-guidelines-suspected-cancer-2025/scottish-referral-guidelines-suspected-cancer-2025/govscot%3Adocument/scottish-referral-guidelines-suspected-cancer-2025.pdf',
				},
				why: 'Not in the published edition. The address lost hyphens where the PDF wrapped it ("suspectedcancer", "referralguidelines"); restored and checked live 2026-11-05 (it serves the PDF). Its reply: "This reference applies throughout this chapter".',
			},
			'99': {
				adds: {
					citation:
						'Australian Institute of Health and Welfare 2018c, National Bowel Cancer Screening Program: monitoring report 2018, Cat. no. CAN 112, AIHW, Canberra, viewed 10 August 2026, <https://www.aihw.gov.au/getmedia/df120b1a-1bda-49c1-8611-17a7256e61d0/aihw-can-12.pdf.aspx?inline=true>.',
					url: 'https://www.aihw.gov.au/getmedia/df120b1a-1bda-49c1-8611-17a7256e61d0/aihw-can-12.pdf.aspx?inline=true',
				},
				why: 'Not in the published edition, whose AIHW 2018c is another report (CAN 109). The address as the comment gives it was checked live 2026-11-05: it serves the report.',
			},
			'102': {
				adds: {
					citation:
						'Ball AJ, et al. 2022, ‘Fecal immunochemical testing in patients with low-risk symptoms of colorectal cancer: a diagnostic accuracy study’, Journal of the National Comprehensive Cancer Network, vol. 20, no. 9, pp. 989–996.',
					url: null,
				},
				why: 'Not in the published edition.',
			},
			'103': {
				adds: {
					citation:
						'Mowat C, et al. 2021, ‘Faecal haemoglobin concentration thresholds for reassurance and urgent investigation for colorectal cancer based on a faecal immunochemical test in symptomatic patients in primary care’, Annals of Clinical Biochemistry, vol. 58, no. 3, pp. 211–219.',
					url: null,
				},
				why: 'Not in the published edition.',
			},
			'104': {
				adds: {
					citation:
						'Pin-Vieito N, et al. 2021, ‘Optimal diagnostic accuracy of quantitative faecal immunochemical test positivity thresholds for colorectal cancer detection in primary health care: a community-based cohort study’, United European Gastroenterology Journal, vol. 9, no. 2, pp. 256–267.',
					url: null,
				},
				why: 'Not in the published edition. "communitybased" in the comment lost its hyphen where the PDF wrapped it.',
			},
			'148': {
				cites: [
					CCA_GUIDELINES_2019,
					'El-Shami K, Oeffinger KC, Erb NL, Willis A, Bretsch JK, Pratt-Chapman ML, et al. 2015, ‘American Cancer Society colorectal cancer survivorship care guidelines’, CA: A Cancer Journal for Clinicians, vol. 65, pp. 427–455.',
				],
				why: 'The comment names two published references by author and year: "Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019; El-Shami et al. 2015".',
			},
			'130': NOTE, // "See MD Table - there was an agreement to update this core text slightly"
			'208': NOTE, // "Add to glossary"
			'209': NOTE, // "Add to glossary"
		},
	},
	'older-people-with-cancer': {
		sections: { '45A00B2E': { core: '05FDA88F', why: PHARMACOGENETICS } },
		headingTails: { '45A00B2E': PHARMACOGENETICS },
		comments: {
			'209': {
				cites: [
					'Li D, Sun C-L, Kim H, Soto-Perez-de-Celis E et al. 2021, ‘Geriatric assessment–driven intervention (GAIN) on chemotherapy-related toxic effects in older adults with cancer: a randomized clinical trial’, JAMA Oncology, vol. 7, no. 11, e214158.',
				],
				why: "The comment's words stop after the title (the journal was not copied); the reference is the published edition's.",
			},
			'75': NOTE, // "Not sure which Hayes reference this is …"
			'99': NOTE, // "Note to add to glossary"
			'176': NOTE, // "Will add for new OCPs … Copilot generated - Data team to review and approve"
			'192': NOTE, // "New content from Copilot - for Data team review/approval"
			'220': NOTE, // "Not really older people specific but included in further considerations …"
			'243': NOTE, // "Copilot new text - for AE, OCP developer, clinical review"
			'249': NOTE,
			'271': NOTE,
			'288': NOTE,
			'292': NOTE,
			'296': NOTE,
			'307': NOTE,
			'358': NOTE,
			'361': NOTE, // "Need link if including"
			'431': NOTE, // "Consider adding ‘Advance care planning’ link from OCP - pg 38" (done)
		},
	},
}

export const redraftCorrections = (slug: string): RedraftCorrections =>
	REDRAFT_CORRECTIONS[slug] ?? NO_REDRAFT_CORRECTIONS

/** What the reader needs to read a redraft: its template's corrections and its own. */
export function redraftReadOptions(
	templateKey: string,
	slug: string,
): { headingTails: ReadonlySet<string> } {
	return {
		headingTails: new Set([
			...readOptionsFor(templateKey).headingTails,
			...Object.keys(redraftCorrections(slug).headingTails),
		]),
	}
}
