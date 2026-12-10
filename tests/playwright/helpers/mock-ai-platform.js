/** Browser-only AI fixtures; WordPress publishing remains real and audited. */
import { buildMockSitegenSseBody } from '../fixtures/sitegen-sse.js';

export const MOCK_SITE_ID = 'playwright-mock-site-id';
const ROOT = '/newfold-onboarding/v1/';
const INFRA = [ '_locale', '_wpnonce' ];

export function parseOnboardingRequest( rawUrl, method = 'GET', headers = {} ) {
	const url = new URL( rawUrl );
	const params = new URLSearchParams( url.search );
	let route;
	if ( params.has( 'rest_route' ) ) {
		if ( params.getAll( 'rest_route' ).length !== 1 ) {
			throw new Error( 'Duplicate rest_route' );
		}
		route = params.get( 'rest_route' );
		params.delete( 'rest_route' );
	} else if ( url.pathname.includes( '/wp-json/' ) ) {
		route = url.pathname.slice( url.pathname.indexOf( '/wp-json/' ) + '/wp-json'.length );
	}
	const override = Object.entries( headers ).find( ( [ key ] ) => key.toLowerCase() === 'x-http-method-override' )?.[ 1 ];
	return { url, route: route?.replace( /\/$/, '' ), method: String( override || method ).toUpperCase(), params };
}

function assertParams( params, allowed = [] ) {
	for ( const key of params.keys() ) {
		if ( ! [ ...INFRA, ...allowed ].includes( key ) || params.getAll( key ).length !== 1 ) {
			throw new Error( `Unexpected or duplicate parameter: ${ key }` );
		}
	}
}

/** Same-origin admin-ajax POSTs from core/host plugins during wp-admin load (not onboarding REST). */
function isPermittedAdminAjaxMutation( url, method ) {
	return method === 'POST' && url.pathname.endsWith( '/admin-ajax.php' );
}

export function createOnboardingRequestTracker( options = {} ) {
	const counts = { onboardingDocuments: 0, appStart: 0, appClear: 0, appComplete: 0,
		handshake: 0, intake: 0, generate: 0, migrationConnect: 0, reportPublished: 0,
		reduxSlice: 0, identity: 0, pages: 0, templateLookup: 0, templateWrite: 0, navigation: 0 };
	const inFlight = new Map();
	const ledger = [];
	const failures = [];
	const success = {};
	const fail = ( error ) => failures.push( String( error.message || error ) );
	const start = ( key, request, real = true ) => {
		counts[ key ] = ( counts[ key ] || 0 ) + 1;
		const record = { key, method: request.method(), url: request.url(), real, status: null, finished: false };
		ledger.push( record );
		inFlight.set( request, record );
		return record;
	};
	const finish = ( request, status, expected = 200 ) => {
		const record = inFlight.get( request );
		if ( ! record ) {
			throw new Error( 'Untracked request completion' );
		}
		record.status = status;
		record.finished = true;
		inFlight.delete( request );
		if ( expected === 200 ? status < 200 || status >= 300 : status !== expected ) {
			fail( `HTTP ${ status } for ${ record.key }` );
		} else {
			success[ record.key ] = ( success[ record.key ] || 0 ) + 1;
		}
	};
	const wait = async ( predicate, timeoutMs = 60_000 ) => {
		const deadline = Date.now() + timeoutMs;
		while ( ! predicate() ) {
			if ( failures.length ) {
				throw new Error( failures.join( '\n' ) );
			}
			if ( Date.now() >= deadline ) {
				throw new Error( `Onboarding request contract timed out: ${ JSON.stringify( counts ) }` );
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 100 ) );
		}
	};
	return {
		counts, ledger, failures, start, finish, fail,
		async waitForClear() {
			await wait( () => success.appClear === 1 );
		},
		async waitForBootstrap() {
			await wait( () => success.appStart === 1 );
		},
		assertNoEarlyOnboarding( page ) {
			if ( new URL( page.url() ).searchParams.get( 'page' ) === 'nfd-onboarding' ||
				[ 'onboardingDocuments', 'appStart', 'handshake', 'intake', 'generate', 'migrationConnect' ].some( ( key ) => counts[ key ] ) ) {
				throw new Error( 'Onboarding started before explicit navigation' );
			}
		},
		async waitForSettled() {
			await wait( () => success.appStart === 1 && ( ! options.expectAppClear ||
				( success.appClear === 1 && success.appComplete === 1 && success.reportPublished === 1 ) ) );
			await wait( () => inFlight.size === 0 );
		},
		assertSatisfied() {
			if ( failures.length ) {
				throw new Error( failures.join( '\n' ) );
			}
			const expected = { onboardingDocuments: 1, appStart: 1, handshake: 0 };
			if ( options.expectAppClear ) {
				Object.assign( expected, { appClear: 1, appComplete: 1, reportPublished: 1,
					intake: 1, generate: options.failGenerateOnce ? 2 : 1, identity: 1,
					pages: options.withPublishableHomePage ? 1 : 0, templateLookup: 1, templateWrite: 1,
					navigation: options.withPublishableHomePage ? 1 : 0 } );
			} else {
				Object.assign( expected, { appClear: 0, appComplete: 0, intake: 0, generate: 0 } );
			}
			expected.migrationConnect = options.migrationMockFailure ? 1 : 0;
			for ( const [ key, value ] of Object.entries( expected ) ) {
				if ( counts[ key ] !== value ) {
					throw new Error( `Expected ${ key }=${ value }, got ${ counts[ key ] }` );
				}
			}
			if ( inFlight.size ) {
				throw new Error( 'Onboarding requests have not finished' );
			}
		},
	};
}

