/**
 * Where the Principles gather the population pathways' considerations (P-4; decisions 50,
 * 63): each principle, the template note that marks where its panel goes ("<Links to
 * population-specific considerations for … from Population-based OCP developers>", an
 * instruction in the October Principles draft), and the population template's section for
 * that principle, by its stable key, which every population pathway's own section carries.
 * At read time the note stands as a panel: each published population pathway's
 * considerations for the principle, with a link. Reviewed and committed, as a section map
 * is: the keys and note ids are the seeds' own, from the Word files' ids.
 *
 * One note in the October draft names the wrong principle: under Navigation and care
 * coordination it reads "considerations for supportive care". Its panel is Navigation's, the
 * principle it stands in; Supportive care has its own note and panel (DECISIONS, milestone 3).
 */

export interface PrinciplePanel {
	/** The principle, as the Principles title it. */
	principle: string
	/** The Principles note the panel stands in place of. */
	note: string
	/** The population template's section for the principle, by its stable key. */
	population: string
}

export const PRINCIPLE_PANELS: readonly PrinciplePanel[] = [
	{
		principle: 'Person-centred care',
		note: 'note_33a01080556d5c2aa925c109c6a3718c',
		population: 'acb9fb56-c6c6-5b4f-bc52-2154f0821757',
	},
	{
		principle: 'Equity',
		note: 'note_77f5f15ec16557bfa73b1904f2698e8c',
		population: '443007c0-1acb-505b-8358-333619d371df',
	},
	{
		principle: 'Safe and quality care',
		note: 'note_2c45fb536220540fb4c2d87e7d932427',
		population: 'e2595c40-55aa-5d38-ae54-ff714ff5b755',
	},
	{
		principle: 'Multidisciplinary care',
		note: 'note_d2220199692654049b6aa275f3635fff',
		population: '3fb09859-11a2-5fc8-aa7d-b7a901a1a428',
	},
	{
		principle: 'Supportive care',
		note: 'note_f51023ad71bf54088161d12141794ad0',
		population: '5cfd2452-58b2-5602-bc3e-fe845e0b7340',
	},
	{
		principle: 'Navigation and care coordination',
		note: 'note_44c3b6c490c759b8b0582320aaa7c894',
		population: '81d9ff1b-3cbc-51ac-b22e-6669e85a20e7',
	},
	{
		principle: 'Communication',
		note: 'note_618e4bf0bf5f53efb467cb25178e8bef',
		population: '27bf425b-f60f-5e74-9b25-0d4bbb84bc3e',
	},
	{
		principle: 'Research and clinical trials',
		note: 'note_4ec87c611b0d5c0eb8231d5fdd1e3073',
		population: 'c6ce1839-0085-599a-91b7-2e5926b41e63',
	},
]
