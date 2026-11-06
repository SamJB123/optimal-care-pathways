/**
 * The import corrections for each redraft under way in Word (I-1, I-2), by pathway slug: what
 * the redraft's own Word file carries wrongly or not at all, decided one by one by Word's own
 * paragraph and comment ids. The template's corrections (template/extract/leftovers.ts) apply
 * to a redraft as well; these are the redraft's own. Nothing here is a rule: an entry names
 * its paragraph or comment, never a position.
 *
 * Each entry is both the correction and its record, for the redraft's authors.
 */

import { readOptionsFor, type Slip } from '#/template/extract/leftovers.ts'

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
	/** Author-date names in the redraft's text that no comment gives a reference for, by the
	 *  name as typed (decision 185): the reference decided here. The import refuses a name
	 *  it cannot resolve. */
	names: Readonly<Record<string, Exclude<CommentReading, { note: true }>>>
	/** Lettered lists that are a table's own references (V-4), by the Word paragraph id of
	 *  the list's first item: each item, lettered by Word's numbering, becomes a reference of
	 *  the pathway's; each raised letter in the same section, a citation of it; the list
	 *  leaves the text, the References list holding it. */
	letteredReferences: Readonly<Record<string, string>>
	/** Pictures the redraft embeds of its own (I-3), by the Word media file it embeds them
	 *  as: the figure that stands for each — the original a snip was pasted in place of —
	 *  served as the pathway's own, with where it was drawn from. The import refuses a picture
	 *  of the redraft's own this does not name. */
	figures: Readonly<Record<string, { src: string; alt: string; from: string; why: string }>>
	/** The redraft's own printed slips the import normalises (decision 45), by paragraph id,
	 *  as the template's are (leftovers.ts `slips`): spaces typed at the edge of a title. */
	slips: Readonly<Record<string, Slip>>
	/** Comments that ask for a review of what they are anchored to (V-1, decision 191), by
	 *  Word comment id: the review states the block takes. The import refuses an entry whose
	 *  comment is gone or anchors to no block. */
	reviews: Readonly<Record<string, readonly ('developer' | 'clinical' | 'data')[]>>
	/** Sentences the redraft writes where a slot has nothing yet, meaning "to come at the next
	 *  review" (V-2, decision 193), by paragraph id: the slot is deferred with the sentence,
	 *  word for word, as its reason, and the sentence leaves the text. */
	deferred: Readonly<Record<string, string>>
}

export const NO_REDRAFT_CORRECTIONS: RedraftCorrections = {
	sections: {},
	headingTails: {},
	comments: {},
	names: {},
	letteredReferences: {},
	figures: {},
	slips: {},
	reviews: {},
	deferred: {},
}

/** "Copilot new text - for AE, OCP developer, clinical review" (older people, eight threads). */
const DEVELOPER_AND_CLINICAL = ['developer', 'clinical'] as const
const DATA_TEAM = ['data'] as const
const DEVELOPER = ['developer'] as const

const PHARMACOGENETICS =
	'The redraft retyped the 3.2.3 Pharmacogenetics heading paragraph (a new paragraph id) with the body text the template typed after a line break inside it, as the template does (05FDA88F).'

const NOTE = { note: true } as const

const CCA_GUIDELINES_2019 =
	'Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019, Clinical practice guidelines for the prevention, early detection and management of colorectal cancer, Cancer Council Australia, Sydney, viewed 9 December 2019, <https://wiki.cancer.org.au/australia/Guidelines:Colorectal_cancer>.'
