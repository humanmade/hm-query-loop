/**
 * WordPress dependencies
 */
import { addFilter } from '@wordpress/hooks';
import { createHigherOrderComponent, useMergeRefs } from '@wordpress/compose';
import { useSelect } from '@wordpress/data';
import { InspectorControls, useBlockProps } from '@wordpress/block-editor';
import {
	PanelBody,
	ToggleControl,
	TextControl,
	SelectControl,
	Placeholder,
	Spinner,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import StickyPostsControl from './sticky-posts-control';
import TemplatePreviewControl from './template-preview-control';
import {
	createContext,
	useContext,
	useEffect,
	useState,
	useRef,
	useCallback,
} from '@wordpress/element';

/**
 * Styles
 */
import './index.scss';

/**
 * Create a context for tracking used post IDs within a query loop in the editor.
 */
const UsedPostsContext = createContext( {
	postTemplates: [],
} );

/**
 * Add custom attributes and context to the Query Loop block.
 *
 * @param {Object} settings Block settings.
 * @param {string} name     Block name.
 * @return {Object} Modified block settings.
 */
function addQueryLoopAttributes( settings, name ) {
	if ( name !== 'core/query' ) {
		return settings;
	}

	return {
		...settings,
		attributes: {
			...settings.attributes,
			hmQueryLoop: {
				type: 'object',
				default: {},
			},
		},
		providesContext: {
			...( settings.providesContext || {} ),
			hmQueryLoop: 'hmQueryLoop',
		},
	};
}

addFilter(
	'blocks.registerBlockType',
	'hm-query-loop/add-query-loop-attributes',
	addQueryLoopAttributes
);

/**
 * Derive a numeric seed for generated query IDs from the current post ID.
 *
 * In the post editor `getCurrentPostId()` returns a numeric post ID, but in the
 * site editor it returns the template's string id (`theme//archive-opinion`),
 * for which `postId * 1000` is NaN. NaN poisons every comparison downstream:
 * `NaN !== NaN` is always true, so the id would be rewritten on every render,
 * and `[ NaN ].includes( NaN )` is true, so the dedupe loop below would spin
 * forever and hang the editor.
 *
 * Non-numeric ids are hashed to a stable integer instead. Stability matters: a
 * seed that changed between loads would rewrite ids on open and reintroduce the
 * false "unsaved changes" warning this HOC exists to avoid.
 *
 * @param {number|string} postId Current post or template ID.
 * @return {number} A finite, stable numeric seed.
 */
const getQueryIdSeed = ( postId ) => {
	const numericId = Number( postId );

	if ( Number.isFinite( numericId ) ) {
		return numericId;
	}

	let hash = 0;
	const key = String( postId );
	for ( let i = 0; i < key.length; i++ ) {
		// Bounded each round so the seed stays a small, exact integer.
		hash = ( hash * 31 + key.charCodeAt( i ) ) % 100000;
	}

	return hash;
};

/**
 * Ensure each Query Loop block has a unique queryId attribute.
 *
 * WordPress core does not deduplicate queryId when blocks are duplicated.
 * This HOC only assigns a new id when a block's queryId is missing or is
 * already claimed by an earlier query block, so genuinely duplicated ids are
 * fixed once while already-unique ids are left untouched.
 *
 * It deliberately does not force a strictly index-based value on every load:
 * doing so rewrites valid, unique ids whenever they don't line up with the
 * current block order (e.g. after a block is deleted or reordered), which marks
 * the post as changed the instant the editor opens and surfaces a false
 * "unsaved changes" / "Leave site?" warning.
 */
const withUniqueQueryId = createHigherOrderComponent( ( BlockEdit ) => {
	return ( props ) => {
		const { name, attributes, setAttributes, clientId } = props;

		if ( name !== 'core/query' ) {
			return <BlockEdit { ...props } />;
		}

		const uniqueQueryId = useSelect(
			( select ) => {
				const blockEditor = select( 'core/block-editor' );
				const allQueryBlocks =
					blockEditor.getBlocksByName( 'core/query' );
				const index = allQueryBlocks.indexOf( clientId );

				// Bail if the block is not (yet) part of the tree; a transient
				// state where reassigning would be unsafe.
				if ( index === -1 ) {
					return null;
				}

				const currentId = attributes.queryId;
				const idOf = ( id ) =>
					blockEditor.getBlockAttributes( id )?.queryId;

				// Keep the existing id if it is set and not already used by an
				// earlier query block. Only missing ids or later duplicates get
				// reassigned, so unique ids are never rewritten on load. This
				// mirrors the server-side deduplicate_query_ids() behaviour.
				const earlierIds = allQueryBlocks.slice( 0, index ).map( idOf );
				if ( currentId && ! earlierIds.includes( currentId ) ) {
					return null;
				}

				let postId = 0;
				try {
					postId = select( 'core/editor' )?.getCurrentPostId?.() || 0;
				} catch {
					postId = 0;
				}

				// Generate a unique id, skipping any already used by another
				// query block on the page. The seed is always finite, which is
				// what guarantees this loop terminates.
				const otherIds = allQueryBlocks
					.filter( ( id ) => id !== clientId )
					.map( idOf );
				let candidate = getQueryIdSeed( postId ) * 1000 + index + 1;
				while ( otherIds.includes( candidate ) ) {
					candidate++;
				}
				return candidate;
			},
			[ clientId, attributes.queryId ]
		);

		useEffect( () => {
			if (
				uniqueQueryId !== null &&
				attributes.queryId !== uniqueQueryId
			) {
				setAttributes( { queryId: uniqueQueryId } );
			}
		}, [ uniqueQueryId, attributes.queryId, setAttributes ] );

		return <BlockEdit { ...props } />;
	};
}, 'withUniqueQueryId' );

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-unique-query-id',
	withUniqueQueryId
);

