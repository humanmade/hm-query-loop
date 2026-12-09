/**
 * Tests for the editor preview of each loop's posts.
 *
 * The preview endpoint renders a post's Query Loops in order, as the front
 * end does, and the editor shows each loop exactly the posts it reported.
 */
const { test, expect } = require( './fixtures' );

const PREVIEW_PATH = '/hm-query-loop/v1/preview';

// The fixture's posts share one post_date, and MySQL breaks that tie
// differently for different SQL: a visitor's query and an editor's (which
// adds private posts) can disagree. Titles are unique.
const ORDER = { order: 'asc', orderBy: 'title' };

/**
 * Serialize a non-inherited Query Loop showing post titles.
 *
 * @param {Object}  options                  Loop options.
 * @param {number}  options.perPage          Posts per page.
 * @param {boolean} options.excludeDisplayed Exclude posts shown by earlier loops.
 * @param {string}  options.preset           Query preset.
 * @param {number}  options.category         Only posts in this category.
 * @return {string} Block markup.
 */
const queryLoop = ( {
	perPage = 3,
	excludeDisplayed = false,
	preset,
	category,
} = {} ) => {
	const attributes = {
		query: {
			perPage,
			postType: 'post',
			inherit: false,
			...ORDER,
			...( preset ? { hmPreset: preset } : {} ),
			...( category ? { taxQuery: { category: [ category ] } } : {} ),
		},
		...( excludeDisplayed ? { hmQueryLoop: { excludeDisplayed } } : {} ),
	};

	return (
		`<!-- wp:query ${ JSON.stringify( attributes ) } -->` +
		'<div class="wp-block-query"><!-- wp:post-template -->' +
		'<!-- wp:post-title /-->' +
		'<!-- /wp:post-template --></div><!-- /wp:query -->'
	);
};

/**
 * The attributes for inserting a Query Loop in the editor.
 *
 * `query` replaces block.json's whole default, so postType must be given.
 *
 * @param {boolean} excludeDisplayed Exclude posts shown by earlier loops.
 * @return {Object} Block to insert.
 */
const queryLoopBlock = ( excludeDisplayed = false ) => ( {
	name: 'core/query',
	attributes: {
		query: { inherit: false, perPage: 3, postType: 'post', ...ORDER },
		hmQueryLoop: { excludeDisplayed },
	},
	innerBlocks: [
		{
			name: 'core/post-template',
			innerBlocks: [ { name: 'core/post-title' } ],
		},
	],
} );

