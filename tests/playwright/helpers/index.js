/**
 * Onboarding Module Test Helpers for Playwright
 */
import { test as base, expect } from '@playwright/test';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import {
	closeSync,
	copyFileSync,
	existsSync,
	openSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
	installOnboardingAudit,
	MOCK_SITE_ID,
} from './mock-ai-platform.js';

export { expect, MOCK_SITE_ID, installOnboardingAudit };

const pluginDir = process.env.PLUGIN_DIR || process.cwd();
const requireFromPlugin = createRequire( join( pluginDir, 'package.json' ) );
const rawPluginHelpers = requireFromPlugin( './tests/playwright/helpers/index.js' );
const pluginHelpers =
	rawPluginHelpers?.auth !== undefined ? rawPluginHelpers : rawPluginHelpers?.default;

const requiredExports = [ 'auth', 'wordpress', 'newfold', 'a11y', 'utils' ];
const missingExports = requiredExports.filter( ( name ) => ! pluginHelpers?.[ name ] || typeof pluginHelpers[ name ] !== 'object' );
if ( missingExports.length ) {
	throw new Error(
		`Missing host Playwright helpers: ${ missingExports.join( ', ' ) } (PLUGIN_DIR=${ pluginDir })`,
	);
}
for ( const exportName of [ 'auth', 'utils' ] ) {
	const method = exportName === 'auth' ? 'loginToWordPress' : 'fancyLog';
	if ( typeof pluginHelpers[ exportName ]?.[ method ] !== 'function' ) {
		throw new Error(
			`Host helper ${ exportName }.${ method } is not a function (PLUGIN_DIR=${ pluginDir })`,
		);
	}
}

export const { auth, a11y } = pluginHelpers;

export const pluginId = process.env.PLUGIN_ID || 'bluehost';
export const ONBOARDING_BASE = 'wp-admin/index.php?page=nfd-onboarding';

export const ONBOARDING_CAPABILITIES = {
	canAccessAI: true,
	hasAISiteGen: true,
	canMigrateSite: true,
};

export const SELECTORS = {
	onboardingApp: '#nfd-onboarding',
	onboardingContent: '.nfd-onboarding-content',
	mainContent: '#nfd-onboarding main',
	onboardingPromptView: '[data-testid="onboarding-prompt-view"]',
	onboardingChatView: '[data-testid="onboarding-chat-view"]',
	onboardingMigrationView: '[data-testid="onboarding-migration-view"]',
	onboardingPromptInput: '[data-testid="onboarding-prompt-input"]',
	onboardingBuildNow: '[data-testid="onboarding-build-now"]',
	onboardingImportSite: '[data-testid="onboarding-import-site"]',
	onboardingMigrationTryAgain: '[data-testid="onboarding-migration-try-again"]',
	nextButton: 'button:has-text("Next")',
	backButton: 'button:has-text("Back")',
	skipButton: '[data-testid="skip-button"]',
	loadingSpinner: '.nfd-onboarding-loading',
	errorMessage: '.nfd-onboarding-error',
};

