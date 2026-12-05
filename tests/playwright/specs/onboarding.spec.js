import {
	test,
	expect,
	SELECTORS,
	loginAndNavigateToOnboarding,
} from '../helpers/index.js';

test.describe( 'Onboarding module UI', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 180 * 1000 } );

	test( 'loads the prompt screen shell', async ( { page } ) => {
		await loginAndNavigateToOnboarding( page );

		await expect( page.locator( SELECTORS.onboardingApp ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingPromptView ) ).toBeVisible();

		await expect( page.locator( SELECTORS.onboardingPromptInput ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingBuildNow ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingImportSite ) ).toBeVisible();

		await expect(
			page.getByText( /Tell us what kind of website you want to build/i ),
		).toBeVisible();

		await expect(
			page.getByText( /AI-generated sites may need refinement/i ),
		).toBeVisible();

		await expect( page.locator( SELECTORS.errorMessage ) ).toHaveCount( 0 );
		await expect( page.locator( SELECTORS.onboardingBuildNow ) ).toBeDisabled();
	} );
} );