/**
 * Add usesContext and attributes to core/post-template block.
 *
 * @param {Object} settings Block settings.
 * @param {string} name     Block name.
 * @return {Object} Modified block settings.
 */
function addPostTemplateContext( settings, name ) {
	if ( name !== 'core/post-template' ) {
		return settings;
	}

	return {
		...settings,
		attributes: {
			...settings.attributes,
			hmQueryLoop: {
				type: 'object',
				default: {},
			},
		},
		usesContext: [ ...( settings.usesContext || [] ), 'hmQueryLoop' ],
	};
}

addFilter(
	'blocks.registerBlockType',
	'hm-query-loop/add-post-template-context',
	addPostTemplateContext
);

/**
 * Add custom controls to the Query Loop block inspector.
 */
const withInspectorControls = createHigherOrderComponent( ( BlockEdit ) => {
	return ( props ) => {
		const { name, attributes, setAttributes } = props;

		if ( name !== 'core/query' ) {
			return <BlockEdit { ...props } />;
		}

		const { hmQueryLoop = {}, query = {} } = attributes;
		const { perPage, hideOnPaged, excludeDisplayed, useElasticPress } =
			hmQueryLoop;

		const isInheritQuery = query.inherit || false;
		const maxPerPage = window.hmQueryLoopSettings?.postsPerPage || 10;
		const elasticPressAvailable =
			window.hmQueryLoopSettings?.elasticPressAvailable ?? false;

		// Get available presets from PHP.
		const availablePresets = window.hmQueryLoopPresets?.presets || [];
		const selectedPreset = query.hmPreset || '';
		const isPresetSupported = ( preset ) =>
			! isInheritQuery || preset.supportsInherit;

		// Build preset options for the dropdown.
		const presetOptions = [
			{ label: __( '— None —', 'hm-query-loop' ), value: '' },
			...availablePresets
				// A chosen preset stays listed when the loop is switched to
				// inherit, so the control shows what is saved.
				.filter(
					( preset ) =>
						isPresetSupported( preset ) ||
						preset.name === selectedPreset
				)
				.map( ( preset ) => ( {
					label: preset.label,
					value: preset.name,
					disabled: ! isPresetSupported( preset ),
				} ) ),
		];
		const hasSupportedPresets = availablePresets.some( isPresetSupported );
		const isSelectedUnsupported = availablePresets.some(
			( preset ) =>
				preset.name === selectedPreset && ! isPresetSupported( preset )
		);

		let presetHelp = __(
			'Apply a predefined query configuration.',
			'hm-query-loop'
		);
		if ( ! hasSupportedPresets ) {
			presetHelp = __(
				'Presets only work with the Custom query type.',
				'hm-query-loop'
			);
		} else if ( isSelectedUnsupported ) {
			presetHelp = __(
				'This preset only works with the Custom query type, so it has no effect here.',
				'hm-query-loop'
			);
		}

		return (
			<>
				<BlockEdit { ...props } />
				<InspectorControls>
					<PanelBody
						title={ __(
							'Extra Query Loop Settings',
							'hm-query-loop'
						) }
						initialOpen={ false }
					>
						{ availablePresets.length > 0 && (
							<SelectControl
								label={ __( 'Query Preset', 'hm-query-loop' ) }
								help={ presetHelp }
								disabled={ ! hasSupportedPresets }
								value={ selectedPreset }
								options={ presetOptions }
								onChange={ ( value ) =>
									setAttributes( {
										query: {
											...query,
											hmPreset: value || undefined,
										},
									} )
								}
							/>
						) }
						{ isInheritQuery && (
							<TextControl
								label={ __(
									'Posts per page (Override)',
									'hm-query-loop'
								) }
								help={ __(
									"Override the number of posts to show when inheriting the query. Maximum value is limited to the site's posts per page setting.",
									'hm-query-loop'
								) }
								type="number"
								value={ perPage ?? '' }
								onChange={ ( value ) => {
									const numValue =
										value === ''
											? undefined
											: parseInt( value, 10 );
									setAttributes( {
										hmQueryLoop: {
											...hmQueryLoop,
											perPage: numValue,
										},
									} );
								} }
								min={ 1 }
								max={ maxPerPage }
							/>
						) }
						{ ! isInheritQuery && perPage && (
							<p style={ { fontSize: '12px', color: '#757575' } }>
								{ __(
									'Posts per page override is only available when inheriting the query.',
									'hm-query-loop'
								) }
							</p>
						) }
						<ToggleControl
							label={ __(
								'Hide on paginated pages',
								'hm-query-loop'
							) }
							help={ __(
								'Hide this query loop when viewing page 2 or higher.',
								'hm-query-loop'
							) }
							checked={ hideOnPaged }
							onChange={ ( value ) =>
								setAttributes( {
									hmQueryLoop: {
										...hmQueryLoop,
										hideOnPaged: value,
									},
								} )
							}
						/>
						<ToggleControl
							label={ __(
								'Exclude already displayed posts',
								'hm-query-loop'
							) }
							help={ __(
								'Exclude posts that have been displayed by previous query loops on this page.',
								'hm-query-loop'
							) }
							checked={ excludeDisplayed }
							onChange={ ( value ) =>
								setAttributes( {
									hmQueryLoop: {
										...hmQueryLoop,
										excludeDisplayed: value,
									},
								} )
							}
						/>
						{ elasticPressAvailable && (
							<ToggleControl
								label={ __(
									'Use ElasticSearch',
									'hm-query-loop'
								) }
								help={ __(
									'Route this query through ElasticPress for improved performance.',
									'hm-query-loop'
								) }
								checked={ !! useElasticPress }
								onChange={ ( value ) =>
									setAttributes( {
										hmQueryLoop: {
											...hmQueryLoop,
											useElasticPress: value,
										},
									} )
								}
							/>
						) }
					</PanelBody>
					<PanelBody
						title={ __( 'Sticky Posts', 'hm-query-loop' ) }
						initialOpen={ false }
					>
						<StickyPostsControl
							query={ query }
							stickyPosts={ hmQueryLoop.stickyPosts }
							onChange={ ( nextIds ) => {
								const { stickyPosts: _omit, ...rest } =
									hmQueryLoop;
								setAttributes( {
									hmQueryLoop:
										nextIds.length > 0
											? { ...rest, stickyPosts: nextIds }
											: rest,
								} );
							} }
						/>
					</PanelBody>
					<TemplatePreviewControl />
				</InspectorControls>
			</>
		);
	};
}, 'withInspectorControls' );

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-inspector-controls',
	withInspectorControls
);

