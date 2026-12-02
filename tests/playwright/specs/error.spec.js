import {
	test,
	expect,
	SELECTORS,
	loginAndNavigateToOnboarding,
	assertClearedOnboardingRuntime,
} from '../helpers/index.js';

const PROMPT = 'A bakery in Rome';

const GENERATION_ERROR_MESSAGE =
	'Something went wrong during site generation. Please try again.';

test.describe( 'Onboarding error handling', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	test( 'shows an error after a failed API call and recovers via Try again', async ( { page } ) => {
		const tracker = await loginAndNavigateToOnboarding( page, {
			auditOptions: { failGenerateOnce: true, expectAppClear: true },
		} );

		await assertClearedOnboardingRuntime( page );

		await page.locator( SELECTORS.onboardingPromptInput ).fill( PROMPT );
		await page.locator( SELECTORS.onboardingBuildNow ).click();

		await expect( page.locator( SELECTORS.onboardingChatView ) ).toBeVisible();
		await expect( page.getByText( GENERATION_ERROR_MESSAGE ) ).toBeVisible( {
			timeout: 60_000,
		} );

		const tryAgain = page.getByRole( 'button', { name: 'Try again' } );
		await expect( tryAgain ).toBeVisible();
		await tryAgain.click();

		await expect(
			page.getByRole( 'button', { name: /Site generation — 7\/7 complete/ } ),
		).toBeVisible( { timeout: 90_000 } );

		await expect(
			page.getByRole( 'button', { name: /Customize your site/i } ),
		).toBeVisible( { timeout: 90_000 } );

		await tracker.waitForSettled();
		expect( tracker.counts.appClear ).toBe( 1 );
	} );
} );
