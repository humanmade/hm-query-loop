/**
 * Preview each Query Loop's posts as the front end shows them.
 *
 * Core's Post Template fetches its own posts from the REST API, so a preview
 * can't see what the loops before it showed, and "Exclude already displayed
 * posts" has no effect in the editor. Instead, the post's Query Loops are sent
 * to the plugin's preview endpoint, which renders them in order as the front
 * end does and returns the posts each one showed. Each Post Template then
 * fetches exactly those posts.
 *
 * The same goes for the Query Loops of an archive template, which the endpoint
 * previews with an archive the template is used for.
 *
 * Until a loop has a result, its Post Template previews as core would have.
 * While a change is on its way to the preview, the loops it may affect are
 * marked as updating.
 */

/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { createBlock, serialize } from '@wordpress/blocks';
import { createHigherOrderComponent } from '@wordpress/compose';
import {
	createReduxStore,
	register,
	useDispatch,
	useRegistry,
	useSelect,
} from '@wordpress/data';
import { useEffect, useMemo } from '@wordpress/element';
import { addFilter } from '@wordpress/hooks';
import { registerPlugin } from '@wordpress/plugins';

/**
 * How long to wait after the last change before asking for a new preview.
 *
 * @type {number}
 */
const DEBOUNCE_MS = 500;

/**
 * The most posts the REST API returns in one request.
 *
 * @type {number}
 */
const MAX_PER_PAGE = 100;

/**
 * Slugs of the templates that show an archive.
 *
 * The endpoint decides whether it can preview one; this only saves asking
 * about templates it never can, such as search or single.
 *
 * @type {RegExp}
 */
const ARCHIVE_TEMPLATE =
	/^(home|index|front-page|(archive|category|tag|taxonomy)(-.+)?)$/;

/**
 * Loop requests, cached by block object.
 *
 * Block objects are replaced, never changed, when a block is edited, so a
 * loop that hasn't changed isn't serialized again.
 *
 * @type {WeakMap<Object, string>}
 */
const loopRequests = new WeakMap();

/**
 * Find the Post Templates in a block's inner blocks, at any depth.
 *
 * @param {Object[]} blocks Blocks.
 * @return {Object[]} Post Template blocks, in order.
 */
const findPostTemplates = ( blocks ) =>
	blocks.flatMap( ( block ) =>
		block.name === 'core/post-template'
			? [ block ]
			: findPostTemplates( block.innerBlocks )
	);

/**
 * Serialize the parts of a Query Loop that decide which posts it shows.
 *
 * That is its query, its queryId (which keys exclusions and post template
 * windows), its namespace (block variations such as Advanced Query Loop
 * apply their query settings by it), the plugin's settings, and each Post
 * Template's per-template count. Anything else, such as how each post is displayed, doesn't change
 * the result, so editing it neither sends a request nor makes the loop's
 * preview out of date.
 *
 * @param {Object} block Query Loop block.
 * @return {string} Serialized block.
 */
const serializeLoop = ( block ) => {
	if ( ! loopRequests.has( block ) ) {
		const { query, queryId, namespace, hmQueryLoop } = block.attributes;
		const postTemplates = findPostTemplates( block.innerBlocks ).map(
			( postTemplate ) =>
				createBlock( 'core/post-template', {
					hmQueryLoop: postTemplate.attributes.hmQueryLoop,
				} )
		);

		loopRequests.set(
			block,
			serialize(
				createBlock(
					'core/query',
					{ query, queryId, namespace, hmQueryLoop },
					postTemplates
				)
			)
		);
	}
	return loopRequests.get( block );
};

const DEFAULT_STATE = {
	// Posts per loop client ID, from the last preview.
	posts: {},
	// The type of those posts, for a template's inherited loops.
	postTypes: {},
	// What the last preview was for: a post or template, its loops, and their
	// requests, in order.
	previewed: { target: null, clientIds: [], requests: [] },
	// The archive a template was last previewed with.
	context: null,
	// The term chosen to preview each template with, by template slug.
	terms: {},
	// Loops whose posts may change once the pending preview arrives.
	updating: {},
};