/**
 * Add custom controls to the Post Template block inspector.
 */
const withPostTemplateInspectorControls = createHigherOrderComponent(
	( BlockEdit ) => {
		return ( props ) => {
			const { name, attributes, setAttributes, context, clientId } =
				props;

			if ( name !== 'core/post-template' ) {
				return <BlockEdit { ...props } />;
			}

			const { hmQueryLoop = {} } = attributes;
			const { perPage } = hmQueryLoop;

			// Get query context
			const queryContext = context?.query || {};
			const isInheritQuery = queryContext.inherit || false;

			// Get the max per page from query block's perPage or site default
			const queryPerPage =
				context?.query?.perPage ||
				window.hmQueryLoopSettings?.postsPerPage ||
				10;

			// Get the list of child post templates for the current query loop
			const { postTemplates } = useContext( UsedPostsContext );

			// Calculate the total posts used by preceding post templates
			let usedPosts = 0;
			for ( const postTemplate of postTemplates ) {
				if ( postTemplate.clientId === clientId ) {
					// Stop when we reach the current post template
					break;
				}
				usedPosts += postTemplate.attributes?.hmQueryLoop?.perPage || 0;
			}

			// Calculate remaining posts available for this post template
			const remainingPosts = Math.max( 1, queryPerPage - usedPosts );

			return (
				<>
					<BlockEdit { ...props } />
					{ ! isInheritQuery && (
						<InspectorControls>
							<PanelBody
								title={ __(
									'Post Template Settings',
									'hm-query-loop'
								) }
								initialOpen={ false }
							>
								<TextControl
									label={ __(
										'Posts per template',
										'hm-query-loop'
									) }
									help={ __(
										'Set the number of posts to show in this post template block. Leave empty to show all remaining posts.',
										'hm-query-loop'
									) }
									type="number"
									value={ perPage ?? '' }
									onChange={ ( value ) => {
										const numValue =
											value === ''
												? undefined
												: parseInt( value, 10 );
										setAttributes( {
											hmQueryLoop: {
												...hmQueryLoop,
												perPage: numValue,
											},
										} );
									} }
									min={ 1 }
									max={ remainingPosts }
								/>
							</PanelBody>
						</InspectorControls>
					) }
				</>
			);
		};
	},
	'withPostTemplateInspectorControls'
);

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-post-template-inspector-controls',
	withPostTemplateInspectorControls
);

