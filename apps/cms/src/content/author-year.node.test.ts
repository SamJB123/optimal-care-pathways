/**
 * A reference's author, year and letter, read from its list's own notation (V-8), on entries
 * as the published editions and the redrafts print them.
 */

import { describe, expect, it } from 'vitest'
import { authorDateLabel, authorYearOf, withAuthorYears } from './author-year.ts'
import { emptyDerived } from './derived.ts'
import { bodyToMarkdown } from './markdown.ts'
import type { JsonNode } from './schema.ts'

describe('a reference as an author–date citation names it (V-8)', () => {
	it('reads people, organisations and abbreviations as the text cites them', () => {
		expect(
			authorYearOf(
				'Hayes SC, Newton RU, Spence RR, Galvao DA 2019, ‘The Exercise and Sports Science Australia position statement’, J Sci Med Sport.',
			),
		).toEqual({ author: 'Hayes et al.', year: 2019, suffix: null })
		expect(
			authorYearOf('Podsiadlo D, Richardson S 1991, ‘The timed “Up & Go”: a test’, JAGS.'),
		).toEqual({ author: 'Podsiadlo & Richardson', year: 1991, suffix: null })
		expect(authorYearOf('Fitch MI 2008, ‘Supportive care framework’, CONJ, vol. 18.')).toEqual({
			author: 'Fitch',
			year: 2008,
			suffix: null,
		})
		expect(
			authorYearOf(
				'Australian Institute of Health and Welfare (AIHW) 2018a, Australia’s health 2018, AIHW, Canberra.',
			),
		).toEqual({ author: 'AIHW', year: 2018, suffix: 'a' })
		expect(
			authorYearOf('Cancer Australia 2020c, Position statement on …, Cancer Australia.'),
		).toEqual({ author: 'Cancer Australia', year: 2020, suffix: 'c' })
		expect(
			authorYearOf(
				'Chapman AE, Elias R, Plotkin E, Lowenstein LM et al. 2021, ‘Models of care’, JCO.',
			),
		).toEqual({ author: 'Chapman et al.', year: 2021, suffix: null })
		expect(
			authorYearOf(
				'Gilligan T, Coyle N, Frankel RM, Berry DL, Bohlke K, Epstein, RM, et al. 2017, ‘X’',
			),
		).toEqual({ author: 'Gilligan et al.', year: 2017, suffix: null })
	})

	it('reads nothing from an entry not set as authors, year, comma', () => {
		// A template's numbered endnote (Vancouver), and a title holding a year.
		expect(
			authorYearOf(
				'Haines IE. Managing patients with advanced cancer: the benefits of early referral MJA 2011 194;(3):107–108.',
			),
		).toBeNull()
		expect(authorYearOf('Moser A, Stuck AE. The eight-item survey 2010, revisited.')).toBeNull()
		// An undated entry: its only year is the day it was viewed.
		expect(
			authorYearOf(
				'Australian Institute of Health and Welfare (AIHW), Fact Sheet: Are you of Aboriginal or Torres Strait Islander Origin?, AIHW, Canberra, viewed 15 May 2024, <www.aihw.gov.au/x>.',
			),
		).toBeNull()
	})

	it('letters two of one author and year in the list’s order, keeping printed letters', () => {
		const refs = withAuthorYears([
			{
				citation:
					'Hayes L, Forrest L, Adams J, Hidajat M et al. 2019, ‘Age-related inequalities’, x.',
			},
			{ citation: 'Hayes SC, Newton RU, Spence RR, Galvão DA 2019, ‘The Exercise …’, y.' },
			{ citation: 'Cancer Australia 2020a, One, z.' },
			{ citation: 'Cancer Australia 2020, Two, z.' },
		])
		expect(refs.map(authorDateLabel)).toEqual([
			'Hayes et al. 2019a',
			'Hayes et al. 2019b',
			'Cancer Australia 2020a',
			'Cancer Australia 2020b',
		])
		// Read again, nothing moves.
		expect(withAuthorYears(refs).map(authorDateLabel)).toEqual(refs.map(authorDateLabel))
	})

	it('prints one style: numbered by default, author–date as the setting says (decision 185)', () => {
		const cite = (id: string): JsonNode => ({ type: 'citation', attrs: { referenceId: id } })
		const body: JsonNode = {
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'Exercise helps ' },
						cite('r1'),
						cite('r2'),
						{ type: 'text', text: '.' },
					],
				},
			],
		}
		const numbered = { ...emptyDerived(), referenceNumbers: { r1: 1, r2: 2 } }
		expect(bodyToMarkdown(body, numbered).trim()).toBe('Exercise helps [^1][^2].')
		const authorDate = {
			...numbered,
			citationStyle: 'author-date' as const,
			referenceLabels: { r1: 'Hayes et al. 2019b', r2: 'COSA 2018' },
		}
		expect(bodyToMarkdown(body, authorDate).trim()).toBe(
			'Exercise helps (Hayes et al. 2019b; COSA 2018).',
		)
	})
})
