import {
	test,
	expect,
	SELECTORS,
	loginAndNavigateToOnboarding,
} from '../helpers/index.js';

test.describe( 'Onboarding migration deep link', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 180 * 1000 } );

	test( 'shows migration view when URL hash is migration', async ( { page } ) => {
		const tracker = await loginAndNavigateToOnboarding( page, {
			hash: 'migration',
			auditOptions: { migrationMockFailure: true },
		} );

		await expect( page.locator( SELECTORS.onboardingApp ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingMigrationView ) ).toBeVisible();
		await expect( page.locator( SELECTORS.onboardingPromptView ) ).toHaveCount( 0 );
		await expect.poll( () => tracker.counts.migrationConnect ).toBe( 1 );
	} );
} );