export async function installOnboardingAudit( page, options = {} ) {
	const tracker = createOnboardingRequestTracker( options );
	const site = new URL( options.baseURL );
	// The client consumes a string site_type; the shared legacy fixture nests it in an object.
	const generateSse = buildMockSitegenSseBody( options ).split( '\n\n' ).map( ( block ) => {
		const [ event, data ] = block.split( '\n' );
		if ( event === 'event: sitegen_discovery_site_type_completed' ) {
			return event + '\ndata: ' + JSON.parse( data.slice( 6 ) ).site_type;
		}
		if ( event === 'event: sitegen_discovery_completed' ) {
			const payload = JSON.parse( data.slice( 6 ) );
			payload.site_type = payload.site_type.site_type;
			return event + '\ndata: ' + JSON.stringify( payload );
		}
		return block;
	} ).join( '\n\n' );
	let mockSequence = 0;
	page.on( 'console', ( message ) => {
		if ( message.type() === 'error' && message.text().startsWith( '[Publish]' ) ) {
			tracker.fail( message.text() );
		}
	} );
	// An SSE fixture must give the real app/clear time to finish before publishing starts.
	// Its stream advances on the observed response, never on a fixed sleep or a fake WordPress write.
	await page.exposeBinding( '__onboardingMock', async ( _source, payload ) => {
		if ( payload.phase === 'clear' ) {
			await tracker.waitForClear(); return;
		}
		if ( payload.phase === 'finished' ) {
			tracker.finish( mockRequests.get( payload.id ), 200 ); return;
		}
		const url = new URL( payload.url );
		const platform = await page.evaluate( () => window.nfdOnboarding.runtime.aiPlatformUrl );
		const expected = new URL( platform );
		if ( url.origin !== expected.origin || payload.method !== 'POST' ||
			! /^\/api\/v1\/sitegen\/(intake|generate)$/.test( url.pathname ) ) {
			tracker.fail( 'Unexpected AI mock request' ); throw new Error( 'Unexpected AI mock request' );
		}
		const body = JSON.parse( payload.body );
		if ( body.site_id !== MOCK_SITE_ID || ! body.site_prompt ) {
			throw new Error( 'Invalid AI fixture payload' );
		}
		const key = url.pathname.endsWith( '/intake' ) ? 'intake' : 'generate';
		const id = ++mockSequence;
		const request = { method: () => payload.method, url: () => payload.url };
		mockRequests.set( id, request );
		tracker.start( key, request, false );
		if ( key === 'intake' ) {
			tracker.finish( request, 200 );
			return { status: 200, json: { understanding: 'A bakery in Rome offering fresh bread and pastries.', is_complete: true, question: null } };
		}
		if ( options.failGenerateOnce && tracker.counts.generate === 1 ) {
			tracker.finish( request, 500, 500 );
			return { status: 500 };
		}
		return { status: 200, sse: generateSse, id };
	} );
	const mockRequests = new Map();
	await page.addInitScript( () => {
		const original = window.fetch.bind( window );
		window.fetch = async ( input, init = {} ) => {
			const url = typeof input === 'string' ? input : input.url;
			if ( ! /\/api\/v1\/sitegen\/(intake|generate)(?:\?|$)/.test( url ) ) {
				return original( input, init );
			}
			const result = await window.__onboardingMock( { phase: 'request', url, method: init.method || input.method || 'GET', body: init.body } );
			if ( result.status !== 200 ) {
				return new Response( 'Mock generation failure', { status: result.status } );
			}
			if ( result.json ) {
				return new Response( JSON.stringify( result.json ), { headers: { 'Content-Type': 'application/json' } } );
			}
			const boundary = result.sse.indexOf( '\n\n' ) + 2;
			const encoder = new TextEncoder();
			return new Response( new ReadableStream( { async start( controller ) {
				try {
					controller.enqueue( encoder.encode( result.sse.slice( 0, boundary ) ) );
					await window.__onboardingMock( { phase: 'clear' } );
					controller.enqueue( encoder.encode( result.sse.slice( boundary ) ) );
					controller.close();
					await window.__onboardingMock( { phase: 'finished', id: result.id } );
				} catch ( error ) {
					controller.error( error );
				}
			} } ), { headers: { 'Content-Type': 'text/event-stream' } } );
		};
	} );
	await page.route( '**/*', async ( route ) => {
		const request = route.request();
		let record;
		try {
			const parsed = parseOnboardingRequest( request.url(), request.method(), request.headers() );
			const { url, method, params } = parsed;
			const path = parsed.route;
			if ( request.isNavigationRequest() && request.frame() === page.mainFrame() ) {
				if ( url.origin !== site.origin || ! url.pathname.startsWith( site.pathname ) ) {
					throw new Error( 'Navigation escaped the verified WordPress installation' );
				}
				if ( url.searchParams.get( 'page' ) === 'nfd-onboarding' ) {
					tracker.counts.onboardingDocuments++;
				}
			}
			if ( url.origin !== site.origin ) {
				if ( /(?:posthog\.com|sentry\.io)$/.test( url.hostname ) ) {
					return route.fulfill( { status: 200, body: '{}' } );
				}
				if ( method !== 'GET' || /\/api\/v1\/sitegen\//.test( url.pathname ) ) {
					throw new Error( 'Unexpected external request: ' + url.origin + url.pathname );
				}
				return route.continue();
			}
			if ( url.pathname.endsWith( '/wp-cron.php' ) ) {
				return route.fulfill( { status: 204 } );
			}
			if ( ! path ) {
				if (
					method !== 'GET' &&
					! url.pathname.endsWith( '/wp-login.php' ) &&
					! isPermittedAdminAjaxMutation( url, method )
				) {
					throw new Error( 'Unexpected non-REST mutation' );
				}
				return route.continue();
			}
			if ( [ '/newfold-data/v1/events', '/newfold-data/v1/events/batch', ROOT + 'events', ROOT + 'events/batch' ].includes( path ) ) {
				return route.fulfill( { status: 200, json: { success: true } } );
			}
			if ( path === '/newfold-migration/v1/migrate/connect' && method === 'GET' && options.migrationMockFailure ) {
				assertParams( params ); tracker.start( 'migrationConnect', request, false );
				await route.fulfill( { status: 500, json: { message: 'Playwright mock failure' } } );
				tracker.finish( request, 500, 500 ); return;
			}
			let key;
			if ( path.startsWith( ROOT ) ) {
				assertParams( params );
				const keys = { 'app/start': 'appStart', 'app/clear': 'appClear', 'app/complete': 'appComplete',
					'redux-state/sitegen-slice': 'reduxSlice', 'plugins/ensure-critical': 'ensureCritical', 'app/enable-jetpack-modules': 'enableJetpack',
					'site-content/setup-nav-menu': 'navigation', 'sitegen/report-published': 'reportPublished' };
				key = method === 'POST' ? keys[ path.slice( ROOT.length ) ] : null;
				if ( ! key || ( ! options.expectAppClear && ! [ 'appStart', 'reduxSlice' ].includes( key ) ) ) {
					throw new Error( 'Unexpected Onboarding operation' );
				}
				if ( key === 'reportPublished' ) {
					tracker.start( key, request, false ); await route.fulfill( { status: 200, json: { ok: true } } ); tracker.finish( request, 200 ); return;
				}
			} else if ( path === '/wp/v2/settings' && method === 'POST' && options.expectAppClear ) {
				const body = request.postDataJSON();
				if ( Object.keys( body ).some( ( name ) => ! [ 'title', 'description', 'show_on_front', 'page_on_front' ].includes( name ) ) ) {
					throw new Error( 'Unexpected settings mutation' );
				}
				key = 'title' in body ? 'identity' : 'frontPage';
			} else if ( path === '/wp/v2/pages' && method === 'POST' && options.withPublishableHomePage ) {
				const body = request.postDataJSON();
				if ( body.slug !== 'home' || body.status !== 'publish' || body.meta?.nfd_onboarding_generated !== '1' ) {
					throw new Error( 'Unexpected page publish payload' );
				}
				key = 'pages';
			} else if ( path === '/wp/v2/templates' && method === 'GET' && options.expectAppClear ) {
				assertParams( params, [ 'per_page' ] ); key = 'templateLookup';
			} else if ( path === '/wp/v2/templates/bluehost-blueprint//page-no-title' && method === 'POST' && options.expectAppClear ) {
				key = 'templateWrite';
			} else if ( path === '/wp/v2/users/me' && [ 'POST', 'PUT' ].includes( method ) && options.withPublishableHomePage ) {
				const body = request.postDataJSON();
				if ( Object.keys( body ).some( ( name ) => name !== 'meta' ) || Object.keys( body.meta || {} ).some( ( name ) => name !== 'persisted_preferences' ) ) {
					throw new Error( 'Unexpected user mutation' );
				}
				key = 'editorPreferences';
			} else if ( path === '/blu/mcp' && method === 'POST' && options.withPublishableHomePage ) {
				const body = request.postDataJSON();
				if ( ! [ 'initialize', 'notifications/initialized', 'tools/list', 'resources/list', 'prompts/list' ].includes( body.method ) ) {
					throw new Error( 'Unexpected MCP operation' );
				}
				key = 'editorDiscovery';
			} else if ( ( method === 'GET' || ( method === 'OPTIONS' && path.startsWith( '/wp/v2/' ) ) ) && ! path.startsWith( '/newfold-migration/' ) ) {
				return route.continue();
			} else {
				throw new Error( 'Unexpected WordPress mutation or migration operation' );
			}
			assertParams( params, key === 'templateLookup' ? [ 'per_page' ] : [] );
			record = tracker.start( key, request );
			const response = await route.fetch( { maxRedirects: 0 } );
			const body = await response.body();
			if ( body.length && response.headers()[ 'content-type' ]?.includes( 'json' ) ) {
				const payload = JSON.parse( body.toString() );
				if ( payload.error || payload.success === false ) {
					tracker.fail( `Invalid REST response for ${ key }` );
				}
			}
			await route.fulfill( { response, body } );
			tracker.finish( request, response.status() );
		} catch ( error ) {
			tracker.fail( `${ error.message }: ${ request.method() } ${ new URL( request.url() ).searchParams.get( 'rest_route' ) || new URL( request.url() ).pathname }` );
			if ( record ) {
				tracker.finish( request, 599 );
			}
			await route.abort().catch( () => {} );
		}
	} );
	return tracker;
}
