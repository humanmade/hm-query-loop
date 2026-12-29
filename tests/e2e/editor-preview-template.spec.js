/**
 * Tests for the editor preview of templates.
 *
 * In the site editor, each loop of a template shows the posts a visitor to a
 * page using that template sees.
 */
const { test, expect } = require( './fixtures' );

const PREVIEW_PATH = '/hm-query-loop/v1/preview';
const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8889';

/**
 * Serialize a Query Loop showing post titles.
 *
 * @param {Object} query       Query attribute, added to the defaults.
 * @param {Object} hmQueryLoop Plugin settings.
 * @return {string} Block markup.
 */
const queryLoop = ( query, hmQueryLoop = {} ) =>
	`<!-- wp:query ${ JSON.stringify( {
		query: {
			perPage: 3,
			postType: 'post',
			order: 'desc',
			orderBy: 'date',
			...query,
		},
		hmQueryLoop,
	} ) } --><div class="wp-block-query"><!-- wp:post-template -->` +
	'<!-- wp:post-title /-->' +
	'<!-- /wp:post-template --></div><!-- /wp:query -->';

/**
 * Read the post titles each Query Loop in a document shows.
 *
 * Visible posts only: in the editor, the Post Template keeps a hidden preview
 * of the active post next to its editable blocks.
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
 * Read the post titles each loop shows a logged-out visitor.
 *
 * @param {import('@playwright/test').Browser} browser Browser.
 * @param {string}                             url     URL to visit.
 * @return {Promise<string[][]>} Titles per loop.
 */
const visitorTitles = async ( browser, url ) => {
	const context = await browser.newContext( {
		storageState: { cookies: [], origins: [] },
	} );
	const page = await context.newPage();
	await page.goto( url );
	const titles = await loopTitles( page.locator( 'body' ) );
	await context.close();
	return titles;
};