/**
 * Wrap Query Loop block with UsedPostsContext provider.
 */
const withQueryLoopContextProvider = createHigherOrderComponent(
	( BlockEdit ) => {
		return ( props ) => {
			const { name, clientId } = props;

			if ( name !== 'core/query' ) {
				return <BlockEdit { ...props } />;
			}

			const postTemplates = useSelect(
				( select ) => {
					const {
						getBlock,
						getBlocksByName,
						getBlockParentsByBlockName,
					} = select( 'core/block-editor' );
					const postTemplateClientIds =
						getBlocksByName( 'core/post-template' );
					const childPostTemplatesClientIds =
						postTemplateClientIds.filter(
							( postTemplateClientId ) => {
								const parentQueryClientIds =
									getBlockParentsByBlockName(
										postTemplateClientId,
										'core/query'
									);
								return (
									parentQueryClientIds.indexOf( clientId ) >
									-1
								);
							}
						);
					// Filter out any null results: getBlock() can transiently
					// return null during the site editor's initial block-tree
					// construction (e.g. when a pattern block's inner blocks are
					// registered in the name index before their full record lands
					// in byClientId). Leaving nulls in the array crashes the
					// consuming HOCs (withPostTemplateStyles,
					// withPostTemplateInspectorControls) when they access
					// postTemplate.clientId.
					return childPostTemplatesClientIds
						.map( getBlock )
						.filter( Boolean );
				},
				[ clientId ]
			);

			return (
				<UsedPostsContext.Provider value={ { postTemplates } }>
					<BlockEdit { ...props } />
				</UsedPostsContext.Provider>
			);
		};
	},
	'withQueryLoopContextProvider'
);

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-query-loop-context-provider',
	withQueryLoopContextProvider
);

