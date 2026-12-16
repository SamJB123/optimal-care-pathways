import { describe, expect, it } from 'vitest'
import { guideHeading, publishedName } from './labels.ts'

const cancer = {
	kind: 'pathway',
	audience: 'cancer',
	subject: 'prostate cancer',
	title: 'Optimal care pathway for men with prostate cancer',
} as const
const population = {
	kind: 'pathway',
	audience: 'population',
	subject: 'older people with cancer',
	title: 'Optimal care pathway for older people with cancer',
} as const

describe('reader labels', () => {
	it('uses the short name in the masthead and the actual title on guide covers', () => {
		expect(publishedName(cancer)).toBe('Prostate cancer')
		expect(guideHeading('Optimal Care Pathway for people with [insert cancer type]', cancer)).toBe(
			cancer.title,
		)
		expect(
			guideHeading('Optimal care pathway for [population group] with cancer', population),
		).toBe(population.title)
	})

	it('fills the matching subject only, without repeating “with cancer”', () => {
		const title = 'Considerations for [population group] with cancer'
		expect(guideHeading(title, population)).toBe('Considerations for older people with cancer')
		expect(guideHeading(title, { ...population, subject: 'older people' })).toBe(
			'Considerations for older people with cancer',
		)
		expect(guideHeading(title, cancer)).toBe(title)
		expect(guideHeading(title, { ...population, kind: 'core' })).toBe(title)
		expect(guideHeading('Diagnosis [add date]', cancer)).toBe('Diagnosis [add date]')
	})
})
