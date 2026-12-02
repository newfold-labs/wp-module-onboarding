import {
	test,
	expect,
	SELECTORS,
	loginAndNavigateToOnboarding,
} from '../helpers/index.js';

test.describe( 'Onboarding initial screen', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 180 * 1000 } );

	test( 'loads the onboarding page with the prompt visible', async ( { page } ) => {
		await loginAndNavigateToOnboarding( page );

		await expect( page.locator( SELECTORS.onboardingApp ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingPromptView ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingPromptInput ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingBuildNow ) ).toBeVisible();
		await expect( page.locator( SELECTORS.errorMessage ) ).toHaveCount( 0 );
	} );

	test( 'keeps Build Now disabled until the field has text', async ( { page } ) => {
		await loginAndNavigateToOnboarding( page );

		const input = page.locator( SELECTORS.onboardingPromptInput );
		const buildNow = page.locator( SELECTORS.onboardingBuildNow );

		await expect( buildNow ).toBeDisabled();

		await input.fill( '   ' );
		await expect( buildNow ).toBeDisabled();

		await input.fill( 'A bakery in Rome' );
		await expect( buildNow ).toBeEnabled();

		await input.fill( '' );
		await expect( buildNow ).toBeDisabled();
	} );
} );