/**
 * Add CSS to hide excess posts in the editor when perPage override is set.
 */
const withPostTemplateStyles = createHigherOrderComponent( ( BlockEdit ) => {
	return ( props ) => {
		const { name, context, clientId, attributes } = props;

		// Only apply to post-template blocks
		if ( name !== 'core/post-template' ) {
			return <BlockEdit { ...props } />;
		}

		// Get the hmQueryLoop settings from context (query block level)
		const hmQueryLoopSettings = context?.hmQueryLoop || {};
		const queryLevelPerPage = hmQueryLoopSettings.perPage;

		// Get the hmPostTemplate settings from attributes (post-template block level)
		const hmQueryLoop = attributes?.hmQueryLoop || {};
		const postTemplateLevelPerPage = hmQueryLoop.perPage;

		// Determine which perPage to use
		// Priority: post-template level > query level
		const perPage = postTemplateLevelPerPage || queryLevelPerPage;

		// Get the list of child post templates for the current query loop.
		const { postTemplates } = useContext( UsedPostsContext );

		// Calculate the offset based on other postTemplates per page setting.
		let offset = 0;

		for ( const postTemplate of postTemplates ) {
			if ( postTemplate.clientId !== clientId ) {
				offset += postTemplate.attributes?.hmQueryLoop?.perPage || 0;
			} else {
				break;
			}
		}

		// Generate a unique selector for this block instance
		const blockSelector = `[data-block="${ clientId }"]`;

		// Create inline style to hide posts before offset and after perPage limit
		const hideBeforeOffset =
			offset > 0
				? `
			${ blockSelector } :is(.wp-block-post:not([style*="display: none"])):nth-of-type(-n+${ offset }) {
				display: none !important;
			}
		`
				: '';

		// Only inject the after-limit rule when perPage is known; without it
		// the expression evaluates to NaN and produces an invalid selector.
		const hideAfterLimit = perPage
			? `
			${ blockSelector } :is(.wp-block-post:not([style*="display: none"])):nth-of-type(n+${
				offset + perPage + 2
			}) {
				display: none !important;
			}
		`
			: '';

		// When a subsequent post-template is shown with a positive offset, the initial dropzone placeholder
		// and hidden preview block cause the CSS hiding to be off by one. Each post template actually contains
		// posts per page + 1 hidden preview instance of .wp-block-post. The currently selected preview becomes
		// hidden and the dropzone/editable post instance created just before it.
		const hideFirstInitial =
			offset > 0
				? `
			${ blockSelector }:has(.wp-block-post[data-is-drop-zone]:first-child) :is(.wp-block-post:not([style*="display: none"])):nth-of-type(-n+${
				offset + 1
			}) {
				display: none !important;
			}
		`
				: '';

		const inlineStyle =
			hideBeforeOffset + hideAfterLimit + hideFirstInitial;

		return (
			<>
				<style>{ inlineStyle }</style>
				<BlockEdit { ...props } />
			</>
		);
	};
}, 'withPostTemplateStyles' );

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-post-template-styles',
	withPostTemplateStyles
);

/**
 * The core Query Loop immediately requests its post via REST on render, which
 * can lock up the editor and hammer the server on a page with many query loops.
 *
 * This component renders a cheap placeholder that issues no requests while
 * the Query Loop block is outside of the viewport, then initializes on demand.
 *
 * Our IntersectionObserver is created from the target node's own `defaultView`
 * so the correct viewport is used whether or not the editor is iframe'd.
 * Blocks render as normal if IntersectionObserver is not available.
 *
 * @param {Object}   props                 Component props.
 * @param {Function} props.onEnterViewport Called once the placeholder is at
 *                                         or near the viewport.
 * @return {Element} Placeholder element.
 */
