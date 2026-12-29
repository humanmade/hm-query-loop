/**
 * Test several Query Loops that inherit the main query on one page.
 *
 * Each inherited loop re-runs the main query with its own settings. A loop's
 * settings must not reach the inherited loops after it.
 */
const { test, expect } = require( './fixtures' );

/**
 * Build an inherited Query Loop.
 *
 * @param {string} className   Class to find the loop by.
 * @param {Object} hmQueryLoop The plugin's settings for the loop.
 * @return {string} Block markup.
 */
const inheritedLoop = ( className, hmQueryLoop = {} ) => {
	const attributes = JSON.stringify( {
		query: { inherit: true, postType: 'post' },
		className,
		hmQueryLoop,
	} );

	return `<!-- wp:query ${ attributes } -->
<div class="wp-block-query ${ className }"><!-- wp:post-template -->
<!-- wp:post-title /-->
<!-- /wp:post-template --></div>
<!-- /wp:query -->`;
};

test.describe( 'Multiple inherited loops', () => {
	const templateId = 'twentytwentyfive//home';

	const getTitles = ( page, className ) =>
		page
			.locator( `.${ className } .wp-block-post-title` )
			.allTextContents();

	const saveHomeTemplate = ( requestUtils, loops ) =>
		requestUtils.rest( {
			method: 'POST',
			path: `/wp/v2/templates/${ templateId }`,
			data: { content: loops.join( '\n' ) },
		} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/templates/${ templateId }`,
			params: { force: true },
		} );
	} );

	test( 'a posts per page override does not reach the next loop', async ( {
		page,
		requestUtils,
	} ) => {
		await saveHomeTemplate( requestUtils, [
			inheritedLoop( 'first-loop', { perPage: 2 } ),
			inheritedLoop( 'second-loop' ),
		] );

		await page.goto( '/' );

		expect( await getTitles( page, 'first-loop' ) ).toHaveLength( 2 );
		expect( await getTitles( page, 'second-loop' ) ).toHaveLength( 10 );
	} );

	test( 'exclusions and pinned posts do not reach the next loop', async ( {
		page,
		requestUtils,
	} ) => {
		const [ oldest ] = await requestUtils.rest( {
			path: '/wp/v2/posts',
			params: { per_page: 1, order: 'asc' },
		} );

		await saveHomeTemplate( requestUtils, [
			inheritedLoop( 'first-loop', { perPage: 2 } ),
			inheritedLoop( 'second-loop', {
				perPage: 3,
				excludeDisplayed: true,
				stickyPosts: [ oldest.id ],
			} ),
			inheritedLoop( 'third-loop', { perPage: 2 } ),
		] );

		await page.goto( '/' );

		const first = await getTitles( page, 'first-loop' );
		const second = await getTitles( page, 'second-loop' );

		// The second loop's own settings still apply.
		expect( second ).toHaveLength( 3 );
		expect( second[ 0 ] ).toBe( oldest.title.rendered );
		expect( second ).not.toContain( first[ 0 ] );

		// The third starts again from the main query, like the first.
		expect( await getTitles( page, 'third-loop' ) ).toEqual( first );
	} );

	test( 'the next loop keeps the page being viewed', async ( {
		page,
		requestUtils,
	} ) => {
		await saveHomeTemplate( requestUtils, [
			inheritedLoop( 'plain-loop' ),
		] );
		await page.goto( '/?paged=2' );
		const pageTwo = await getTitles( page, 'plain-loop' );
		expect( pageTwo.length ).toBeGreaterThan( 0 );

		// "Hide on paginated pages" runs the first loop's query for page 1.
		await saveHomeTemplate( requestUtils, [
			inheritedLoop( 'first-loop', { perPage: 2, hideOnPaged: true } ),
			inheritedLoop( 'plain-loop' ),
		] );
		await page.goto( '/?paged=2' );

		expect( await getTitles( page, 'first-loop' ) ).toHaveLength( 0 );
		expect( await getTitles( page, 'plain-loop' ) ).toEqual( pageTwo );
	} );
} );