export const store = createReduxStore( 'hm-query-loop/preview', {
	reducer( state = DEFAULT_STATE, action ) {
		switch ( action.type ) {
			case 'SET_PREVIEW':
				return {
					...state,
					posts: action.posts,
					postTypes: action.postTypes,
					previewed: action.previewed,
					context: action.context,
					updating: {},
				};
			case 'SET_TERM':
				return {
					...state,
					terms: { ...state.terms, [ action.template ]: action.term },
				};
			case 'SET_UPDATING':
				return { ...state, updating: action.updating };
			default:
				return state;
		}
	},
	actions: {
		/**
		 * Store the posts each loop showed in a preview.
		 *
		 * @param {Object}   previewed           What was sent.
		 * @param {string}   previewed.target    Post or template, as a key.
		 * @param {string[]} previewed.clientIds Query Loops.
		 * @param {string[]} previewed.requests  Their requests.
		 * @param {Object}   response            The endpoint's response.
		 * @return {Object} Action.
		 */
		setPreview: ( previewed, response ) => {
			const byClientId = ( values ) =>
				Object.fromEntries(
					previewed.clientIds.map( ( clientId, i ) => [
						clientId,
						values?.[ i ] ?? null,
					] )
				);

			return {
				type: 'SET_PREVIEW',
				posts: byClientId( response?.loops ),
				postTypes: byClientId( response?.post_types ),
				previewed,
				context: response?.context ?? null,
			};
		},

		/**
		 * Choose the term to preview a template with.
		 *
		 * @param {string} template Template slug.
		 * @param {number} term     Term ID.
		 * @return {Object} Action.
		 */
		setTemplateTerm: ( template, term ) => ( {
			type: 'SET_TERM',
			template,
			term,
		} ),

		/**
		 * Mark the loops whose posts may change.
		 *
		 * @param {string[]} clientIds Query Loops.
		 * @return {Object} Action.
		 */
		setUpdating: ( clientIds ) => ( {
			type: 'SET_UPDATING',
			updating: Object.fromEntries(
				clientIds.map( ( clientId ) => [ clientId, true ] )
			),
		} ),
	},
	selectors: {
		/**
		 * Get the loops and requests the last preview was for.
		 *
		 * @param {Object} state Store state.
		 * @return {{target: string, clientIds: string[], requests: string[]}} Post or template, loops and requests.
		 */
		getPreviewed( state ) {
			return state.previewed;
		},

		/**
		 * Whether a Query Loop's posts may change once a pending preview arrives.
		 *
		 * @param {Object} state    Store state.
		 * @param {string} clientId Query Loop client ID.
		 * @return {boolean} Whether the loop is updating.
		 */
		isLoopUpdating( state, clientId ) {
			return !! state.updating[ clientId ];
		},

		/**
		 * Get the posts a Query Loop showed in the last preview.
		 *
		 * While a newer preview is on its way, this is the last one's result,
		 * so the editor doesn't fall back to core's preview in between.
		 *
		 * @param {Object} state    Store state.
		 * @param {string} clientId Query Loop client ID.
		 * @return {number[]|null} Post IDs, or null if the loop has no preview.
		 */
		getLoopPosts( state, clientId ) {
			return state.posts[ clientId ] ?? null;
		},

		/**
		 * Get the type of the posts in an inherited loop's preview.
		 *
		 * @param {Object} state    Store state.
		 * @param {string} clientId Query Loop client ID.
		 * @return {string|null} Post type, or null if the loop isn't inherited or has no preview.
		 */
		getLoopPostType( state, clientId ) {
			return state.postTypes[ clientId ] ?? null;
		},

		/**
		 * Get the archive a template was last previewed with.
		 *
		 * @param {Object} state Store state.
		 * @return {Object|null} Archive, as the endpoint describes it.
		 */
		getContext( state ) {
			return state.context;
		},

		/**
		 * Get the term chosen to preview a template with.
		 *
		 * @param {Object} state    Store state.
		 * @param {string} template Template slug.
		 * @return {number|null} Term ID, or null for the endpoint's default.
		 */
		getTemplateTerm( state, template ) {
			return state.terms[ template ] ?? null;
		},
	},
} );

register( store );

/**
 * Get the slug of the archive template being edited.
 *
 * @param {Function} select Data store selector.
 * @return {string|null} Template slug, or null if something else is being edited.
 */
export const getArchiveTemplate = ( select ) => {
	const editor = select( 'core/editor' );

	if ( editor?.getCurrentPostType() !== 'wp_template' ) {
		return null;
	}

	const slug = editor.getCurrentPostAttribute( 'slug' );
	return ARCHIVE_TEMPLATE.test( slug ) ? slug : null;
};