function QueryLoopPlaceholder( { onEnterViewport } ) {
	const observerRef = useRef();
	const blockProps = useBlockProps( {
		className: 'hm-query-loop-viewport-placeholder',
	} );
	const mergedRef = useMergeRefs( [ blockProps.ref, observerRef ] );

	useEffect( () => {
		const node = observerRef.current;
		if ( ! node ) {
			return;
		}

		const view = node.ownerDocument?.defaultView;
		if ( ! view?.IntersectionObserver ) {
			// No observer support: fall back to rendering the block now.
			onEnterViewport();
			return;
		}

		const observer = new view.IntersectionObserver(
			( entries ) => {
				if ( entries.some( ( entry ) => entry.isIntersecting ) ) {
					onEnterViewport();
				}
			},
			// Load a little before the block is actually on screen so the
			// preview is ready by the time the user scrolls to it.
			{ rootMargin: '300px 0px' }
		);
		observer.observe( node );

		return () => observer.disconnect();
	}, [ onEnterViewport ] );

	return (
		<div { ...blockProps } ref={ mergedRef }>
			<Placeholder
				label={ __( 'Query Loop', 'hm-query-loop' ) }
				instructions={ __(
					'The preview will load when this block scrolls into view.',
					'hm-query-loop'
				) }
			>
				<Spinner />
			</Placeholder>
		</div>
	);
}

/**
 * Render a Query Loop block lazily, swapping in a placeholder until it is near
 * the viewport.
 *
 * Selecting the block (e.g. right after inserting it, or via the List View)
 * renders it immediately, and once a block has been rendered it stays rendered
 * so scrolling away does not discard edits or trigger a refetch.
 *
 * Kept as its own component — rather than inlined into the HOC below — so its
 * hooks are never called after the HOC's early return for non-query blocks,
 * which would violate the rules of hooks.
 *
 * @param {Object}    props           Block edit props.
 * @param {Component} props.BlockEdit The wrapped block edit component.
 * @return {Element} The rendered block or its placeholder.
 */
function LazyBlockEdit( { BlockEdit, ...props } ) {
	const { isSelected, clientId } = props;

	const [ isReady, setIsReady ] = useState( false );
	const handleEnterViewport = useCallback( () => setIsReady( true ), [] );

	// The block must also render when one of its inner blocks is selected
	// (e.g. reached through the List View), otherwise that block would be
	// selected but never mounted for editing.
	const hasSelectedInnerBlock = useSelect(
		( select ) =>
			select( 'core/block-editor' ).hasSelectedInnerBlock(
				clientId,
				true
			),
		[ clientId ]
	);

	const isActive = isSelected || hasSelectedInnerBlock;

	// Latch to rendered once selected so deselecting does not collapse the
	// block back to a placeholder and refetch.
	useEffect( () => {
		if ( isActive ) {
			setIsReady( true );
		}
	}, [ isActive ] );

	if ( isReady || isActive ) {
		return <BlockEdit { ...props } />;
	}

	return <QueryLoopPlaceholder onEnterViewport={ handleEnterViewport } />;
}

/**
 * Defer rendering of off-screen Query Loop blocks in the editor.
 *
 * This HOC is registered last so it wraps the plugin's other Query Loop
 * enhancements: while the placeholder is shown none of them — nor the core
 * block itself — are mounted.
 */
const withViewportPlaceholder = createHigherOrderComponent( ( BlockEdit ) => {
	return ( props ) => {
		if ( props.name !== 'core/query' ) {
			return <BlockEdit { ...props } />;
		}

		return <LazyBlockEdit BlockEdit={ BlockEdit } { ...props } />;
	};
}, 'withViewportPlaceholder' );

addFilter(
	'editor.BlockEdit',
	'hm-query-loop/with-viewport-placeholder',
	withViewportPlaceholder
);
