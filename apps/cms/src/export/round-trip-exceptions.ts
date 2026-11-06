/**
 * The round trip's exceptions (T-6): the differences between a template and the CMS's
 * export of it that an owner's decision makes on purpose, such as a link note resolved
 * (decision 178), a box of nothing but instructions gone with them (decision 177) or a
 * link no reader can open replaced (decision 176). Every other difference fails the round
 * trip.
 *
 * Each exception names one paragraph or row and one kind of difference exactly: the
 * template or pathway, the Word id the difference is reported under, the kind (as
 * export/fidelity.ts reports it), the decision that makes it and why. There are no rules
 * here: `each` only writes out, for every id it lists, an exception for every kind it lists,
 * and an exception that no longer names a difference fails the round trip as stale. An entry
 * rests only on a decision the owner named for the round trip (2026-11-05: 177, 178, 174,
 * 176's leftovers, 50, 63, 58, 59, 47, the contents and apparatus, 45), or for a pathway's
 * redraft, the correction lists (184) and a pathway publishing its own words (99). Nothing a
 * pathway's drafters wrote is excused: their words, citations, rows and formatting read back
 * as they set them (decision 187).
 */

import { LEFTOVERS } from '#/template/extract/leftovers.ts'
import type { DifferenceKind } from './fidelity.ts'

export interface RoundTripException {
	/** The template's key (templates.ts), or the pathway's slug for a migrated pathway's
	 *  Word redraft (ingest/redrafts.ts). */
	document: string
	/** The id the difference is reported under. */
	id: string
	kind: DifferenceKind
	/** The decision that makes the difference, by number ("174"). */
	decision: string
	why: string
}

/** An exception for each of `ids` (as the round trip reports them, comma-separated) and
 *  each of `kinds`: every pair names a difference there is. */
const each = (
	document: string,
	decision: string,
	why: string,
	kinds: readonly DifferenceKind[],
	ids: string,
): RoundTripException[] =>
	ids
		.split(',')
		.map((id) => id.trim())
		.flatMap((id) => kinds.map((kind) => ({ document, id, kind, decision, why })))

const LINK_NOTE =
	'A "<hyperlink…>" note resolved (decision 178): its words leave the sentence, and the words it names link where it resolved (a section by a cross-reference that prints its number and title as they stand, 174); a note in an entry’s description is the entry’s address, which its title carries.'
const APPARATUS =
	'The contents page and the template’s cover headings are apparatus, not live sections: the export writes the live sections, and a contents page is a view of the outline.'
const SNAPSHOT =
	'The snapshot of timeframes is a derived view of the document’s timeframe boxes (decisions 50, 169): the export prints the CMS’s derived table, not the template’s printed one.'
const STEPS =
	'The steps schematic is a designed component (decision 63), not the template’s figure: the export points to the online map.'
const GLOSSARY =
	'The Glossary is the CMS’s core content (decisions 171, 195): the October templates have none, so the export writes core’s agreed entries after the References heading, each “term – definition” as the editions print them.'
/** The Glossary's heading and its seven entries, by their places after the paragraph the
 *  export writes them after. */
const glossaryRows = (after: string) =>
	Array.from({ length: 8 }, (_, k) => `export ${after}+${k + 1}`).join(', ')
const DIAGRAMS =
	'The Principles’ side-by-side diagrams are columns (decision 58): the CMS keeps their words in columns, not the template’s grid of rows, spans and fills.'
const PEN_BOX =
	'A box that held nothing but instructions to developers leaves with them (decision 177): the notes print back where they stood, but the box, its pen row and its shading are no longer content.'
const LEFTOVER =
	'A leftover decided by Word id (decision 176, leftovers.ts): a link no reader can open replaced, or a heading’s tail read as the paragraph it is.'
const NO_SEPARATOR =
	'Two citations the template printed side by side with nothing between them ("4950"): the CMS prints a run of citations as the published page does ("49,50"), the slip normalised (decision 45).'
const EDGE_SPACES =
	'Spaces typed at the edge of a heading or a title: trimmed, the slip normalised (decision 45) and recorded in the correction list.'
const CORRECTED_LINK =
	'A link the correction list corrects (leftovers.ts; decisions 176, 184): an address no reader can open, or one that is dead where the typed address works.'
const INSTRUCTION =
	'A template instruction the redraft left in place ("<Optional> Add resources …"): a pathway publishes its own words, its template’s instructions stripped (decisions 29, 99), and the draft exports what it would publish.'
const GUIDE_SLOT =
	'The pathway’s own consumer guide (decision 178): its address is the pathway’s to supply, a slot publishing waits for; the note goes, the address it asks for being that slot.'
const REPLACED_FIGURE =
	'The figure snipped from the published PDF, replaced by its original (I-3; ingest/corrections.ts `figures`, decision 184): another picture, its own name and size.'
const HEADING_TAIL =
	'Body text typed into a heading after a line break, read as the paragraph it is (the correction list’s `headingTails`, decision 184): a paragraph of its own, in the body style.'