/**
 * Keep the preview up to date with the post's or template's Query Loops.
 *
 * @return {null} Renders nothing.
 */
const PreviewSync = () => {
	// Two selectors, each returning a value that stays equal while nothing
	// it depends on changes, so typing elsewhere doesn't re-render this.
	const postId = useSelect( ( select ) => {
		const editor = select( 'core/editor' );
		const id = editor?.getCurrentPostId();

		// Templates and template parts have string IDs, as a rule.
		return Number.isInteger( id ) &&
			editor.getCurrentPostType() !== 'wp_template'
			? id
			: null;
	}, [] );
	const template = useSelect( getArchiveTemplate, [] );
	const termId = useSelect(
		( select ) => select( store ).getTemplateTerm( template ),
		[ template ]
	);

	const loops = useSelect( ( select ) => {
		const { getBlock, getBlocksByName, getBlockParentsByBlockName } =
			select( 'core/block-editor' );

		// With "Show template" on, the template's blocks are in the editor
		// too. Only the post's own loops are previewed, so the preview is the
		// same either way; sites record what a template shows with the
		// hm_query_loop_before_editor_preview action. An archive template
		// being edited itself has all of its loops previewed.
		const showsTemplate =
			! getArchiveTemplate( select ) &&
			getBlocksByName( 'core/post-content' ).length > 0;

		return (
			getBlocksByName( 'core/query' )
				// Loops nested in another loop render as part of it.
				.filter(
					( clientId ) =>
						getBlockParentsByBlockName( clientId, 'core/query' )
							.length === 0 &&
						( ! showsTemplate ||
							getBlockParentsByBlockName(
								clientId,
								'core/post-content'
							).length > 0 )
				)
				.map( getBlock )
				.filter( Boolean )
		);
	}, [] );

	const registry = useRegistry();
	const { setPreview, setUpdating } = useDispatch( store );

	const clientIds = useMemo(
		() => loops.map( ( block ) => block.clientId ),
		[ loops ]
	);
	const requests = useMemo( () => loops.map( serializeLoop ), [ loops ] );
	const target = JSON.stringify(
		template
			? { template, ...( termId ? { term_id: termId } : {} ) }
			: { post_id: postId }
	);
	const key = JSON.stringify( [ target, clientIds, requests ] );

	useEffect( () => {
		if ( ! ( postId || template ) || ! requests.length ) {
			return;
		}

		// A loop's posts depend on its own request and on the loops before
		// it, so everything from the first difference from the last preview
		// on may change: that loop, any later loop that changed too, and any
		// later loop excluding posts the loops before it showed.
		const previewed = registry.select( store ).getPreviewed();
		const isChanged = ( i ) =>
			previewed.target !== target ||
			previewed.clientIds[ i ] !== clientIds[ i ] ||
			previewed.requests[ i ] !== requests[ i ];
		const firstChanged = requests.findIndex( ( request, i ) =>
			isChanged( i )
		);

		// Back to what was last previewed, as after an undo: nothing to fetch.
		if ( firstChanged === -1 ) {
			setUpdating( [] );
			return;
		}

		setUpdating(
			clientIds.filter(
				( clientId, i ) =>
					i >= firstChanged &&
					( loops[ i ].attributes.query?.inherit
						? // In a post, inherited loops keep core's preview, so
						  // never change here. In a template, each re-runs the
						  // main query as the last one left it.
						  !! template
						: isChanged( i ) ||
						  loops[ i ].attributes.hmQueryLoop?.excludeDisplayed )
			)
		);

		// Stops the browser waiting on a request a newer one replaces. The
		// server may still finish rendering it.
		const controller = new AbortController();

		const timer = setTimeout( () => {
			apiFetch( {
				path: '/hm-query-loop/v1/preview',
				method: 'POST',
				data: { ...JSON.parse( target ), blocks: requests },
				signal: controller.signal,
			} )
				.then( ( response ) => {
					if ( ! controller.signal.aborted ) {
						setPreview( { target, clientIds, requests }, response );
					}
				} )
				.catch( () => {
					// Keep the last preview. A request is only aborted for a
					// newer one, which marks the loops it may change itself.
					if ( ! controller.signal.aborted ) {
						setUpdating( [] );
					}
				} );
		}, DEBOUNCE_MS );

		return () => {
			clearTimeout( timer );
			controller.abort();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ key ] );

	return null;
};

registerPlugin( 'hm-query-loop-preview', { render: PreviewSync } );

/**
 * Fetch a Post Template's posts from the loop's preview.
 *
 * Applied before the plugin's other Post Template filters, so they still see
 * the loop's own query; only core's fetch is changed.
 */
const withLoopPreview = createHigherOrderComponent( ( BlockEdit ) => {
	return ( props ) => {
		if ( props.name !== 'core/post-template' ) {
			return <BlockEdit { ...props } />;
		}

		return <PostTemplateWithPreview BlockEdit={ BlockEdit } { ...props } />;
	};
}, 'withLoopPreview' );

/**
 * Render a Post Template with its loop's previewed posts.
 *
 * Its own component so the hooks run only for Post Templates.
 *
 * @param {Object}    props           Block edit props.
 * @param {Component} props.BlockEdit The wrapped block edit component.
 * @return {Element} The Post Template.
 */
function PostTemplateWithPreview( { BlockEdit, ...props } ) {
	const { clientId, context } = props;

	const { posts, postType } = useSelect(
		( select ) => {
			const parents = select(
				'core/block-editor'
			).getBlockParentsByBlockName( clientId, 'core/query' );

			// Only top-level loops are previewed.
			if ( parents.length !== 1 ) {
				return { posts: null, postType: null };
			}
			const { getLoopPosts, getLoopPostType } = select( store );
			return {
				posts: getLoopPosts( parents[ 0 ] ),
				postType: getLoopPostType( parents[ 0 ] ),
			};
		},
		[ clientId ]
	);

	const postsKey = posts?.join( ',' );

	const previewContext = useMemo( () => {
		// An inherited loop's preview has a post type. Without one, its last
		// result is from before it was switched to inherit, so out of date.
		if ( ! posts || ( context.query?.inherit && ! postType ) ) {
			return context;
		}

		// The REST API returns at most 100 posts at once.
		const include = posts.slice( 0, MAX_PER_PAGE );

		// Ask for exactly these posts, in this order. Everything else in the
		// loop's query has already been applied to choose them.
		return {
			...context,
			query: {
				postType: postType ?? context.query?.postType,
				perPage: Math.max( include.length, 1 ),
				offset: 0,
				order: 'asc',
				orderBy: 'include',
				// An empty include would fetch every post.
				include: include.length ? include : [ 0 ],
			},
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ context, postsKey, postType ] );

	return <BlockEdit { ...props } context={ previewContext } />;
}

// Priority 5: run first, so the HOC sits closest to core's Post Template.
addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-loop-preview',
	withLoopPreview,
	5
);

/**
 * Mark a Query Loop as busy while its posts are updating.
 *
 * On the loop's own block wrapper, through `editor.BlockListBlock`, so no
 * element is added around it. The loop, not its Post Templates, because
 * themes may lay a Post Template and its posts out with `display: contents`,
 * which leaves no box to dim; the loop's wrapper is the nearest that has one.
 */
const withUpdatingState = createHigherOrderComponent( ( BlockListBlock ) => {
	return ( props ) => {
		if ( props.name !== 'core/query' ) {
			return <BlockListBlock { ...props } />;
		}

		return (
			<QueryListBlock BlockListBlock={ BlockListBlock } { ...props } />
		);
	};
}, 'withUpdatingState' );

/**
 * Render a Query Loop's block wrapper, marked as busy while updating.
 *
 * Its own component so the hook runs only for Query Loops.
 *
 * @param {Object}    props                Block list block props.
 * @param {Component} props.BlockListBlock The wrapped block list block.
 * @return {Element} The Query Loop's block wrapper.
 */
function QueryListBlock( { BlockListBlock, ...props } ) {
	const { clientId, className, wrapperProps } = props;

	const isUpdating = useSelect(
		( select ) => select( store ).isLoopUpdating( clientId ),
		[ clientId ]
	);

	if ( ! isUpdating ) {
		return <BlockListBlock { ...props } />;
	}

	return (
		<BlockListBlock
			{ ...props }
			className={ [ className, 'is-hm-query-loop-updating' ]
				.filter( Boolean )
				.join( ' ' ) }
			wrapperProps={ { ...wrapperProps, 'aria-busy': true } }
		/>
	);
}

addFilter(
	'editor.BlockListBlock',
	'hm-query-loop/with-updating-state',
	withUpdatingState
);
