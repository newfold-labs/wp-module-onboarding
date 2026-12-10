import { test, expect, loginAndNavigateToOnboarding } from '../helpers/index.js';
import { submitPromptAndWaitForPublishReady } from '../helpers/onboarding-flow.js';
import { PUBLISH_MARKER_TEXT } from '../fixtures/sitegen-sse.js';

const PROMPT = 'A bakery in Rome';

test.describe( 'Onboarding result', { tag: '@env-local' }, () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	test( 'publishing redirects to Site Editor with generated content', async ( { page } ) => {
		const tracker = await loginAndNavigateToOnboarding( page, {
			auditOptions: { withPublishableHomePage: true, expectAppClear: true },
		} );

		await submitPromptAndWaitForPublishReady( page, PROMPT, tracker );
		expect( tracker.counts.appClear ).toBe( 1 );

		await page.getByRole( 'button', { name: /Customize your site/i } ).click();

		await page.waitForURL( /site-editor\.php/, { timeout: 60_000 } );
		expect( page.url() ).toMatch( /canvas=edit/ );

		const canvasFrame = page.frameLocator( 'iframe[name="editor-canvas"]' );
		await expect( canvasFrame.getByText( PUBLISH_MARKER_TEXT ) ).toBeVisible( {
			timeout: 60_000,
		} );
	} );
} );