const EL_SHAMI_2015 =
	'El-Shami K, Oeffinger KC, Erb NL, Willis A, Bretsch JK, Pratt-Chapman ML, et al. 2015, ‘American Cancer Society colorectal cancer survivorship care guidelines’, CA: A Cancer Journal for Clinicians, vol. 65, pp. 427–455.'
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
			// Comments 97, 99, 102, 103 and 104 gave references the edition of June 2021 lacked;
			// the edition as amended in June 2026 lists all five, so their words are its own.
			'148': {
				cites: [CCA_GUIDELINES_2019, EL_SHAMI_2015],
				why: 'The comment names two published references by author and year: "Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019; El-Shami et al. 2015".',
			},
			'130': NOTE, // "See MD Table - there was an agreement to update this core text slightly"
			'208': NOTE, // "Add to glossary"
			'209': NOTE, // "Add to glossary"
		},
		// "… higher risk of psychological distress (Cancer Council Australia Colorectal Cancer
		// Guidelines Working Party 2019; El-Shami et al. 2015)": its three comments sit on
		// "distress", just before it, not on the names. Comment 148's words are these two names
		// in this order; 146 and 147 give their full references.
		names: {
			'Cancer Council Australia Colorectal Cancer Guidelines Working Party 2019': {
				cites: [CCA_GUIDELINES_2019],
				why: 'Comments 146 and 148 on "distress", just before the citation.',
			},
			'El-Shami et al. 2015': {
				cites: [EL_SHAMI_2015],
				why: 'Comments 147 (the reply to 146) and 148 on "distress", just before the citation.',
			},
		},
		letteredReferences: {},
		figures: {
			// 2.2's iFOBT panel: the triage flowchart, pasted as a screenshot.
			'word/media/image39.png': {
				src: '/redraft-figures/colorectal-cancer/ifobt-triage.png',
				alt: 'Of 1000 patients with moderate-risk symptoms who have an iFOBT: after a negative iFOBT, roughly 2–3 patients (0.2–0.3%) will have bowel cancer; after a positive iFOBT, roughly 80–100 patients (8–10%) will have bowel cancer.',
				from: 'colorectal-cancer-2nd-edition_migration copy.pdf (background_material/20261105/colorectal_cancer_update), page 33, its drawing at x 190–502 pt, y 410–503 pt, rendered at three times (216 dpi)',
				why: 'Comment 105 on the picture: "Snip only from OCP PDF - will need original". The PDF draws the flowchart as vectors, so the original is the drawing itself: rendered from it, it replaces the screenshot.',
			},
		},
		slips: {},
		reviews: {},
		// Thirteen slots the drafters left for the next review, each saying so (decision 193).
		deferred: {
			'039D1654': 'No content available – to be included at future review and update.',
			'547F39A3': 'No content available – to be included at future review and update.',
			'6B3217D1': 'No content available – to be included at future review and update.',
			'6B182172': 'No content available – to be included at future review and update.',
			'05D89F2F': 'No content available – to be include at future review and update.',
			'65A71661': 'No content available – to be included at future review and update.',
			'372EAE10': 'No content available – to be included at future review and update',
			'6AD28D2D': 'No content available – to be included at future review and update',
			'4DB3BFE3': 'No content available – to be included at future review and update',
			'7D1C491F': 'No content available – to be included at future review and update.',
			'0EEEE864': 'No content available – to be included at future review and update.',
			'116F23B4': 'No content available – to be included at future review and update',
			'3BADA0DD': 'No content available – to be included at future review and update',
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
		names: {
			// "lower rates of systemic therapy for cancer (Hayes et al. 2019; Logan et al. 2022)"
			'Hayes et al. 2019': {
				cites: [
					'Hayes L, Forrest L, Adams J, Hidajat M et al. 2019, ‘Age-related inequalities in colon cancer treatment persist over time: a population-based analysis’, Journal of Epidemiology and Community Health, vol. 73, no. 1, pp. 34–41.',
				],
				why: 'The published list has two Hayes et al. 2019. The sentence is about lower rates of treatment by age: Hayes L et al. is that study (age-related inequalities in colon cancer treatment); Hayes SC et al. is the exercise position statement, which the thread on comment 75 found says nothing of systemic therapy. The thread took Hayes L for unlisted; it is listed.',
			},
			// "frailty screening using a validated tool such as the G8 (Bellera et al. 2012; van
			// Walree et al. 2019)", twice
			'van Walree et al. 2019': {
				adds: {
					citation:
						'van Walree IC, Scheepers E, van Huis-Tanja L, Emmelot-Vonk MH et al. 2019, ‘A systematic review on the association of the G8 with geriatric assessment, prognosis and course of treatment in older patients with cancer’, Journal of Geriatric Oncology, vol. 10, no. 6, pp. 847–858.',
					url: 'https://doi.org/10.1016/j.jgo.2019.04.016',
				},
				why: 'No comment gives it and the published list has none. Of the two van Walree et al. 2019 papers on the G8 (both Journal of Geriatric Oncology 10(6), checked on PubMed 2026-11-06), the sentence cites the G8 as a validated tool beside its original evaluation (Bellera et al. 2012): the systematic review of its association with geriatric assessment and outcomes (PMID 31078444), not the development of a self-reported version (PMID 31477512).',
			},
		},
		letteredReferences: {
			// Appendix F's geriatric assessment table (Supportive care, under the population
			// considerations for the principles): 33 lettered references, a–gg.
			'7C30555F':
				'Comment 109 (for the digitisation team): "the appendix has a separate ref list for these … I’ve used a, b, c instead of 1,2,3 to avoid confusion with main template references (noting these will change in due course to author and date)". The table’s raised letters cite this list, each printing its letter as the drafters set it, the list staying where they put it (decision 187).',
		},
		figures: {},
		// "Deprescribing tools " (4.2): a bold resource title alone in its row, a space typed
		// at its end inside its own run.
		slips: { '6F065A28': 'edge spaces' },
		// The comments that ask for a review (decision 191), as each says it.
		reviews: {
			'243': DEVELOPER_AND_CLINICAL, // "Copilot new text - for AE, OCP developer, clinical review"
			'249': DEVELOPER_AND_CLINICAL,
			'271': DEVELOPER_AND_CLINICAL,
			'288': DEVELOPER_AND_CLINICAL,
			'292': DEVELOPER_AND_CLINICAL,
			'296': DEVELOPER_AND_CLINICAL,
			'307': DEVELOPER_AND_CLINICAL,
			'358': DEVELOPER_AND_CLINICAL,
			'176': DATA_TEAM, // "Copilot generated - Data team to review and approve"
			'178': DATA_TEAM, // "Need data team feedback and detail of references to include"
			'192': DATA_TEAM, // "New content from Copilot - for Data team review/approval"
			'194': DATA_TEAM, // "Need data team feedback and reference details"
			'76': DEVELOPER, // "To check with OCP developer"
			'319': DEVELOPER, // "Check with developers - not in reference list?"
			'328': DEVELOPER, // "Check with developers - not in reference list"
			'338': DEVELOPER, // "Flag for developers to check - this has been drawn from the content"
		},
		deferred: {},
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
