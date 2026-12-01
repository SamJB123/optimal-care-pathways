/**
 * Only editorial checks can be overridden; new checks block by default. "Nothing has
 * changed" ('changes') is not one: overriding it would publish an identical edition.
 */
export const canOverridePublishCheck = (key: string): boolean =>
	['placeholders', 'review', 'clinical'].includes(key)

export const PUBLISH_OVERRIDE_REASON_MAX = 2000
