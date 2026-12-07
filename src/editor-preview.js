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
 * Until a loop's result arrives, or while it is out of date, its Post
 * Template previews as core would have.
 */

/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';
import { serialize } from '@wordpress/blocks';
import { createHigherOrderComponent } from '@wordpress/compose';
import {
	createReduxStore,
	register,
	useDispatch,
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
 * Serialized blocks, cached by block object.
 *
 * Block objects are replaced, never changed, when a block is edited, so a
 * block that hasn't changed isn't serialized again.
 *
 * @type {WeakMap<Object, string>}
 */
const serializedBlocks = new WeakMap();

/**
 * Serialize a block, using the cached result if there is one.
 *
 * @param {Object} block Block.
 * @return {string} Serialized block.
 */
const serializeBlock = ( block ) => {
	if ( ! serializedBlocks.has( block ) ) {
		serializedBlocks.set( block, serialize( block ) );
	}
	return serializedBlocks.get( block );
};

const DEFAULT_STATE = {
	// Top-level Query Loops in document order, and their serialized blocks.
	clientIds: [],
	current: [],
	// The serialized blocks of the last preview, and the posts each loop showed.
	previewed: [],
	posts: [],
};

export const store = createReduxStore( 'hm-query-loop/preview', {
	reducer( state = DEFAULT_STATE, action ) {
		switch ( action.type ) {
			case 'SET_LOOPS':
				return {
					...state,
					clientIds: action.clientIds,
					current: action.current,
				};
			case 'SET_PREVIEW':
				return {
					...state,
					previewed: action.previewed,
					posts: action.posts,
				};
			default:
				return state;
		}
	},
	actions: {
		setLoops: ( clientIds, current ) => ( {
			type: 'SET_LOOPS',
			clientIds,
			current,
		} ),
		setPreview: ( previewed, posts ) => ( {
			type: 'SET_PREVIEW',
			previewed,
			posts,
		} ),
	},
	selectors: {
		/**
		 * Get the posts a Query Loop showed in the last preview.
		 *
		 * A loop's posts depend on its own settings and on the loops before
		 * it, so they are only returned while neither has changed since.
		 *
		 * @param {Object} state    Store state.
		 * @param {string} clientId Query Loop client ID.
		 * @return {number[]|null} Post IDs, or null if there is no current preview.
		 */
		getLoopPosts( state, clientId ) {
			const index = state.clientIds.indexOf( clientId );

			if ( index === -1 || ! Array.isArray( state.posts[ index ] ) ) {
				return null;
			}

			for ( let i = 0; i <= index; i++ ) {
				if ( state.previewed[ i ] !== state.current[ i ] ) {
					return null;
				}
			}

			return state.posts[ index ];
		},
	},
} );

register( store );

/**
 * Keep the preview up to date with the post's Query Loops.
 *
 * @return {null} Renders nothing.
 */
const PreviewSync = () => {
	const { postId, loops } = useSelect( ( select ) => {
		const id = select( 'core/editor' )?.getCurrentPostId();
		const { getBlock, getBlocksByName, getBlockParentsByBlockName } =
			select( 'core/block-editor' );

		return {
			// Templates in the site editor have string IDs; their loops
			// render for whatever is being viewed, so they aren't previewed.
			postId: Number.isInteger( id ) ? id : null,
			// Loops nested in another loop render as part of it.
			loops: getBlocksByName( 'core/query' )
				.filter(
					( clientId ) =>
						getBlockParentsByBlockName( clientId, 'core/query' )
							.length === 0
				)
				.map( getBlock )
				.filter( Boolean ),
		};
	}, [] );

	const { setLoops, setPreview } = useDispatch( store );

	const clientIds = useMemo(
		() => loops.map( ( block ) => block.clientId ),
		[ loops ]
	);
	const current = useMemo( () => loops.map( serializeBlock ), [ loops ] );
	const key = JSON.stringify( [ postId, current ] );

	useEffect( () => {
		setLoops( clientIds, current );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ key ] );

	useEffect( () => {
		if ( ! postId || ! current.length ) {
			return;
		}

		let cancelled = false;

		const timer = setTimeout( () => {
			apiFetch( {
				path: '/hm-query-loop/v1/preview',
				method: 'POST',
				data: { post_id: postId, blocks: current },
			} )
				.then( ( response ) => {
					if ( ! cancelled ) {
						setPreview( current, response?.loops ?? [] );
					}
				} )
				.catch( () => {
					// Leave the loops on core's own preview.
				} );
		}, DEBOUNCE_MS );

		return () => {
			cancelled = true;
			clearTimeout( timer );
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

	const posts = useSelect(
		( select ) => {
			const parents = select(
				'core/block-editor'
			).getBlockParentsByBlockName( clientId, 'core/query' );

			// Only top-level loops are previewed.
			return parents.length === 1
				? select( store ).getLoopPosts( parents[ 0 ] )
				: null;
		},
		[ clientId ]
	);

	const postsKey = posts?.join( ',' );

	const previewContext = useMemo( () => {
		if ( ! posts ) {
			return context;
		}

		// Ask for exactly these posts, in this order. Everything else in the
		// loop's query has already been applied to choose them.
		return {
			...context,
			query: {
				postType: context.query?.postType,
				perPage: Math.max( posts.length, 1 ),
				offset: 0,
				order: 'asc',
				orderBy: 'include',
				// An empty include would fetch every post.
				include: posts.length ? posts : [ 0 ],
			},
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ context, postsKey ] );

	return <BlockEdit { ...props } context={ previewContext } />;
}

// Priority 5: run first, so the HOC sits closest to core's Post Template.
addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-loop-preview',
	withLoopPreview,
	5
);
