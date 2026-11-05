/**
 * The published editions' citations their reference lists cannot answer alone (V-8, decision
 * 184): an author and year two entries share, the print having lettered neither, or a year
 * the list letters ("2015a", "2015b") that the print cites without its letter (V-7). Each is
 * decided here, by the words it follows in the print and the list entry it means, with the
 * reason read from what the sentence says. Nothing is guessed: a citation one of these does
 * not decide stays as printed and the ledger says why, and an entry that no longer fits its
 * print stops the import, so a changed reading is decided again by a person.
 */

export interface CitationDecision {
	/** The pathway, by its slug ('older-people-with-cancer'). */
	pathway: string
	/** The citation as printed: one part of its parenthesis. */
	cited: string
	/** The words the print sets just before the citation's parenthesis. */
	follows: string
	/** The words the list entry it means opens with. */
	reference: string
	why: string
}

export const LEGACY_CITATIONS: readonly CitationDecision[] = [
	{
		pathway: 'older-people-with-cancer',
		cited: 'Hayes et al. 2019',
		follows: 'lower rates of systemic therapy for cancer',
		reference: 'Hayes L, Forrest L',
		why: 'The sentence is about older people receiving less treatment: Hayes L et al. 2019, “Age-related inequalities in colon cancer treatment persist over time”. The list’s other Hayes 2019 is the ESSA statement on exercise.',
	},
	{
		pathway: 'older-people-with-cancer',
		cited: 'Hayes et al. 2019',
		follows: 'increase levels of exercise and prevent further functional decline',
		reference: 'Hayes SC, Newton RU',
		why: 'Exercise to prevent functional decline: Hayes SC et al. 2019, the Exercise and Sports Science Australia position statement on exercise medicine in cancer management.',
	},
	{
		pathway: 'older-people-with-cancer',
		cited: 'Hayes et al. 2019',
		follows: 'optimising mobility and bone health',
		reference: 'Hayes SC, Newton RU',
		why: 'Exercise, mobility and bone health, cited beside COSA’s exercise statement: Hayes SC et al. 2019, the ESSA position statement on exercise medicine in cancer management.',
	},
	{
		pathway: 'aboriginal-and-torres-strait-islander-people-with-cancer',
		cited: 'AIHW 2024',
		follows: 'the National Bowel Cancer Screening Program',
		reference:
			'Australian Institute of Health and Welfare (AIHW) 2024, Aboriginal and Torres Strait',
		why: 'Participation in the screening programs: the AIHW’s 2024 Aboriginal and Torres Strait Islander Health Performance Framework summary report. The list’s other AIHW entry with 2024 in it is an undated fact sheet on asking about origin, “viewed 15 May 2024”.',
	},
	// V-7: every pathway's repeated author–year keys, checked across all 33 ledgers
	// (2026-11-06): these two were the only citations of one left undecided.
	{
		pathway: 'breast-cancer',
		cited: 'Cancer Australia 2015',
		follows: 'understanding the social determinants and cultural determinants of health',
		reference: 'Cancer Australia 2015b',
		why: 'The sentence is in the section on Aboriginal and Torres Strait Islander people, on the social and cultural determinants of health: Cancer Australia 2015b, the National Aboriginal and Torres Strait Islander cancer framework. The list’s 2015a is the position statement on early detection of breast cancer.',
	},
	{
		pathway: 'hodgkin-and-diffuse-large-b-cell-lymphoma',
		cited: 'Cancer Australia 2015',
		follows: 'understanding the social determinants and cultural determinants of health',
		reference: 'Cancer Australia 2015a',
		why: 'The sentence is in the section on Aboriginal and Torres Strait Islander people, on the social and cultural determinants of health: Cancer Australia 2015a, the National Aboriginal and Torres Strait Islander cancer framework. The list’s 2015b is the children’s cancer statistics.',
	},
]