const INSTALLER_QUEUE_OPTIONS = [
	'nfd_module_installer_plugin_install_queue',
	'nfd_module_installer_plugin_activation_queue',
	'nfd_module_installer_plugin_deactivation_queue',
	'nfd_module_installer_plugin_uninstall_queue',
	'nfd_module_installer_plugins_init_status',
	'nfd_module_installer_theme_install_queue',
	'nfd_module_installer_theme_init_status',
];
const INSTALLER_CRON_HOOKS = [
	'nfd_module_installer_plugin_install_cron',
	'nfd_module_installer_plugin_activation_event',
	'nfd_module_installer_plugin_deactivation_event',
	'nfd_module_installer_plugin_uninstall_cron',
	'nfd_module_installer_theme_install_cron',
];
const ONBOARDING_CRON_HOOKS = [
	'nfd_module_onboarding_sideload_pending_images',
	'nfd_process_image_sideload_queue',
	'nfd_module_onboarding_daily_image_sync',
];
const OPTIONS_TO_RESET = [
	'nfd_module_htaccess_saved_state',
	'nfd_module_onboarding_status',
	'nfd_module_onboarding_flow',
	'nfd_module_onboarding_settings_initialized',
	'nfd_module_onboarding_state_sitegen',
	'nfd_module_onboarding_sitegen_site_id',
	'nfd_module_onboarding_sitegen_current_id',
	'nfd_module_onboarding_sitegen_previous_ids',
	'nfd_module_onboarding_sitegen_site_type',
	'nfd_module_onboarding_sitegen_enhanced_prompt',
	'nfd_module_onboarding_sitegen_discovery_data',
	'nfd_module_onboarding_cleared_onboarding',
	'nfd_module_onboarding_start_time',
	'nfd_module_onboarding_completed_time',
	'nfd_module_onboarding_start_date',
	'nfd_module_onboarding_can_restart',
	'nfd_module_onboarding_should_redirect',
	'nfd_origin_prompt',
	'nfd_origin_chat_history',
	'nfd_module_onboarding_image_sideload_queue',
	'nfd_module_onboarding_image_sideload_status',
];

const THEME_SLUG = 'bluehost-blueprint';
const THEME_ZIP =
	'https://hiive.cloud/workers/plugin-downloads/bluehost-blueprint-theme';
const CRITICAL_PLUGINS = [
	{ slug: 'jetpack', path: 'jetpack/jetpack.php' },
	{ slug: 'icon-block', path: 'icon-block/icon-block.php' },
];

const MARKER = 'nfd_onboarding_playwright_worker';
const SKIP = [ '--skip-plugins', '--skip-themes' ];
let workerState;
let activeTracker;
const encode = ( value ) => `json_decode(base64_decode("${ Buffer.from( JSON.stringify( value ) ).toString( 'base64' ) }"),true)`;
const hash = ( path ) => createHash( 'sha256' ).update( readFileSync( path ) ).digest( 'hex' );
const canonical = ( value ) => new URL( value ).href.replace( /\/+$/, '' );

/**
 * Execute argv without a host shell. Snapshot streams use file descriptors.
 * @param {string[]} argv
 * @param {Object}   [options]
 */
export function runWpCli( argv, options = {} ) {
	const adapter = process.env.ONBOARDING_WP_CLI_BIN;
	const args = [ '--exec=if(!defined("DISABLE_WP_CRON")){define("DISABLE_WP_CRON",true);}', '--user=' + ( process.env.WP_ADMIN_USERNAME || 'admin' ), ...argv ];
	try {
		const result = execFileSync(
			adapter || 'npx',
			adapter ? args : [ '--no-install', 'wp-env', 'run', 'cli', 'wp', ...args ],
			{ cwd: pluginDir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
				stdio: [ 'pipe', 'pipe', 'pipe' ], ...options },
		);
		return result?.trim() || '';
	} catch ( error ) {
		throw new Error( `Onboarding CLI ${ argv[ 0 ] } ${ argv[ 1 ] || '' } failed: ${ String( error.stderr || `exit=${ error.status }, signal=${ error.signal || 'none' }` ).trim() }` );
	}
}
const php = ( code ) => runWpCli( [ 'eval', code, ...SKIP ] );
const phpJson = ( code ) => JSON.parse( php( code ) );

function identity() {
	return phpJson( `global $wpdb;
$plugins=array(); foreach(glob(WP_PLUGIN_DIR."/*/bluehost-wordpress-plugin.php") as $file){
 $module=dirname($file)."/vendor/newfold-labs/wp-module-onboarding/bootstrap.php";
 if(is_file($module)){$plugins[]=array("path"=>realpath(dirname($file)),"hostHash"=>hash_file("sha256",$file),"moduleHash"=>hash_file("sha256",$module));}
}
echo wp_json_encode(array("home"=>get_option("home"),"siteurl"=>get_option("siteurl"),"abspath"=>realpath(ABSPATH),"database"=>DB_NAME,"databaseHost"=>DB_HOST,"prefix"=>$wpdb->prefix,"environment"=>wp_get_environment_type(),"plugins"=>$plugins,"marker"=>get_option("${ MARKER }",null)));` );
}

