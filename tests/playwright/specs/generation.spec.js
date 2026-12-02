import {
	test,
	expect,
	SELECTORS,
	loginAndNavigateToOnboarding,
	assertClearedOnboardingRuntime,
} from '../helpers/index.js';

const PROMPT = 'A bakery in Rome';

test.describe( 'Onboarding generation', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 180 * 1000 } );

	test( 'runs progress steps to completion with mocked AI responses', async ( { page } ) => {
		const tracker = await loginAndNavigateToOnboarding( page, {
			auditOptions: { expectAppClear: true },
		} );

		await assertClearedOnboardingRuntime( page );

		await page.locator( SELECTORS.onboardingPromptInput ).fill( PROMPT );
		await page.locator( SELECTORS.onboardingBuildNow ).click();

		await expect( page.locator( SELECTORS.onboardingChatView ) ).toBeVisible();
		await expect( page.getByText( PROMPT, { exact: true } ) ).toBeVisible();
		await expect(
			page.getByText( 'Failed to connect to AI platform' ),
		).toHaveCount( 0 );

		await expect( page.getByText( 'Now building your site...' ) ).toBeVisible( {
			timeout: 30_000,
		} );

		await expect(
			page.getByRole( 'button', { name: /Site discovery — 4\/4 complete/ } ),
		).toBeVisible( { timeout: 60_000 } );

		await expect(
			page.getByRole( 'button', { name: /Site generation — 7\/7 complete/ } ),
		).toBeVisible( { timeout: 60_000 } );

		await expect( page.getByText( 'Your site is ready! Publishing now...' ) ).toBeVisible();

		await tracker.waitForSettled();
		expect( tracker.counts.appClear ).toBe( 1 );
	} );
} );