test.describe( 'Editor preview endpoint', () => {
	/**
	 * Ask the endpoint for a preview of the given loops.
	 *
	 * @param {Object}   requestUtils Request utilities.
	 * @param {number}   postId       Post being edited.
	 * @param {string[]} blocks       Serialized loops.
	 * @return {Promise<Array>} Post IDs per loop.
	 */
	const preview = async ( requestUtils, postId, blocks ) => {
		const response = await requestUtils.rest( {
			path: PREVIEW_PATH,
			method: 'POST',
			data: { post_id: postId, blocks },
		} );
		return response.loops;
	};

	let page;
	const created = [];

	test.beforeAll( async ( { requestUtils } ) => {
		page = await requestUtils.createPage( {
			title: 'Editor preview endpoint',
			status: 'draft',
		} );
		created.push( `/wp/v2/pages/${ page.id }` );
	} );

	// Delete only what these tests made: other spec files run alongside.
	test.afterAll( async ( { requestUtils } ) => {
		for ( const path of created ) {
			await requestUtils.rest( {
				path,
				method: 'DELETE',
				params: { force: true },
			} );
		}
	} );

	test( 'excludes posts shown by earlier loops', async ( {
		requestUtils,
	} ) => {
		const [ first, second ] = await preview( requestUtils, page.id, [
			queryLoop(),
			queryLoop( { excludeDisplayed: true } ),
		] );

		expect( first ).toHaveLength( 3 );
		expect( second ).toHaveLength( 3 );
		expect( second.filter( ( id ) => first.includes( id ) ) ).toEqual( [] );

		// Without the exclusion, both loops show the same posts.
		const [ , unexcluded ] = await preview( requestUtils, page.id, [
			queryLoop(),
			queryLoop(),
		] );
		expect( unexcluded ).toEqual( first );
	} );

	test( 'applies query presets', async ( { requestUtils } ) => {
		const [ posts ] = await preview( requestUtils, page.id, [
			queryLoop( { preset: 'alphabetical_title_desc' } ),
		] );

		const titles = await Promise.all(
			posts.map( async ( id ) => {
				const post = await requestUtils.rest( {
					path: `/wp/v2/posts/${ id }`,
				} );
				return post.title.rendered;
			} )
		);
		// The loop's own order is A-Z; the preset's wins.
		expect( titles ).toEqual( [ 'Post 9', 'Post 8', 'Post 7' ] );
	} );

	test( 'leaves out posts visitors cannot see', async ( {
		requestUtils,
	} ) => {
		// In a category of their own, and dated long ago, so no other test's
		// loops can show them.
		const category = await requestUtils.rest( {
			path: '/wp/v2/categories',
			method: 'POST',
			data: { name: 'Editor preview private' },
		} );
		created.push( `/wp/v2/categories/${ category.id }` );

		const posts = {};
		for ( const status of [ 'publish', 'private' ] ) {
			posts[ status ] = await requestUtils.createPost( {
				title: `Editor preview ${ status } post`,
				status,
				categories: [ category.id ],
				date: '2001-01-01T00:00:00',
			} );
			created.push( `/wp/v2/posts/${ posts[ status ].id }` );
		}

		// The editing user can read the private post; a visitor cannot.
		const [ shown ] = await preview( requestUtils, page.id, [
			queryLoop( { category: category.id } ),
		] );
		expect( shown ).toEqual( [ posts.publish.id ] );
	} );

	test( 'excludes posts claimed on hm_query_loop_before_editor_preview', async ( {
		requestUtils,
	} ) => {
		const [ first ] = await preview( requestUtils, page.id, [
			queryLoop( { perPage: 1 } ),
		] );

		// tests/mu-plugins/test-editor-preview.php claims that same post
		// when the page has this title.
		const hookPage = await requestUtils.createPage( {
			title: 'Editor preview hook',
			status: 'draft',
		} );
		created.push( `/wp/v2/pages/${ hookPage.id }` );
		const [ posts ] = await preview( requestUtils, hookPage.id, [
			queryLoop( { excludeDisplayed: true } ),
		] );

		expect( posts ).toHaveLength( 3 );
		expect( posts ).not.toContain( first[ 0 ] );
	} );

	test( 'reports null for inherited loops and other blocks', async ( {
		requestUtils,
	} ) => {
		const loops = await preview( requestUtils, page.id, [
			'<!-- wp:paragraph --><p>Not a loop</p><!-- /wp:paragraph -->',
			'<!-- wp:query {"query":{"inherit":true}} --><div class="wp-block-query"></div><!-- /wp:query -->',
			queryLoop(),
		] );

		expect( loops[ 0 ] ).toBeNull();
		expect( loops[ 1 ] ).toBeNull();
		expect( loops[ 2 ] ).toHaveLength( 3 );
	} );

	test( 'requires permission to edit the post', async ( { playwright } ) => {
		const visitor = await playwright.request.newContext( {
			baseURL: process.env.WP_BASE_URL || 'http://localhost:8889',
		} );

		const response = await visitor.post(
			`/index.php?rest_route=${ encodeURIComponent( PREVIEW_PATH ) }`,
			{ data: { post_id: page.id, blocks: [ queryLoop() ] } }
		);
		expect( response.status() ).toBe( 401 );

		await visitor.dispose();
	} );
} );