function assertIdentity( requireMarker = true ) {
	const actual = identity();
	const expected = workerState.identity;
	for ( const name of [ 'home', 'siteurl', 'abspath', 'database', 'databaseHost', 'prefix' ] ) {
		if ( actual[ name ] !== expected[ name ] ) {
			throw new Error( `Refusing Onboarding mutation: ${ name } differs from the verified target` );
		}
	}
	if ( JSON.stringify( actual.plugins ) !== JSON.stringify( expected.plugins ) ||
		( requireMarker && actual.marker !== workerState.marker ) ) {
		throw new Error( 'Refusing Onboarding mutation: plugin identity or worker marker differs' );
	}
}

function snapshot( path ) {
	const fd = openSync( path, 'w', 0o600 );
	try {
		runWpCli( [ 'db', 'export', '-', '--add-drop-table', '--skip-comments', '--order-by-primary' ], { stdio: [ 'ignore', fd, 'pipe' ] } );
	} finally {
		closeSync( fd );
	}
	if ( readFileSync( path ).length < 100 ) {
		throw new Error( 'Snapshot export is empty' );
	}
}

function restore( path, markerRequired = true ) {
	assertIdentity( markerRequired );
	const fd = openSync( path, 'r' );
	try {
		runWpCli( [ 'db', 'import', '-' ], { stdio: [ fd, 'pipe', 'pipe' ] } );
	} finally {
		closeSync( fd );
	}
	runWpCli( [ 'cache', 'flush', ...SKIP ] );
}

function manifest() {
	return phpJson( `global $wpdb;
$tables=$wpdb->get_col("SHOW TABLES"); $checks=array();
foreach($tables as $table){if(!preg_match('/^[a-zA-Z0-9_]+$/',$table)){WP_CLI::error("Invalid table identifier");} $r=$wpdb->get_row("CHECKSUM TABLE \`".$table."\`",ARRAY_A);$checks[$table]=$r["Checksum"];}
echo wp_json_encode(array("tables"=>$checks,"theme"=>get_option("stylesheet"),"activePlugins"=>get_option("active_plugins"),"plugins"=>array_values(array_diff(scandir(WP_PLUGIN_DIR),array(".",".."))),"themes"=>array_values(array_diff(scandir(get_theme_root()),array(".",".."))),"options"=>$wpdb->get_results("SELECT option_name,option_value,autoload FROM ".$wpdb->options." ORDER BY option_name",ARRAY_A)));` );
}

function clearQueuesPhp() {
	return `foreach(${ encode( INSTALLER_QUEUE_OPTIONS ) } as $name){delete_option($name);}
foreach(${ encode( [ ...INSTALLER_CRON_HOOKS, ...ONBOARDING_CRON_HOOKS ] ) } as $hook){wp_clear_scheduled_hook($hook);}`;
}

function backgroundState() {
	return phpJson( `global $wpdb; $options=array(); foreach(${ encode( INSTALLER_QUEUE_OPTIONS ) } as $name){$options[$name]=get_option($name,false);}
$hooks=array(); foreach(${ encode( [ ...INSTALLER_CRON_HOOKS, ...ONBOARDING_CRON_HOOKS ] ) } as $hook){$hooks[$hook]=wp_next_scheduled($hook);}
$pending=(int)$wpdb->get_var("SELECT COUNT(*) FROM ".$wpdb->postmeta." m JOIN ".$wpdb->posts." p ON p.ID=m.post_id WHERE m.meta_key='nfd_image_url' AND p.post_status='publish'");
echo wp_json_encode(array("options"=>$options,"hooks"=>$hooks,"pendingMedia"=>$pending,"images"=>get_option("nfd_module_onboarding_image_sideload_queue",array()),"imageStatus"=>get_option("nfd_module_onboarding_image_sideload_status","idle")));` );
}