export const ROUND_TRIP_EXCEPTIONS: readonly RoundTripException[] = [
	// cancer-template
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'text'],
		'64E5DFC8, 29BBA697, 54164340',
	),
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'format: underline', 'text'],
		'22CE4C86, 1C999E08, 56324FB6, 660617F7, 23262466, 11A97AD0, 137C04E0, 03353FBE, 31140A4D, 712E8ADF, 49B0E838, 236CA313, 19B8E2B3, 64DDBBDA, 33C7AB9B, 0E0F339A, 0DBCD1B8, 3BB43DA1, 3473D443, 0CAD26A1, 1F8BF8F7, 1EDBD3C5, 575217CC, 05543E81, 56F8838A, 65D3553A, 79DA63EA, 76F69341, 3084B1E0, 504F840A, 620E8766, 35EC4B12, 158964C7, 5EDB55E7, 52EBE468, 6136220D, 74C53060, 4BDDC30B, 1576CA0E, 175689D8, 093229EB, 20A526FB, 79AF594E, 67355774, 04F43149, 23C32DF1, 27136A8E, 43DAA3DA, 5E0E3261, 099CFCC4, 4F445234, 68288D7F, 36E8C729, 627DFF57, 002EBF45, 3ABCA918, 77420BE4, 72AFBE4E, 6F5C75CE, 414B3099, 605F5FC5, 310C8870, 6D325D6A, 46384B3D, 45BB4EA7, 39F3D9B8, 0570BB2A, 3CE7EC4E, 3B9A8062, 16A94452, 5823FB0E, 16AD71A7, 52CBF0A6, 660E356C, 4E792162, 2607B0D4, 3060F867, 7B5E8C45, 51939283, 7F09A5F1, 76378A0A, 4BB7A641',
	),
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		[
			'format: character style',
			'format: colour',
			'format: italic',
			'format: link',
			'format: underline',
			'text',
		],
		'1F0B0074, 61FF9101, 3FF55EE7, 69173028, 25F5BCEC, 1C60CD9C, 57DF7454',
	),
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		['text'],
		'373F683F, 7F3C5DA5, 38A65BDA, 7E6F8053, 1DC96167, 1EC247DE, 5EC26F2E, 5A58EDD0, 3628FB44, 5D9AE87F, 5B8FBA5B, 2BF935D8, 25773206, 433B7AA8, 0850AEFD, 6C5AC24A, 2BA1BC81, 35C17742, 23AEAD93, 3090D380, 2DEE565F, 24BE8172, 1F05278E, 2D38FEC8, 1BD7329E',
	),
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline', 'text'],
		'5B724D46, 3BD734F5, 52C1F4F5, 4ADCA17B, 63C111CA, 6D9C3FEF, 799CA9D8, 1B797A42, 13B43E60, 2E5B89F6, 2FBF7B02, 59BAC05C, 500EAEF5, 1AB831DD, 5C8E1CDC, 5220B333, 64B23AA9, 47313F1C, 3BB8264E, 2BB75743, 6A717E2C, 6E52A13B, 56E8AFCA, 6C715D57, 0B209B42, 43524475, 4F2E96CE, 737C0791, 79BF6286, 1544E871, 08106F2A, 0955B9B7, 139AFD29, 520CE4B7, 053499A8, 676F7063, 39378139, 1C3F8841, 011478E9, 6102A96B, 234FEE68, 4941FE92, 014FB8BC, 2CC57595, 640F2B71, 3D82AC03, 35A331A1, 3951DB79, 63A57FB0, 69E1791F, 45DE2EF2, 7E2CE876, 44C127D3, 67FE7EBC, 208B9091, 4F525FDA, 32039BC8, 674BDDE5, 2B4671CC, 61A74228, 2432AB20, 731933EF, 3D93E081, 62D0F96E, 781A00F2, 4B19FD67, 19BD93EC, 2B101B84, 02DC7070, 60F84FD2, 16C8A458, 4CFBCBEC',
	),
	...each(
		'cancer-template',
		'178',
		LINK_NOTE,
		['format: link', 'text'],
		'7F242892, 5A67A780, 24318294, 195AB110, 3C8706DF, 2406F56C, 3F9B5D85, 01A33BDA, 086733FB, 48EA57DD, 77699455, 4139F7B6, 68D83792, 68CD364D',
	),
	...each(
		'cancer-template',
		'contents/apparatus',
		APPARATUS,
		['missing'],
		'63E057B1, 39135E26, 7D625FF2, 4207BB21, 3DA2B056, 2553BACC, 1831D8A3, 4B50A55A, 6FE45A1D, 2662045F, 194E717A, 71641B4D, 28784BD7, 2A023C1E, 32C9098A, 657FC746, 720CC7F4, 6F5FE1AF, 4C61F521, 6505C4E2, 295F0066, 3C9F0AEB, 3C72A640, 1560A6AA, 37E69130, 235CB894, 3721CCF3, 26C04F2F, 3AAA8DCC, 3C0EAF24, 1A61BE5D, 32D0B7CC, 0C27E7ED, 71F92844, 7E8AA93E, 288BA922, 10E44FB3, 21D25168, 1C89D248, 6E54E347, 49A013CD, 1D2486CD, 1D542C75, 413A5102, 75427EA8, 1301F76F, 4D7E0F4D, 781DDCBA, 2CA9D105, 09C473A1, 50948D8D, 6E073E8D, 26F78961, 015E2648, 13EF5C0B, 60AADB33, 15A82AA1, 6F781E47, 6E2E880B, 0A2610C0, 715D47E0, 229B4A12, 3A756B62, 45A55615, 72E44868, 3ABAA362, 251ACC22, 1015EC8D, 3420998A, 61AF2570, 173C1F85, 7891DF05, 0F25BB61, 359235C1, 45250BD3, 394367E8, 69F60958, 1ED15B8C, 60B1D6E2, 218D91D1, 4F1FC01D, 1019F36D, 4E9C5CBC, 5F9E84B7, 5F565A50',
	),
	...each('cancer-template', '50', SNAPSHOT, ['table'], '0E342300'),
	...each('cancer-template', '50', SNAPSHOT, ['id not kept', 'row'], '7D549AF2'),
	...each(
		'cancer-template',
		'50',
		SNAPSHOT,
		[
			'alignment',
			'format: colour',
			'format: size',
			'id not kept',
			'paragraph shading',
			'place',
			'style',
		],
		'0CA088A2, 5A76096E, 48FC5693',
	),
	...each(
		'cancer-template',
		'50',
		SNAPSHOT,
		['missing'],
		'26B63EE2, 43FFCC79, 776BDA4C, 7AC10B4B, 5ADB2CDD, 0CFA8614, 4731C0C8, 3320410A, 68F30B82, 7AC37508, 3997ED6F, 32068FE1, 40CA875A, 77513707, 32C13841, 570A2479, 1C2C7BAB, 64EC446E, 38DFE58C, 0DF38013, 04BC64C7, 773EA229, 36675D53, 1D00F7A8, 7699DB5D, 0781733A, 63DBD96C, 673951B8, 08A9B151, 24DF4709, 4A5DB9B2, 475B36FB, 64390985, 205B33C5, 65DDD2FF, 02841ADA, 1E775D0A, 3C328727, 6D59475D, 2EA6485B, 03420DC9, 467A1645, 439945B0, 1F04B66D, 14D86BD7, 660B2F86, 562B075D, 126732C6, 372EAE10, 45F4C132, 4A151C56, 68D66663, 2309D19A, 5F374415, 6927F4DB, 3CE95C70, 17982AF0, 6AD28D2D, 32C3A1E8, 76AAE52C, 097A455C, 08023DD7, 59105384, 0B51BF64, 5A281CFE, 5847A7BF, 70CEF50F',
	),
	...each(
		'cancer-template',
		'50',
		SNAPSHOT,
		['extra'],
		// The derived snapshot the export prints after "Steps in the pathway may overlap …"
		// (3316D69D): its caption, then its rows, each by its place after that paragraph.
		[1, ...Array.from({ length: 31 }, (_, k) => k + 6)]
			.map((n) => `export 3316D69D+${n}`)
			.join(', '),
	),
	...each('cancer-template', '63', STEPS, ['missing'], '712F3247+1'),
	...each('cancer-template', '63', STEPS, ['extra'], 'export 76334124+1'),
	...each('cancer-template', '195', GLOSSARY, ['extra'], glossaryRows('60DC7F8C')),
	...each(
		'cancer-template',
		'177',
		PEN_BOX,
		['missing'],
		'48B15F87, 48B15F87+1, 625F6F91, 2AECBAB2, 2AECBAB2+1, 561261AD, 24A21C9C, 24A21C9C+1, 1886C751, 1886C751+1',
	),
	...each(
		'cancer-template',
		'177',
		PEN_BOX,
		['paragraph shading', 'place'],
		'740BB604, 689F7751, 501AC998, 1CA617D3, 30B1069E, 635DE835, 7684C467, 5E6F98D4, 7A46EF21, 0E50B755, 4995F28C',
	),
	...each(
		'cancer-template',
		'177',
		PEN_BOX,
		['place'],
		'4CC651CB, 57AA969B, 4660ACF9, 05D89F2F, 55F87D51, 4A10D6A8, 65A71661',
	),
	...each(
		'cancer-template',
		'176',
		LEFTOVER,
		['format: character style', 'format: colour', 'style'],
		'6A2CFE37+1',
	),

	// population-template
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'format: underline', 'text'],
		'08E23FBD, 10FC8DA2, 7464561A, 14BE658E, 00B0145A, 11C93618, 28E8210C, 484DA66F, 059DC284, 66109591, 15E6EDBE, 1196E855, 7F50DC13, 5C17B152, 13FA90B3, 42940194, 430D64E8, 58DED392, 50EE5890, 62C85D29, 3BAAC75C, 3140D7F2, 00FCF6A1, 04E58658, 745F9BC8, 04E64F2C, 1277EFDA, 1E393FC3, 43EE3FA9, 7AF8087A, 291CA04E, 50CCCBD2, 5BB4103A, 25DF7237, 082D661A, 14CFDF89, 595073CB, 7E770C6F, 3824E86C, 2B758A47, 034D8C46, 574680C3, 2992F80E, 6576B810, 42C39106, 038F93D0, 36264A3C, 75FAB80F, 25D4F3DC, 71520A2A, 5D2EC7BA, 094762A4, 776EA00A, 533A59EB, 13B9EB7C, 5C22B9D8, 3B408CB4, 3662AB2F, 121060B5, 484CE816, 72124E82, 5D422822, 2AEA5033, 7DCF0EB1, 34B13F6A, 0EDA8400, 36C550D8, 10226CF3, 02234273, 1DB8D51A, 55249699, 77B23C5A, 5F593572, 6795CD35, 296E040D, 1528990F, 7C9E34A5, 5C569A8C, 777CA528, 25DFD722, 76378A0A, 4BB7A641',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline', 'text'],
		'2F8AFA7F, 123D083B, 17435BBE, 443B483B, 0A38236D, 7F902F15, 00845FBC, 0D0F7907, 3D097DD8, 5F44DFE2, 7117E093, 24B6601F, 64D65D10, 2F861DA1, 6A5D0A91, 44A0DA66, 48650AEE, 141F84A6, 65316CC1, 21C93F6C, 5E3854EE, 058B6DA7, 30570CF7, 31D0E283, 399753AD, 17BDDED8, 1F4BC25D, 27A859A2, 4B9AB7C0, 48A14B43, 74E5F2C9, 57E4FDF1, 18B544E1, 535D5E08, 0C4FFD93, 1CD8DF90, 1B844A8B, 503BAD93, 1C7ED25F, 6DC83221, 1EDBFA6A, 5BD39685, 72D76537, 73E4F9B6, 49CFA3E8, 12C05B7B, 37E3A9B4, 6B8FA1B1, 44AB0900, 127A12C4, 48518478, 798C0E34, 4CCE4155, 50A92268, 5444A41C, 2C557560, 2BDCFBCA, 397D65A6, 235F9C81, 453C2A5F, 15ADEF4B, 5875CFC8, 331B9718, 0A48CBD2, 50A67B77, 06D6A622, 45F58A86, 04390E71, 08233449, 21AFB710, 63820256, 6107E6A9, 47DC3835, 5219D4B7',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['text'],
		'3A3482D9, 7078B785, 5960AA8B, 6AA7729C, 62667EFF, 236D9A59, 73E6FEAB, 6C3F036F, 7D038579, 7BC8BE35, 0DE0D79F, 735879BA, 71007C3F, 027460D7, 1A90A798, 70678F4E, 28B301A6, 6CB73798, 23E5A455, 529E6319, 0FAA9463, 3230DF07, 63057D5C, 16820AC0, 1D85BFC2, 2082FDFD, 7F03CEE9, 4FF47E27, 017D13B0, 72D497C4, 08682076, 5152D8AA, 05E3A332',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: bold', 'format: character style', 'format: link', 'format: underline', 'text'],
		'2E9755EA, 46480855, 3FA8BBBA, 318F41EF',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'text'],
		'11346D80, 1B096DC8',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: italic', 'format: link', 'format: underline', 'text'],
		'090C79BA, 0BE8168C',
	),
	...each(
		'population-template',
		'178',
		LINK_NOTE,
		['format: link', 'text'],
		'365A21FA, 494BCB21, 70BEF330, 3DE8D0AF, 2D1F0061, 7DCDCF42, 6C9797F3, 59D02E7E, 68DF5BAB, 56213851, 42CBA75E, 1610A8D7, 56DF3BFB, 3DF8600F',
	),
	...each(
		'population-template',
		'contents/apparatus',
		APPARATUS,
		['missing'],
		'63E057B1, 4815D368, 773D4E0D, 05E83DB1, 3993513E, 63A09C3A, 23963BB5, 557D520A, 43C127D1, 64216320, 6FE4B989, 34AEA0BA, 2A58BF09, 29A59057, 4F9F2BCD, 28603B47, 0ECEEA8A, 33085825, 622A5D21, 0E43A517, 54211E9F, 15A0AD9B, 5030BFBE, 7938AAD8, 0DFF23F9, 1013B28B, 5EB542FB, 6AD771C5, 6634838E, 07A7DB7F, 4D9C42BF, 7EB96848, 29E29CA0, 759F7360, 011A0E22, 5F9CE353, 20C9D11B, 7967B19A, 1A155503, 3F6B1581, 0A24BF4C, 3ECB7A63, 1F22EF26, 1A3D4DB6, 3CDB0ED7, 3AD53223, 1FF12F00, 02A4D504, 088CAEE8, 181EB375, 6CD74A50, 1A4AC036, 40BC8B18, 1C30E965, 1B767AB8, 2B4EB312, 0538854C, 645E5A39, 12B81D98, 3C53FE60, 7D527E84, 60CC7F65, 20401FD5, 5711F58F, 67065E37, 7A595A10, 50E12234, 67EA119C, 19B27D05, 6F72D925, 2401405A, 5F0E835A, 4AD1F88C, 7438FF6D, 49AC005E, 6696F515, 484505CA, 1AFBE416, 4C69E154, 14F63C58, 4575B3DE, 4F821274',
	),
	...each('population-template', '63', STEPS, ['missing'], '45AC6E8D+1'),
	...each('population-template', '63', STEPS, ['extra'], 'export 45AC6E8D+1'),
	...each('population-template', '195', GLOSSARY, ['extra'], glossaryRows('60DC7F8C')),
	...each(
		'population-template',
		'177',
		PEN_BOX,
		['missing'],
		'49CE5E15, 49CE5E15+1, 4E9F1B15, 4E9F1B15+1, 327C2533, 327C2533+1, 11A0EDD2, 11A0EDD2+1, 54A323C4, 54A323C4+1, 0C313CCE, 0C313CCE+1, 281954ED, 281954ED+1, 08946E19, 08946E19+1, 691DAFBB, 691DAFBB+1, 1886C751, 1886C751+1',
	),
	...each(
		'population-template',
		'177',
		PEN_BOX,
		['paragraph shading', 'place'],
		'4C8B6FFF, 2F8AFA7F, 4D566D86, 1DD1907F, 766936DD, 785E040D, 0B8CA437, 2D847C3E, 5FF5A066, 6D17509A, 6C7B87B6, 08431C4A, 34E4C87A, 6A3A2B7C, 1122E7A3, 553C7A6B, 3EC6FE81, 3B222605, 7FC4CCD8, 704E580A, 48739B08, 2952D0B6, 7684C467, 5E6F98D4, 4995F28C',
	),
	...each(
		'population-template',
		'176',
		LEFTOVER,
		['format: character style', 'format: colour', 'style'],
		'05FDA88F+1',
	),

	// principles
	...each(
		'principles',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'format: underline', 'text'],
		'1CE8F05A, 5B435431, 31982096, 1B9A4D16, 7F90FEFF, 789387ED, 4ED282B6, 66BACB0D, 24655059, 4CB0B7ED, 0E7B9818, 64328EB4, 298B06CF, 1EC1984F, 75E40B8B, 7F3EFC67, 4C9FBDF6, 55FA347D, 6D98AE8C, 5C7EF889, 3AF0A087, 151F63D2, 7B2D1741, 4C8909C2',
	),
	...each(
		'principles',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline', 'text'],
		'29A819B7, 30EF4870, 4E5492E2, 25E1A390, 29018360, 01F584B3, 435E4330, 5E11F539, 1A087EF4, 40D992F4, 54511910, 417B29A1, 427727B9, 696644C3, 38E22D1F, 3EE68835, 142BFCC6, 6DAF14E1, 3693DE0A, 7D17CA01, 75AE8DDB, 5EBB4332, 7B2CB8A0, 22699728, 2A88A245, 7EF4013F, 5028F210, 318C753B, 3037207E, 6A5983FE, 2BC9E595, 684BF559, 5339919B, 6C2F6C3A, 3F6DD9BF, 24BB11C4, 439F9760, 6F42183F, 3EC424DE, 5D233B9B, 793EC5BA, 6496E818, 7E8E7143, 2C20D55F, 2EAB439C, 0A692669, 69ABDDA8, 21720466, 1F642084, 0BBB81AA, 55AC8C26, 35F95148, 547C52DC, 62B9DBD8, 57BAB4C4, 615A8AB1, 7F635A7F, 1E79F851, 27DA22CE, 1DC4E989, 1352DE21, 3733BFA8, 6489522D, 6CC913CF, 51D33308, 520E2963, 5D683402, 21F22F95, 57DBD4C5, 2BF45EF4, 530B7E7E, 255D5F7D, 3D06D3AB, 75AFD689, 68948135, 5211B24C, 26AA94B8, 45031A19, 4A0A1C17, 1FD10629, 7EB75401, 177E0241, 15844FB6, 6EE4D195, 50AF8AF6, 799BFA83, 6E1C764D, 54F34E19, 6F529D26',
	),
	...each('principles', '178', LINK_NOTE, ['text'], '60B45E48, 3B33868C, 18BE9C87'),
	...each('principles', '178', LINK_NOTE, ['format: link', 'text'], '29B04D99, 5529D869, 6730D01A'),
	...each(
		'principles',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline'],
		'374B597A, 7218C467',
	),
	...each(
		'principles',
		'contents/apparatus',
		APPARATUS,
		['missing'],
		'63E057B1, 4815D368, 5EBAF63C, 2416AC7D, 14E40C75, 2AC7DF1F, 50C784DF, 11414C56, 352CAD9C, 0E0D1C95, 280E2A9D, 1BB7DDB2, 77C0BD4B, 382AD8F6, 5ED232CD, 40F3CFB8, 6474993D, 52338DAE, 1ECF2095, 0B21BBD7, 282FD410, 3C043060, 07C0A6E0, 04CE843E, 7174235B, 0F7D5253, 55CBF2B9, 7C351DD9, 1CC6F589, 17C64B3C, 2D40F4B2, 2FF81779, 5BA94962, 087118EF, 75D6449D, 3813394A, 5489A845, 4009377B, 3CA25069, 39F3A71C, 535EA447, 70D12017, 21C90C91, 38F3D40B, 7D1A7AC4, 7BE4AA0F, 0E5D0135, 2103F631, 37647BCC',
	),
	...each('principles', '58', DIAGRAMS, ['id not kept', 'row'], '113CC557'),
	...each('principles', '58', DIAGRAMS, ['paragraph shading'], '5BAEDC2C, 5E417BF1, 25B1E72E'),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['missing'],
		'498CA8DA, 03FF36AA, 1DCB3710, 0ACCA360, 23551052, 5FBEDECF, 7A5407B0, 0A4A5D4D, 71EEC4EB, 0CEAEA5B',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['id not kept', 'place', 'row', 'table'],
		'387E9A63, 50931B42, 5BF98944, 6EA4151E, 6A4220C2, 61C2639B, 1D4678BC, 6C0C464D, 46D43B03',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['paragraph shading', 'place'],
		'553C5EC7, 1E992B3C, 70E0CB61, 5AE56B34, 7AE74E35, 0264B442, 6C63ED4A, 4FE6F2F0, 53E63A22, 67A4475B, 115FED7D, 38768976, 04B7D5DD, 61EA0E2A, 70054FEC, 2B2D516B',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['place'],
		'553C5EC7+1, 22011C93, 6672CB20+1, 0E2D7BD7, 3129FA33+1, 5A131905, 5C705EA5+1, 230394E3, 7EF0B2F4+1, 58B0A49E, 730E27BC+1, 0A741DFD, 63F7B410+1, 7E474A72, 751C640D+1, 64194587',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['order', 'paragraph shading', 'place'],
		'08D041F2, 730E27BC, 0515A34A, 1EBD3727, 0BD44822, 628D7164, 4B014668, 732A3F61, 69DFEAFC, 4E46ACF3, 10777468, 22C5A345, 639C4447, 6899C83F, 12EA93EA, 67510639, 09CBCB47, 68E6E02E, 78B5A873',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['id not kept', 'place'],
		'6672CB20, 3129FA33, 5C705EA5, 7EF0B2F4, 63F7B410, 751C640D',
	),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['id not kept', 'order', 'place', 'row', 'table'],
		'6D8F6A7B',
	),
	...each('principles', '58', DIAGRAMS, ['id not kept', 'row', 'table'], '34FEA761'),
	...each('principles', '58', DIAGRAMS, ['id not kept', 'place', 'row'], '458ACBC1'),
	...each(
		'principles',
		'58',
		DIAGRAMS,
		['extra'],
		'export 5E417BF1+1, export 730E27BC+1, export 58B0A49E+1, export 64194587+1, export 08D041F2+1, export 1E992B3C+1, export 7AE74E35+1, export 282C8B41+1, export 4FE6F2F0+1, export 53E63A22+1, export 2B2D516B+1, export 1EBD3727+1, export 6899C83F+1, export 09CBCB47+1, export 78B5A873+1',
	),
	// The SharePoint self-link's corrected address is a link to this site, which carries no
	// underline of its own (its link is in corrections below).
	...each('principles', '176', LEFTOVER, ['format: underline'], '05C3BB8E'),
	// The entry's title ends in a space Word set inside its link, trimmed (decision 45); the
	// space Word set after it stays, outside the link, and is compared against the trimmed one.
	...each('principles', '45', EDGE_SPACES, ['format: link'], '585A714F'),
	// With the "<hyperlink:…>" note gone (decision 178), the space between the entry's title
	// and its words is compared against the bold space Word set after the note.
	...each('principles', '178', LINK_NOTE, ['format: bold'], '21F22F95'),

	// ---- the quick reference guides, each its own Word file (Q-1) -------------------------
	...each(
		'qrg-cancer-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'text'],
		'5D75DCBA',
	),
	...each('qrg-cancer-template', 'contents/apparatus', APPARATUS, ['missing'], '63E057B1'),
	...each(
		'qrg-population-template',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'text'],
		'295F54D1',
	),
	...each('qrg-population-template', 'contents/apparatus', APPARATUS, ['missing'], '63E057B1'),
	...each('qrg-population-template', '177', PEN_BOX, ['missing'], '766C1AF1, 766C1AF1+1'),
	...each(
		'qrg-population-template',
		'177',
		PEN_BOX,
		['paragraph shading', 'place'],
		'5927D37C, 67E92638',
	),

	// ---- migrated pathways, from their Word redrafts (ingest/redrafts.ts) ----------------
	// A paragraph the redraft keeps as the template has it makes the template's own
	// differences, each excused by the template's exception there (round-trip.node.test.ts):
	// only what the redraft's own words make is named here.

	// The Glossary its migration holds (V-5; 195): core's entries and its printed edition's own,
	// which its Word redraft (on the October template, which has none) does not; and the
	// endnotes of the references its edition's definitions cite.
	...each(
		'colorectal-cancer',
		'195',
		GLOSSARY,
		['extra'],
		Array.from({ length: 25 }, (_, k) => `export 68CD364D+${k + 1}`).join(', '),
	),
	...each(
		'older-people-with-cancer',
		'195',
		GLOSSARY,
		['extra'],
		Array.from({ length: 45 }, (_, k) => `export 3DF8600F+${k + 1}`).join(', '),
	),
	...[
		['colorectal-cancer', 'Commonwealth Department of Health 2017, Out-of-pocket expen…'],
		['older-people-with-cancer', 'Parker SG, McCue P, Phelps K, McCleod A et al. 2018, ‘What …'],
		['older-people-with-cancer', 'Clinical Oncology Society of Australia (COSA) 2022, Financi…'],
		['older-people-with-cancer', 'Kim DH, Rockwood K 2024, ‘Frailty in older adults’, New Eng…'],
		['older-people-with-cancer', 'Saliba D, Elliott M, Rubenstein LZ, Solomon DH et al. 2001,…'],
		['older-people-with-cancer', 'Bellera C, Rainfray M, Mathoulin-Pélissier S, Mertens C et …'],
		['older-people-with-cancer', 'Commonwealth Department of Health 2017, Out-of-pocket expen…'],
		['older-people-with-cancer', 'World Health Organization (WHO) 2017a, Integrated care for …'],
		['older-people-with-cancer', 'ECOG-ACRIN Cancer Research Group 2024, ECOG Performance Sta…'],
	].map(
		([document = '', words = '']): RoundTripException => ({
			document,
			id: `export endnote “${words}”`,
			kind: 'endnote',
			decision: '195',
			why: `${GLOSSARY} A reference its edition's definitions cite is an endnote of the export.`,
		}),
	),

	// colorectal-cancer (cancer-template)
	...each(
		'colorectal-cancer',
		'contents/apparatus',
		APPARATUS,
		['missing'],
		'7D625FF2, 4207BB21, 3DA2B056, 2553BACC, 1831D8A3, 4B50A55A, 6FE45A1D, 2662045F, 194E717A, 71641B4D, 28784BD7, 2A023C1E, 32C9098A, 657FC746, 720CC7F4, 6F5FE1AF, 4C61F521, 6505C4E2, 295F0066, 3C9F0AEB, 3C72A640, 1560A6AA, 37E69130, 235CB894, 3721CCF3, 26C04F2F, 3AAA8DCC, 3C0EAF24, 1A61BE5D, 32D0B7CC, 0C27E7ED, 71F92844, 7E8AA93E, 288BA922, 10E44FB3, 21D25168, 1C89D248, 6E54E347, 49A013CD, 1D2486CD, 1D542C75, 413A5102, 2CA9D105, 09C473A1, 50948D8D, 6E073E8D, 26F78961, 015E2648, 13EF5C0B, 60AADB33, 15A82AA1, 6F781E47, 6E2E880B, 0A2610C0, 715D47E0, 229B4A12, 45A55615, 72E44868, 3ABAA362, 251ACC22, 1015EC8D, 3420998A, 61AF2570, 173C1F85, 7891DF05, 0F25BB61, 359235C1, 45250BD3, 394367E8, 69F60958, 1ED15B8C, 60B1D6E2, 218D91D1, 4F1FC01D, 1019F36D, 4E9C5CBC, 5F9E84B7, 5F565A50',
	),
	// (Its snapshot of timeframes is its drafters' own table, kept as they wrote it: 187.)
	...each(
		'colorectal-cancer',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline', 'text'],
		'1A3E58D3, 7590EA72, 67C73EEC, 6B14D829, 7DC1104E, 7D78F9AC, 30EA52D6',
	),
	...each(
		'colorectal-cancer',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'format: underline', 'text'],
		'58A94A9E, 1F8BF8F7, 76F69341, 6B36B121, 2C363C7F',
	),
	...each(
		'colorectal-cancer',
		'178',
		GUIDE_SLOT,
		['text'],
		'609D1532, 7A6E080A, 373F683F, 207A9F6C, 5AB4EDE0, 093988DE, 0E2886EF',
	),
	...each('colorectal-cancer', '184', REPLACED_FIGURE, ['figure'], '632484B1+1'),
	...each('colorectal-cancer', '99', INSTRUCTION, ['missing'], '7F19E29D'),
	// The template's own corrections, in paragraphs the redraft keeps (leftovers.ts): a heading
	// tail (6A2CFE37), two citations printed side by side (46A68ABD).
	...each('colorectal-cancer', '184', HEADING_TAIL, ['format: character style'], '6A2CFE37+1'),
	...each('colorectal-cancer', '45', NO_SEPARATOR, ['text'], '46A68ABD'),

	// older-people-with-cancer (population-template)
	...each(
		'older-people-with-cancer',
		'contents/apparatus',
		APPARATUS,
		['missing'],
		'773D4E0D, 05E83DB1, 3993513E, 63A09C3A, 23963BB5, 557D520A, 43C127D1, 64216320, 6FE4B989, 34AEA0BA, 2A58BF09, 29A59057, 4F9F2BCD, 28603B47, 0ECEEA8A, 33085825, 622A5D21, 0E43A517, 54211E9F, 15A0AD9B, 5030BFBE, 7938AAD8, 0DFF23F9, 1013B28B, 5EB542FB, 6AD771C5, 6634838E, 07A7DB7F, 4D9C42BF, 7EB96848, 29E29CA0, 759F7360, 011A0E22, 5F9CE353, 20C9D11B, 7967B19A, 1A155503, 3F6B1581, 0A24BF4C, 3ECB7A63, 1A3D4DB6, 3CDB0ED7, 3AD53223, 1FF12F00, 02A4D504, 088CAEE8, 181EB375, 6CD74A50, 1A4AC036, 40BC8B18, 1C30E965, 1B767AB8, 2B4EB312, 0538854C, 645E5A39, 12B81D98, 7D527E84, 60CC7F65, 20401FD5, 5711F58F, 67065E37, 7A595A10, 50E12234, 67EA119C, 19B27D05, 6F72D925, 2401405A, 5F0E835A, 4AD1F88C, 7438FF6D, 49AC005E, 6696F515, 484505CA, 1AFBE416, 4C69E154, 14F63C58, 4575B3DE, 4F821274',
	),
	...each(
		'older-people-with-cancer',
		'178',
		LINK_NOTE,
		['format: character style', 'format: link', 'format: underline', 'text'],
		'3F351423, 017BBC21, 488BA626, 0333BFCA, 65CFF725, 4EF4FD11, 01C52123, 4B701235, 173D320D, 706D254F, 44AE2639, 4F714B6E, 110F8C4B, 3D2F9888, 486016CD, 7BA2A099, 5DA670DB, 0BFB89BC, 6ED96774, 2F2EBFA7, 75C4969B, 50409E44, 7AC532DB, 3BAAC75C, 195AFB7D, 5BD9FCA1, 0858195A, 14CFDF89, 7B4103DE, 046D7D39, 1F94B3B0, 65A0AAD5, 066AD882, 527ABCDE, 75FAB80F, 1B7B6719, 6CD91BDF, 6A22EDE9, 047809E7, 3662AB2F, 1FD24B0F, 5D9DF962, 1DFBDB8E, 620BDA00, 5C569A8C, 452288B1, 0D1F7608, 76DAA32C, 2F481E47, 4BB7A641',
	),
	...each(
		'older-people-with-cancer',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'format: underline', 'text'],
		'0EF76476, 1DB22C44, 084CACB6, 2BA9D602, 7B5872B5, 5140F4A6, 3DDEE03B, 7FCDB25A',
	),
	...each(
		'older-people-with-cancer',
		'178',
		LINK_NOTE,
		['format: character style', 'format: colour', 'format: link', 'text'],
		'53C55B29',
	),
	...each(
		'older-people-with-cancer',
		'178',
		GUIDE_SLOT,
		['text'],
		'7D038579, 17826057, 11290F67, 37A4C620, 6CF462D7',
	),
	...each('older-people-with-cancer', '99', INSTRUCTION, ['missing'], '2914276A, 36EFB7EC'),
	// The redraft's own corrections (ingest/corrections.ts): the Pharmacogenetics heading's
	// tail (45A00B2E), a title's edge space (6F065A28).
	...each(
		'older-people-with-cancer',
		'184',
		HEADING_TAIL,
		['format: character style', 'format: colour', 'style'],
		'45A00B2E+1',
	),
	...each('older-people-with-cancer', '45', EDGE_SPACES, ['text'], '6F065A28'),

	// The import corrections (leftovers.ts): each correction is a difference on purpose, and
	// every difference it makes is named by the list itself, never written out again here.
	...correctionExceptions(),
]

/** The exceptions the correction list makes: a corrected link (176, 184), a slip
 *  normalised (45). */
function correctionExceptions(): RoundTripException[] {
	return Object.entries(LEFTOVERS).flatMap(([template, corrections]) => [
		...Object.keys(corrections.links).flatMap((id) =>
			each(template, '176', CORRECTED_LINK, ['format: link'], id),
		),
		...Object.entries(corrections.slips).flatMap(([id, slip]) =>
			each(template, '45', slip === 'edge spaces' ? EDGE_SPACES : NO_SEPARATOR, ['text'], id),
		),
	])
}
