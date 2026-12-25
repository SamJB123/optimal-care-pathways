import { expect, it } from 'vitest'
import { returnPath } from './sign-in.ts'

it('returns to the page that asked, with its search and anchor', () => {
	expect(returnPath('/d/abc/step-1?x=1#s')).toBe('/d/abc/step-1?x=1#s')
})

it('never leaves the site', () => {
	for (const to of [
		'https://evil.example/',
		'//evil.example/',
		'/\\evil.example/',
		'/\t/evil.example/',
		'javascript:alert(1)',
		'',
		undefined,
		3,
	])
		expect(returnPath(to)).toBe('/')
	// A path that normalises to two slashes would be read as another host.
	expect(returnPath('/.//evil.example/').startsWith('//')).toBe(false)
})
