import { describe, expect, it } from 'vitest'
import { canOverridePublishCheck } from './publish-override.ts'

describe('publish override policy', () => {
	it('allows editorial checks only and defaults unknown checks to blocking', () => {
		for (const key of ['placeholders', 'changes', 'review', 'clinical'])
			expect(canOverridePublishCheck(key)).toBe(true)
		for (const key of ['core', 'blockRefs', 'links', 'new-check'])
			expect(canOverridePublishCheck(key)).toBe(false)
	})
})
