/** Only editorial checks can be overridden; new checks block by default. */
export const canOverridePublishCheck = (key: string): boolean =>
	['placeholders', 'changes', 'review', 'clinical'].includes(key)

export const PUBLISH_OVERRIDE_REASON_MAX = 2000