test.describe( 'Editor preview of templates', () => {
	const created = [];
	const categories = {};

	/**
	 * Create something to be deleted after the tests.
	 *
	 * @param {Object} requestUtils Request utilities.
	 * @param {string} path         REST collection.
	 * @param {Object} data         Data.
	 * @return {Promise<Object>} What was created.
	 */
	const create = async ( requestUtils, path, data ) => {
		const item = await requestUtils.rest( { path, method: 'POST', data } );
		created.unshift( `${ path }/${ item.id }` );
		return item;
	};

	/**
	 * Customize a template for one test.
	 *
	 * @param {Object}   requestUtils Request utilities.
	 * @param {string}   slug         Template slug.
	 * @param {string}   content      Template content.
	 * @param {Function} run          Test body.
	 */
	const withTemplate = async ( requestUtils, slug, content, run ) => {
		const template = await requestUtils.createTemplate( 'wp_template', {
			slug,
			title: slug,
			content,
		} );
		try {
			await run( template );
		} finally {
			await requestUtils.rest( {
				path: `/wp/v2/templates/${ template.id }`,
				method: 'DELETE',
				params: { force: true },
			} );
		}
	};

	const preview = ( requestUtils, data ) =>
		requestUtils.rest( { path: PREVIEW_PATH, method: 'POST', data } );

	const inherited = ( perPage, settings = {} ) =>
		queryLoop( { inherit: true }, { perPage, ...settings } );

	const other = ( excludeDisplayed = true ) =>
		queryLoop(
			{
				inherit: false,
				taxQuery: { category: [ categories.other.id ] },
			},
			{ excludeDisplayed }
		);

	test.beforeAll( async ( { requestUtils } ) => {
		for ( const key of [ 'main', 'other' ] ) {
			categories[ key ] = await create(
				requestUtils,
				'/wp/v2/categories',
				{
					name: `Template preview ${ key }`,
				}
			);
		}

		// Newest first: 1-6 are in the main category, 3-9 in the other. Old
		// enough that no other test's loops show them, and titled to sort
		// in the middle of the test posts, away from what A-Z and Z-A loops show.
		for ( let i = 1; i <= 9; i++ ) {
			await create( requestUtils, '/wp/v2/posts', {
				title: `Post 3 archive preview ${ i }`,
				status: 'publish',
				date: `2002-01-${ 20 - i }T00:00:00`,
				categories: [
					...( i <= 6 ? [ categories.main.id ] : [] ),
					...( i >= 3 ? [ categories.other.id ] : [] ),
				],
			} );
		}

		// Newer than the rest, but not for visitors.
		await create( requestUtils, '/wp/v2/posts', {
			title: 'Post 3 archive preview private',
			status: 'private',
			date: '2002-01-25T00:00:00',
			categories: [ categories.main.id, categories.other.id ],
		} );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		for ( const path of created ) {
			await requestUtils.rest( {
				path,
				method: 'DELETE',
				// Users can't be deleted without saying who gets their posts.
				params: { force: true, reassign: 1 },
			} );
		}
	} );

	const titled = ( ...numbers ) =>
		numbers.map( ( i ) => `Post 3 archive preview ${ i }` );

	test( 'shows an inherited loop, and one excluding its posts, as a visitor sees them', async ( {
		browser,
		blockEditor,
		editor,
		requestUtils,
	} ) => {
		const { slug, link } = categories.main;

		await withTemplate(
			requestUtils,
			`category-${ slug }`,
			inherited( 4 ) + other(),
			async () => {
				const expected = [ titled( 1, 2, 3, 4 ), titled( 5, 6, 7 ) ];
				expect( await visitorTitles( browser, link ) ).toEqual(
					expected
				);

				await blockEditor.visitSiteEditor( `category-${ slug }` );
				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( expected );
			}
		);
	} );

	test( 'updates later loops when an inherited loop changes', async ( {
		blockEditor,
		editor,
		page,
		requestUtils,
	} ) => {
		const { slug } = categories.main;

		await withTemplate(
			requestUtils,
			`category-${ slug }`,
			inherited( 4 ) + other(),
			async () => {
				await blockEditor.visitSiteEditor( `category-${ slug }` );
				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( [ titled( 1, 2, 3, 4 ), titled( 5, 6, 7 ) ] );

				await page.evaluate( () => {
					const { select, dispatch } = window.wp.data;
					const [ first ] =
						select( 'core/block-editor' ).getBlocksByName(
							'core/query'
						);
					dispatch( 'core/block-editor' ).updateBlockAttributes(
						first,
						{
							hmQueryLoop: { perPage: 2 },
						}
					);
				} );

				const loops = editor.canvas.locator( '.wp-block-query' );
				await expect( loops.nth( 0 ) ).toHaveAttribute(
					'aria-busy',
					'true'
				);
				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( [ titled( 1, 2 ), titled( 3, 4, 5 ) ] );
				await expect( loops.nth( 0 ) ).not.toHaveAttribute(
					'aria-busy'
				);
			}
		);
	} );

	test( 'shows both of two inherited loops, even with the same posts', async ( {
		browser,
		requestUtils,
	} ) => {
		const { slug, link } = categories.main;

		for ( const content of [
			[ inherited( 3 ), inherited( 3 ) ],
			[ inherited( 3 ), inherited( 3, { excludeDisplayed: true } ) ],
		] ) {
			await withTemplate(
				requestUtils,
				`category-${ slug }`,
				content.join( '' ),
				async () => {
					const visitor = await visitorTitles( browser, link );
					const { loops } = await preview( requestUtils, {
						template: `category-${ slug }`,
						blocks: content,
					} );

					const titles = await Promise.all(
						loops.map( ( ids ) =>
							Promise.all(
								ids.map(
									async ( id ) =>
										(
											await requestUtils.rest( {
												path: `/wp/v2/posts/${ id }`,
											} )
										).title.rendered
								)
							)
						)
					);
					expect( titles ).toEqual( visitor );
					expect( titles[ 1 ] ).toHaveLength( 3 );
				}
			);
		}
	} );

	test( 'includes loops in template parts, in document order', async ( {
		browser,
		blockEditor,
		editor,
		requestUtils,
	} ) => {
		const { slug, link } = categories.main;
		const part = await requestUtils.createTemplate( 'wp_template_part', {
			slug: 'preview-part',
			title: 'Preview part',
			area: 'uncategorized',
			content: inherited( 2 ),
		} );

		try {
			await withTemplate(
				requestUtils,
				`category-${ slug }`,
				'<!-- wp:template-part {"slug":"preview-part","theme":"twentytwentyfive"} /-->' +
					other(),
				async () => {
					const expected = [ titled( 1, 2 ), titled( 3, 4, 5 ) ];
					expect( await visitorTitles( browser, link ) ).toEqual(
						expected
					);
					await blockEditor.visitSiteEditor( `category-${ slug }` );
					await expect
						.poll( () => loopTitles( editor.canvas ), {
							timeout: 20000,
						} )
						.toEqual( expected );
				}
			);
		} finally {
			await requestUtils.rest( {
				path: `/wp/v2/template-parts/${ part.id }`,
				method: 'DELETE',
				params: { force: true },
			} );
		}
	} );

	test( 'lets the previewed term of a general template be chosen', async ( {
		blockEditor,
		editor,
		page,
		requestUtils,
	} ) => {
		await withTemplate(
			requestUtils,
			'category',
			inherited( 4 ) + other(),
			async () => {
				await blockEditor.visitSiteEditor( 'category' );
				await blockEditor.openSettingsSidebar();
				await page
					.getByRole( 'tab', { name: 'Template', exact: true } )
					.click();
				await blockEditor.expandPanel( 'Template preview' );

				const picker = page.getByRole( 'combobox', {
					name: 'Show posts from',
				} );
				await picker.click();
				await picker.fill( 'Template preview main' );
				await page
					.getByRole( 'option', { name: 'Template preview main' } )
					.click();

				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( [ titled( 1, 2, 3, 4 ), titled( 5, 6, 7 ) ] );

				// Choosing what to preview isn't an edit to the template.
				expect(
					await page.evaluate( () =>
						window.wp.data
							.select( 'core/editor' )
							.isEditedPostDirty()
					)
				).toBe( false );
			}
		);
	} );

	test( 'previews a template for an author, a month, or whatever else it is used for', async ( {
		blockEditor,
		browser,
		editor,
		page,
		requestUtils,
	} ) => {
		const author = await create( requestUtils, '/wp/v2/users', {
			username: 'template-preview-writer',
			name: 'Template preview writer',
			password: 'template-preview-writer',
			email: 'template-preview-writer@example.org',
			roles: [ 'author' ],
		} );
		for ( const i of [ 1, 2 ] ) {
			await create( requestUtils, '/wp/v2/posts', {
				title: `Post 3 by the writer ${ i }`,
				status: 'publish',
				date: `2002-02-0${ i }T00:00:00`,
				author: author.id,
			} );
		}

		await withTemplate(
			requestUtils,
			'archive',
			inherited( 4 ) + other(),
			async () => {
				const byWriter = [
					[ 'Post 3 by the writer 2', 'Post 3 by the writer 1' ],
					titled( 3, 4, 5 ),
				];
				const inJanuary = [ titled( 1, 2, 3, 4 ), titled( 5, 6, 7 ) ];
				expect( await visitorTitles( browser, author.link ) ).toEqual(
					byWriter
				);
				expect(
					await visitorTitles( browser, `${ BASE_URL }/?m=200201` )
				).toEqual( inJanuary );

				await blockEditor.visitSiteEditor( 'archive' );
				await blockEditor.openSettingsSidebar();
				await page
					.getByRole( 'tab', { name: 'Template', exact: true } )
					.click();
				await blockEditor.expandPanel( 'Template preview' );

				const kind = page.getByRole( 'combobox', {
					name: 'Preview as',
				} );
				const picker = page.getByRole( 'combobox', {
					name: 'Show posts from',
				} );
				const choose = async ( name ) => {
					await picker.click();
					await picker.fill( name );
					await page.getByRole( 'option', { name } ).click();
				};
				const expectPreview = ( expected ) =>
					expect
						.poll( () => loopTitles( editor.canvas ), {
							timeout: 20000,
						} )
						.toEqual( expected );

				await kind.selectOption( 'Author' );
				await expect( picker ).toHaveValue( 'admin' );
				await choose( 'Template preview writer' );
				await expectPreview( byWriter );

				await kind.selectOption( 'Date' );
				await expect( picker ).toHaveValue( /\d{4}$/ );
				await choose( 'January 2002' );
				await expectPreview( inJanuary );
			}
		);
	} );

	test( 'previews the template of a single post as on that post', async ( {
		blockEditor,
		browser,
		editor,
		requestUtils,
	} ) => {
		const [ post ] = await requestUtils.rest( {
			path: '/wp/v2/posts',
			params: { search: titled( 4 )[ 0 ] },
		} );
		const template = `single-post-${ post.slug }`;
		// Related posts, without the one being viewed, then more of them.
		const related = {
			inherit: false,
			taxQuery: { category: [ categories.main.id ] },
			excludeCurrent: true,
		};
		const loops = [
			queryLoop( related ),
			queryLoop( related, { excludeDisplayed: true } ),
		];
		const expected = [ titled( 1, 2, 3 ), titled( 5, 6 ) ];

		await withTemplate(
			requestUtils,
			template,
			loops.join( '' ),
			async () => {
				expect( await visitorTitles( browser, post.link ) ).toEqual(
					expected
				);
				await blockEditor.visitSiteEditor( template );
				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( expected );
			}
		);

		// The template for every post, with this post chosen.
		const response = await preview( requestUtils, {
			template: 'single',
			preview_as: { type: 'post', id: post.id },
			blocks: loops,
		} );
		expect( response.context ).toMatchObject( {
			type: 'post',
			id: post.id,
			can_choose: true,
		} );
		expect( response.loops.map( ( ids ) => ids.length ) ).toEqual( [
			3, 2,
		] );
		expect( response.loops.flat() ).not.toContain( post.id );
	} );

	test( 'previews search results, of any post type, for a search term', async ( {
		blockEditor,
		browser,
		editor,
		page,
		requestUtils,
	} ) => {
		const term = "Template preview's needle";
		for ( const [ path, title, date ] of [
			[ '/wp/v2/pages', `${ term } page`, '2002-02-03T00:00:00' ],
			[ '/wp/v2/posts', `${ term } post 1`, '2002-02-02T00:00:00' ],
			[ '/wp/v2/posts', `${ term } post 2`, '2002-02-01T00:00:00' ],
		] ) {
			await create( requestUtils, path, {
				title,
				date,
				status: 'publish',
			} );
		}

		await withTemplate(
			requestUtils,
			'search',
			inherited( 2 ) + inherited( 2, { excludeDisplayed: true } ),
			async () => {
				const visitor = await visitorTitles(
					browser,
					`/?s=${ encodeURIComponent( term ) }`
				);
				// Pages and posts together, in one loop.
				expect( visitor.flat() ).toHaveLength( 3 );
				expect( visitor[ 0 ].join() ).toContain( 'page' );
				expect( visitor[ 0 ].join() ).toContain( 'post' );

				await blockEditor.visitSiteEditor( 'search' );
				await blockEditor.openSettingsSidebar();
				await page
					.getByRole( 'tab', { name: 'Template', exact: true } )
					.click();
				await blockEditor.expandPanel( 'Template preview' );

				const input = page.getByRole( 'textbox', {
					name: 'Search term',
				} );
				await expect( input ).toHaveValue( '' );
				await input.fill( term );

				await expect
					.poll( () => loopTitles( editor.canvas ), {
						timeout: 20000,
					} )
					.toEqual( visitor );
				await expect( input ).toHaveValue( term );
			}
		);
	} );

	test( 'hides the preview panel after switching to a template with no loops', async ( {
		blockEditor,
		page,
		requestUtils,
	} ) => {
		const panel = page.getByRole( 'button', { name: 'Template preview' } );

		await withTemplate(
			requestUtils,
			'tag',
			'<!-- wp:paragraph --><p>No loops here</p><!-- /wp:paragraph -->',
			() =>
				withTemplate(
					requestUtils,
					'category',
					inherited( 4 ),
					async () => {
						await blockEditor.visitSiteEditor( 'category' );
						await blockEditor.openSettingsSidebar();
						await page
							.getByRole( 'tab', {
								name: 'Template',
								exact: true,
							} )
							.click();
						await expect( panel ).toBeVisible( { timeout: 20000 } );

						// Without reloading, as the preview store is kept.
						await page.evaluate( () => {
							const url = new URL( window.location.href );
							url.searchParams.set(
								'p',
								url.searchParams
									.get( 'p' )
									.replace( /category$/, 'tag' )
							);
							window.history.pushState( {}, '', url );
							window.dispatchEvent(
								new window.PopStateEvent( 'popstate' )
							);
						} );
						await page.waitForFunction(
							() =>
								window.wp.data
									.select( 'core/editor' )
									.getCurrentPostAttribute( 'slug' ) === 'tag'
						);
						await expect( panel ).toBeHidden();
					}
				)
		);
	} );

	test( 'only accepts a known type of thing to preview a template with', async ( {
		requestUtils,
	} ) => {
		const { id } = await create( requestUtils, '/wp/v2/categories', {
			name: 'Template preview chosen',
		} );
		const as = ( previewAs ) =>
			preview( requestUtils, {
				template: 'category',
				preview_as: previewAs,
				blocks: [ inherited( 4 ) ],
			} );

		const { context } = await as( { type: 'term', id } );
		expect( context ).toMatchObject( { type: 'term', id } );

		for ( const invalid of [ { type: 'nope', id }, { id } ] ) {
			await expect( as( invalid ) ).rejects.toMatchObject( {
				data: { status: 400 },
			} );
		}
	} );

	test( 'runs the main query of the home template as the blog home', async ( {
		requestUtils,
	} ) => {
		// The fixture leaves this category out of the main query if is_home().
		const { id: category } = await create(
			requestUtils,
			'/wp/v2/categories',
			{ name: 'Preview not home', slug: 'preview-not-home' }
		);
		const post = await create( requestUtils, '/wp/v2/posts', {
			title: 'Post 3 not on the home',
			status: 'publish',
			date: '2002-03-01T00:00:00',
			categories: [ category ],
		} );

		// Enough to reach every post. Twice, as each loop re-runs the query.
		const blocks = [ inherited( 100 ), inherited( 100 ) ];
		const home = await preview( requestUtils, {
			template: 'home',
			blocks,
		} );
		expect( home.context.type ).toBe( 'home' );
		for ( const loop of home.loops ) {
			expect( loop.length ).toBeGreaterThan( 0 );
			expect( loop ).not.toContain( post.id );
		}

		// The index template is previewed the same way, unless something else
		// is chosen.
		const index = await preview( requestUtils, {
			template: 'index',
			blocks,
		} );
		expect( index.context.type ).toBe( 'home' );
		expect( index.context.kinds[ 0 ].preview_as ).toEqual( {
			type: 'home',
		} );
		expect( index.loops[ 0 ] ).not.toContain( post.id );
		const chosen = await preview( requestUtils, {
			template: 'index',
			preview_as: { type: 'term', taxonomy: 'category', id: category },
			blocks,
		} );
		expect( chosen.loops ).toEqual( [ [ post.id ], [ post.id ] ] );

		// Other archives aren't the blog home.
		const archive = await preview( requestUtils, {
			template: 'category-preview-not-home',
			blocks,
		} );
		expect( archive.loops ).toEqual( [ [ post.id ], [ post.id ] ] );
	} );

	test( 'reports nothing for templates it cannot preview', async ( {
		requestUtils,
	} ) => {
		for ( const template of [ '404', 'category-no-such' ] ) {
			const response = await preview( requestUtils, {
				template,
				blocks: [ inherited( 4 ) ],
			} );
			expect( response.context ).toBeNull();
			expect( response.loops ).toEqual( [ null ] );
		}
	} );

	test( 'needs a post or a template, and permission to edit templates', async ( {
		playwright,
		requestUtils,
	} ) => {
		await expect(
			preview( requestUtils, { blocks: [ inherited( 4 ) ] } )
		).rejects.toMatchObject( { data: { status: 400 } } );

		// An author can edit posts, but not templates.
		const user = {
			username: 'template-preview-author',
			password: 'template-preview-author',
		};
		const author = await requestUtils.rest( {
			path: '/wp/v2/users',
			method: 'POST',
			data: {
				...user,
				email: 'template-preview-author@example.org',
				roles: [ 'author' ],
			},
		} );

		const context = await playwright.request.newContext( {
			baseURL: BASE_URL,
			storageState: { cookies: [], origins: [] },
		} );
		try {
			const request = {
				data: { template: 'category', blocks: [ inherited( 4 ) ] },
			};
			const url = `/index.php?rest_route=${ encodeURIComponent(
				PREVIEW_PATH
			) }`;
			expect( ( await context.post( url, request ) ).status() ).toBe(
				401
			);

			await context.post( '/wp-login.php', {
				form: { log: user.username, pwd: user.password },
			} );
			const nonce = await (
				await context.get(
					'/wp-admin/admin-ajax.php?action=rest-nonce'
				)
			).text();
			const headers = { 'X-WP-Nonce': nonce };
			expect(
				( await context.post( url, { ...request, headers } ) ).status()
			).toBe( 403 );
		} finally {
			await context.dispose();
			await requestUtils.rest( {
				path: `/wp/v2/users/${ author.id }`,
				method: 'DELETE',
				params: { force: true, reassign: 1 },
			} );
		}
	} );
} );