function fixtureState() {
	return phpJson( 'echo wp_json_encode(array("siteId"=>get_option("nfd_module_onboarding_sitegen_site_id"),"redirect"=>get_option("nfd_module_onboarding_should_redirect"),"status"=>get_option("nfd_module_onboarding_status"),"cleared"=>get_option("nfd_module_onboarding_cleared_onboarding","__absent__"),"capabilities"=>get_transient("nfd_site_capabilities")));' );
}

async function waitForBackgroundIdle() {
	await expect.poll( () => {
		const state = backgroundState();
		return Object.values( state.options ).every( ( value ) => value === false || value === 'completed' || ( Array.isArray( value ) && value.length === 0 ) ) &&
			state.images.length === 0 && state.pendingMedia === 0 && [ 'idle', 'completed' ].includes( state.imageStatus );
	}, { timeout: 30_000, message: 'Installer and Onboarding background work must be idle before restoring SQL' } ).toBe( true );
	// The application registers recurring pollers even with empty queues. Cancel
	// those timers only after verifying that no work is queued or processing.
	assertIdentity();
	php( `foreach(${ encode( [ ...INSTALLER_CRON_HOOKS, ...ONBOARDING_CRON_HOOKS ] ) } as $hook){wp_clear_scheduled_hook($hook);}` );
	await expect.poll( () => Object.values( backgroundState().hooks ).every( ( value ) => value === false ) ).toBe( true );
}

function prepareBeforeLogin() {
	assertIdentity();
	php( `${ clearQueuesPhp() }
foreach(${ encode( OPTIONS_TO_RESET ) } as $name){delete_option($name);if(get_option($name,"__absent__")!=="__absent__"){WP_CLI::error("Option reset failed: ".$name);}}
$caps=${ encode( ONBOARDING_CAPABILITIES ) };
set_transient("nfd_site_capabilities",$caps,3600);
update_option("nfd_site_capabilities",array("value"=>$caps,"expires_at"=>time()+3600),false);
update_option("nfd_module_onboarding_sitegen_site_id",${ encode( MOCK_SITE_ID ) });
update_option("nfd_module_onboarding_should_redirect","0");
set_transient("doing_cron",microtime(true)+1800,1800);
if(get_option("nfd_module_onboarding_sitegen_site_id")!==${ encode( MOCK_SITE_ID ) } || get_option("nfd_module_onboarding_should_redirect")!=="0"){WP_CLI::error("Pre-login fixture readback failed");}` );
}

export function applyPostLoginFixture() {
	assertIdentity();
	php( `$caps=${ encode( ONBOARDING_CAPABILITIES ) };
set_transient("nfd_site_capabilities",$caps,3600);
update_option("nfd_site_capabilities",array("value"=>$caps,"expires_at"=>time()+3600),false);
if(get_transient("nfd_site_capabilities")!==$caps){WP_CLI::error("Capability fixture readback failed");}
update_option("nfd_module_onboarding_status","started"); update_option("nfd_module_onboarding_settings_initialized","1");
if(get_option("nfd_module_onboarding_status")!=="started" || !get_option("nfd_module_onboarding_settings_initialized")){WP_CLI::error("Post-login fixture readback failed");}
if(get_option("nfd_module_onboarding_cleared_onboarding","__absent__")!=="__absent__"){WP_CLI::error("Clear option unexpectedly present");}` );
}

