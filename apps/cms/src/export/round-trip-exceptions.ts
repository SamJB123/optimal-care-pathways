/**
 * The round trip's exceptions (T-6): the differences between a template and the CMS's
 * export of it that an owner's decision makes on purpose, such as a printed error the
 * template is normalised from (decision 45), a numbering slip corrected (decision 174) or
 * a link no reader can open replaced (decision 176). Every other difference fails the
 * round trip.
 *
 * Each exception names one difference exactly: the template, the Word id of the paragraph
 * or row, the kind of difference (as export/fidelity.ts reports it), the decision that
 * makes it and why. There are no rules here and nothing matches more than the one
 * difference it names. An entry is added only once the owner has agreed it.
 */

import type { DifferenceKind } from './fidelity.ts'

export interface RoundTripException {
	/** The template's key (templates.ts). */
	template: string
	/** The id the difference is reported under. */
	id: string
	kind: DifferenceKind
	/** The decision that makes the difference, by number ("174"). */
	decision: string
	why: string
}

export const ROUND_TRIP_EXCEPTIONS: readonly RoundTripException[] = []
