/**
 * The public library's way through to the drafts. The library is what a signed-out team
 * member lands on, at the same address as their work, so it says where editing is: sign in
 * here, or, already signed in, go to the pathways.
 */

import { SignInPanel } from '@aicolab/better-auth/solid/sign-in'
import { Button } from '@aicolab/ui-solid'
import { Link, useNavigate, useRouter } from '@tanstack/solid-router'
import { createSignal, Show } from 'solid-js'
import { useAuthSession } from '#/lib/auth-client.ts'
import { homeLink } from '#/lib/links.ts'

export function TeamDoor() {
	const session = useAuthSession()
	const router = useRouter()
	const navigate = useNavigate()
	const [open, setOpen] = createSignal(false)
	return (
		<section class="ocp-library-door" aria-label="For pathway teams">
			<Show
				when={session().user}
				fallback={
					<>
						<p>
							<strong>Working on a pathway?</strong> Sign in to edit and review the drafts.
						</p>
						<Show
							when={open()}
							fallback={
								<Button variant="solid" onClick={() => setOpen(true)}>
									Sign in to edit
								</Button>
							}
						>
							<div class="ocp-library-door-panel">
								<SignInPanel
									google={false}
									onSignedIn={() => {
										void router.invalidate()
										void navigate(homeLink())
									}}
								/>
							</div>
						</Show>
					</>
				}
			>
				<p>
					This is the published library. <Link {...homeLink()}>Go to the drafts you work on</Link>
				</p>
			</Show>
		</section>
	)
}