async function initialize( workerInfo ) {
	if ( workerInfo.config.workers !== 1 || process.env.BASE_URL ) {
		throw new Error( 'Onboarding requires local mode and --workers=1' );
	}
	const baseURL = workerInfo.project.use.baseURL;
	const url = new URL( baseURL );
	if ( ! [ 'localhost', '127.0.0.1', '[::1]' ].includes( url.hostname ) || ! url.pathname.endsWith( '/' ) ) {
		throw new Error( 'Onboarding requires a canonical loopback baseURL ending in /' );
	}
	const id = identity();
	const match = id.plugins.find( ( item ) =>
		item.hostHash === hash( join( pluginDir, 'bluehost-wordpress-plugin.php' ) ) &&
		item.moduleHash === hash( join( pluginDir, 'vendor/newfold-labs/wp-module-onboarding/bootstrap.php' ) ) );
	if ( canonical( id.home ) !== canonical( baseURL ) || canonical( id.siteurl ) !== canonical( baseURL ) ||
		id.abspath !== '/var/www/html' + url.pathname.replace( /\/$/, '' ) || ! match ||
		! [ 'local', 'development', 'test' ].includes( id.environment ) || ! existsSync( join( realpathSync( pluginDir ), 'playwright.config.mjs' ) ) ) {
		throw new Error( 'CLI/browser/plugin identity mismatch; no mutations performed' );
	}
	const tempDir = mkdtempSync( join( tmpdir(), 'nfd-onboarding-pw-' ) );
	workerState = { identity: id, baseURL, tempDir, outputDir: workerInfo.project.outputDir, marker: `onboarding-${ process.pid }-${ Date.now() }`,
		original: join( tempDir, 'original.sql' ), controlled: join( tempDir, 'controlled.sql' ), added: [], originalReady: false };
	workerState.manifest = manifest();
	snapshot( workerState.original );
	workerState.originalReady = true;
	php( `update_option("${ MARKER }",${ encode( workerState.marker ) });` );
	const before = workerState.manifest;
	if ( ! before.themes.includes( THEME_SLUG ) ) {
		workerState.added.push( [ 'theme', THEME_SLUG ] );
		runWpCli( [ 'theme', 'install', THEME_ZIP, ...SKIP ] );
	}
	if ( before.theme !== THEME_SLUG ) {
		runWpCli( [ 'theme', 'activate', THEME_SLUG, ...SKIP ] );
	}
	for ( const { slug, path } of CRITICAL_PLUGINS ) {
		if ( ! before.plugins.includes( slug ) ) {
			workerState.added.push( [ 'plugin', slug ] );
			runWpCli( [ 'plugin', 'install', slug, ...SKIP ] );
		}
		if ( ! before.activePlugins.includes( path ) ) {
			runWpCli( [ 'plugin', 'activate', path, ...SKIP ] );
		}
	}
	php( clearQueuesPhp() );
	assertIdentity();
	const ready = manifest();
	if ( ready.theme !== THEME_SLUG || CRITICAL_PLUGINS.some( ( { slug, path } ) => ! ready.plugins.includes( slug ) || ! ready.activePlugins.includes( path ) ) ) {
		throw new Error( 'Onboarding theme/plugin prerequisites failed readback' );
	}
	snapshot( workerState.controlled );
}

function teardownWorker() {
	if ( ! workerState ) {
		return;
	}
	const state = workerState;
	try {
		if ( state.originalReady ) {
			assertIdentity();
			restore( state.original );
			assertIdentity( false );
			for ( const [ kind, slug ] of state.added ) {
				runWpCli( [ kind, 'delete', slug, ...SKIP ] );
			}
			restore( state.original, false );
			// Imported snapshots drop their original tables; remove tables created by fixture plugins.
			php( `global $wpdb; $known=${ encode( Object.keys( state.manifest.tables ) ) }; foreach($wpdb->get_col("SHOW TABLES") as $table){if(!in_array($table,$known,true)){if(!preg_match('/^[a-zA-Z0-9_]+$/',$table)){WP_CLI::error("Invalid table");}$wpdb->query("DROP TABLE \`".$table."\`");}}` );
			const final = manifest();
			const summarize = ( value ) => ( { tables: value.tables, theme: value.theme, activePlugins: value.activePlugins,
				plugins: value.plugins, themes: value.themes, optionsHash: createHash( 'sha256' ).update( JSON.stringify( value.options ) ).digest( 'hex' ) } );
			mkdirSync( state.outputDir, { recursive: true } );
			writeFileSync( join( state.outputDir, `onboarding-restore-${ process.pid }.json` ), JSON.stringify( {
				verified: JSON.stringify( final ) === JSON.stringify( state.manifest ), baseURL: state.baseURL,
				before: summarize( state.manifest ), after: summarize( final ),
			}, null, 2 ) );
			if ( JSON.stringify( final ) !== JSON.stringify( state.manifest ) ) {
				writeFileSync( join( state.tempDir, 'manifest-difference.json' ), JSON.stringify( { before: state.manifest, after: final }, null, 2 ) );
				throw new Error( 'Onboarding did not restore the original DB/filesystem manifest' );
			}
		}
		rmSync( state.tempDir, { recursive: true } );
		workerState = null;
	} catch ( error ) {
		throw new Error( `${ error.message }; recovery snapshots preserved in ${ state.tempDir }` );
	}
}