test.describe( 'Editor preview', () => {
	/**
	 * Read the post titles each Query Loop in a document shows.
	 *
	 * Visible posts only: in the editor, the Post Template keeps a hidden
	 * preview of the active post next to its editable blocks.
	 *
	 * @param {import('@playwright/test').Locator} root Document root.
	 * @return {Promise<string[][]>} Titles per loop.
	 */
	const loopTitles = ( root ) =>
		root.locator( '.wp-block-query' ).evaluateAll( ( loops ) =>
			loops.map( ( loop ) =>
				Array.from( loop.querySelectorAll( '.wp-block-post' ) )
					.filter( ( post ) => post.checkVisibility() )
					.map( ( post ) =>
						post
							.querySelector( '.wp-block-post-title' )
							?.textContent.trim()
					)
			)
		);

	/**
	 * Whether the first two loops show three posts each, none shared.
	 *
	 * @param {import('@playwright/test').Locator} root Document root.
	 * @return {Promise<boolean>} Whether the second loop excludes the first's.
	 */
	const isExcluded = async ( root ) => {
		const [ first = [], second = [] ] = await loopTitles( root );
		return (
			first.length === 3 &&
			second.length === 3 &&
			second.every( ( title ) => ! first.includes( title ) )
		);
	};

	/**
	 * Count the preview requests a page sends.
	 *
	 * @param {import('@playwright/test').Page} page Page.
	 * @return {Object[]} Request bodies, filled in as requests are sent.
	 */
	const recordPreviewRequests = ( page ) => {
		const bodies = [];
		page.on( 'request', ( request ) => {
			if (
				decodeURIComponent( request.url() ).includes( PREVIEW_PATH )
			) {
				bodies.push( request.postDataJSON() );
			}
		} );
		return bodies;
	};

	test( 'shows each loop the posts the front end shows', async ( {
		admin,
		editor,
		page,
		blockEditor,
	} ) => {
		await admin.createNewPost( {
			postType: 'page',
			title: 'Editor preview test',
		} );
		await editor.insertBlock( queryLoopBlock() );
		await editor.insertBlock( queryLoopBlock( true ) );

		// The second loop leaves out the first loop's posts once the
		// preview arrives.
		await expect
			.poll( () => isExcluded( editor.canvas ), { timeout: 15000 } )
			.toBe( true );
		const editorTitles = await loopTitles( editor.canvas );

		await blockEditor.publishAndVisit();

		const frontendTitles = await loopTitles(
			page.locator( '.wp-block-post-content' )
		);
		expect( frontendTitles ).toEqual( editorTitles );
	} );

	test( 'updates a loop’s preview when its settings change', async ( {
		admin,
		editor,
		page,
	} ) => {
		await admin.createNewPost( {
			postType: 'page',
			title: 'Editor preview fallback test',
		} );
		await editor.insertBlock( queryLoopBlock() );
		await editor.insertBlock( queryLoopBlock( true ) );

		await expect
			.poll( () => isExcluded( editor.canvas ), { timeout: 15000 } )
			.toBe( true );

		// Turn the exclusion off: the second loop shows what the first does.
		await page.evaluate( () => {
			const { select, dispatch } = window.wp.data;
			const [ , second ] =
				select( 'core/block-editor' ).getBlocksByName( 'core/query' );
			dispatch( 'core/block-editor' ).updateBlockAttributes( second, {
				hmQueryLoop: { excludeDisplayed: false },
			} );
		} );

		await expect
			.poll(
				async () => {
					const [ first = [], second = [] ] = await loopTitles(
						editor.canvas
					);
					return first.length === 3 && second.join() === first.join();
				},
				{ timeout: 15000 }
			)
			.toBe( true );
	} );

	test( 'marks the loops a change may affect as updating until the preview arrives', async ( {
		admin,
		editor,
		page,
	} ) => {
		await admin.createNewPost( {
			postType: 'page',
			title: 'Editor preview updating test',
		} );
		await editor.insertBlock( queryLoopBlock() );
		await editor.insertBlock( queryLoopBlock( true ) );
		// Doesn't exclude, so no change above it can affect it.
		await editor.insertBlock( queryLoopBlock() );

		await expect
			.poll( () => isExcluded( editor.canvas ), { timeout: 15000 } )
			.toBe( true );

		const postTemplates = editor.canvas.locator(
			'.wp-block-post-template'
		);
		await expect( postTemplates ).toHaveCount( 3 );
		for ( let i = 0; i < 3; i++ ) {
			await expect( postTemplates.nth( i ) ).not.toHaveAttribute(
				'aria-busy'
			);
		}

		// Show one post fewer in the first loop.
		await page.evaluate( () => {
			const { select, dispatch } = window.wp.data;
			const editorStore = select( 'core/block-editor' );
			const [ first ] = editorStore.getBlocksByName( 'core/query' );
			dispatch( 'core/block-editor' ).updateBlockAttributes( first, {
				query: {
					...editorStore.getBlockAttributes( first ).query,
					perPage: 2,
				},
			} );
		} );

		// At once, before the debounced request is even sent.
		await expect( postTemplates.nth( 0 ) ).toHaveAttribute(
			'aria-busy',
			'true',
			{ timeout: 400 }
		);
		await expect( postTemplates.nth( 1 ) ).toHaveAttribute(
			'aria-busy',
			'true',
			{ timeout: 400 }
		);
		await expect( postTemplates.nth( 2 ) ).not.toHaveAttribute(
			'aria-busy'
		);

		// Cleared when the preview arrives, which the second loop shows.
		await expect( postTemplates.nth( 0 ) ).not.toHaveAttribute(
			'aria-busy',
			{ timeout: 15000 }
		);
		await expect( postTemplates.nth( 1 ) ).not.toHaveAttribute(
			'aria-busy'
		);
		await expect
			.poll(
				async () => ( await loopTitles( editor.canvas ) )[ 0 ].length
			)
			.toBe( 2 );
	} );

	test( 'keeps the preview, without a new request, for display-only edits', async ( {
		admin,
		editor,
		page,
	} ) => {
		await admin.createNewPost( {
			postType: 'page',
			title: 'Editor preview display edit test',
		} );
		await editor.insertBlock( queryLoopBlock() );
		await editor.insertBlock( queryLoopBlock( true ) );

		await expect
			.poll( () => isExcluded( editor.canvas ), { timeout: 15000 } )
			.toBe( true );

		const requests = recordPreviewRequests( page );

		// Change how the first loop shows its posts, not which it shows.
		await page.evaluate( () => {
			const { select, dispatch } = window.wp.data;
			const [ title ] =
				select( 'core/block-editor' ).getBlocksByName(
					'core/post-title'
				);
			dispatch( 'core/block-editor' ).updateBlockAttributes( title, {
				level: 3,
			} );
		} );

		// Past the debounce, the loops have kept their posts throughout.
		for ( let i = 0; i < 8; i++ ) {
			expect( await isExcluded( editor.canvas ) ).toBe( true );
			await page.waitForTimeout( 250 );
		}
		expect( requests ).toHaveLength( 0 );
	} );

	test( 'previews only the post’s own loops when the template is shown', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		// Pages can only use templates the theme registers, so this uses
		// Twenty Twenty-Five's "Page No Title", which no other test uses. The
		// page is assigned it first: once customized, the template is no
		// longer listed as one for pages.
		const testPage = await requestUtils.createPage( {
			title: 'Editor preview template test',
			status: 'draft',
			template: 'page-no-title',
			content: queryLoop( { excludeDisplayed: true } ),
		} );

		// Give it a loop of its own above the post content. Deleting the
		// customization restores the theme's template.
		const template = await requestUtils.createTemplate( 'wp_template', {
			slug: 'page-no-title',
			title: 'Page No Title',
			content:
				queryLoop() +
				'<!-- wp:post-content {"layout":{"type":"constrained"}} /-->',
		} );

		try {
			await admin.editPost( testPage.id );
			await page.evaluate( () =>
				window.wp.data
					.dispatch( 'core/editor' )
					.setRenderingMode( 'template-locked' )
			);

			const loops = editor.canvas.locator( '.wp-block-query' );
			await expect( loops ).toHaveCount( 2, { timeout: 15000 } );

			// Change the post's loop, so a preview is sent with the
			// template shown.
			const requests = recordPreviewRequests( page );
			await page.evaluate( () => {
				const { select, dispatch } = window.wp.data;
				const editorStore = select( 'core/block-editor' );
				const [ own ] = editorStore
					.getBlocksByName( 'core/query' )
					.filter(
						( clientId ) =>
							editorStore.getBlockParentsByBlockName(
								clientId,
								'core/post-content'
							).length > 0
					);
				dispatch( 'core/block-editor' ).updateBlockAttributes( own, {
					query: {
						...editorStore.getBlockAttributes( own ).query,
						perPage: 2,
					},
				} );
			} );

			await expect
				.poll( () => requests.length, { timeout: 15000 } )
				.toBeGreaterThan( 0 );
			for ( const body of requests ) {
				expect( body.blocks ).toHaveLength( 1 );
			}

			// So the template loop's posts weren't claimed: the post's loop
			// starts with the same posts.
			await expect
				.poll(
					async () => {
						const [ templateLoop = [], ownLoop = [] ] =
							await loopTitles( editor.canvas );
						return (
							ownLoop.length === 2 &&
							ownLoop.join() === templateLoop.slice( 0, 2 ).join()
						);
					},
					{ timeout: 15000 }
				)
				.toBe( true );
		} finally {
			await requestUtils.rest( {
				path: `/wp/v2/pages/${ testPage.id }`,
				method: 'DELETE',
				params: { force: true },
			} );
			await requestUtils.rest( {
				path: `/wp/v2/templates/${ template.id }`,
				method: 'DELETE',
				params: { force: true },
			} );
		}
	} );
} );