export async function assertClearedOnboardingRuntime( page ) {
	await expect.poll( () => page.evaluate( () => window.nfdOnboarding?.cleared_onboarding ) ).toBe( false );
}

export async function loginAndNavigateToOnboarding( page, { auditOptions = {}, hash: fragment = '' } = {} ) {
	const tracker = await installOnboardingAudit( page, { ...auditOptions, baseURL: workerState.baseURL } );
	activeTracker = tracker;
	await auth.loginToWordPress( page );
	await expect( page.locator( 'body.wp-admin' ) ).toBeVisible();
	await expect( page.locator( '#wpadminbar' ) ).toBeVisible();
	tracker.assertNoEarlyOnboarding( page );
	applyPostLoginFixture();
	const beforeBootstrap = fixtureState();
	expect( beforeBootstrap ).toEqual( { siteId: MOCK_SITE_ID, redirect: '0', status: 'started', cleared: '__absent__', capabilities: ONBOARDING_CAPABILITIES } );
	const backgroundBefore = backgroundState();
	await page.goto( ONBOARDING_BASE + ( fragment ? '#' + fragment : '' ), { waitUntil: 'domcontentloaded' } );
	await expect( page.locator( SELECTORS.onboardingApp ) ).toBeVisible();
	await tracker.waitForBootstrap();
	expect( fixtureState() ).toEqual( beforeBootstrap );
	expect( backgroundState() ).toEqual( backgroundBefore );
	if ( fragment === 'migration' ) {
		await expect.poll( () => page.evaluate( () => window.nfdOnboarding.runtime.currentBrand.config.canMigrateSite ) ).toBe( true );
	}
	return tracker;
}

export const test = base.extend( {
	onboardingWorkerEnv: [ async ( {}, runFixture, workerInfo ) => {
		try {
			await initialize( workerInfo );
			await runFixture( workerState );
		} finally {
			teardownWorker();
		}
	}, { scope: 'worker', auto: true, timeout: 180_000 } ],
	onboardingIsolation: [ async ( { onboardingWorkerEnv, page }, runFixture, testInfo ) => {
		if ( onboardingWorkerEnv !== workerState ) {
			throw new Error( 'Worker fixture is not initialized' );
		}
		activeTracker = null;
		try {
			restore( workerState.controlled );
			prepareBeforeLogin();
			await runFixture();
		} finally {
			const errors = [];
			const failed = testInfo.status !== testInfo.expectedStatus;
			try {
				if ( activeTracker && ! failed ) {
					await activeTracker.waitForSettled();
					activeTracker.assertSatisfied();
				}
			} catch ( error ) {
				errors.push( error );
			} finally {
				if ( activeTracker ) {
					await testInfo.attach( 'onboarding-requests', { body: JSON.stringify( activeTracker.ledger, null, 2 ), contentType: 'application/json' } );
				}
				await page.close().catch( () => {} );
				try {
					await waitForBackgroundIdle();
				} catch ( error ) {
					errors.push( error );
				} finally {
					try {
						restore( workerState.controlled );
					} catch ( error ) {
						errors.push( error );
						copyFileSync( workerState.original, testInfo.outputPath( 'recovery-original.sql' ) );
					}
				}
				activeTracker = null;
			}
			if ( errors.length ) {
				testInfo.annotations.push( { type: 'cleanup-error', description: errors.map( ( error ) => error.message ).join( '\n' ) } );
				if ( ! failed ) {
					throw errors[ 0 ];
				}
			}
		}
	}, { auto: true, timeout: 120_000 } ],
} );
