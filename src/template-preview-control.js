/**
 * Choose what a template is previewed with.
 *
 * Built as its own script because it depends on wp-editor, which core warns
 * against loading on the widgets screens, where the plugin's main script is
 * also used. It reaches the preview's store by name, so as not to bundle and
 * register a second copy.
 */

/**
 * WordPress dependencies
 */
import {
	ComboboxControl,
	Flex,
	SelectControl,
	TextControl,
} from '@wordpress/components';
import { useDebounce } from '@wordpress/compose';
import { useDispatch, useSelect } from '@wordpress/data';
import { PluginDocumentSettingPanel } from '@wordpress/editor';
import { useState } from '@wordpress/element';
import { decodeEntities } from '@wordpress/html-entities';
import { __ } from '@wordpress/i18n';
import { registerPlugin } from '@wordpress/plugins';

/**
 * Internal dependencies
 */
import { getTemplate } from './template';

const STORE = 'hm-query-loop/preview';

/**
 * Get the entities of the same kind as what is previewed.
 *
 * @param {Function} select  Data store selector.
 * @param {Object}   context What is previewed.
 * @param {string}   search  Search text.
 * @return {Object[]|null} Options, or null while loading.
 */
const getEntityOptions = ( select, context, search ) => {
	const { getEntityRecords } = select( 'core' );
	const query = { search, per_page: 20, context: 'view' };

	switch ( context.type ) {
		case 'term':
			return getEntityRecords( 'taxonomy', context.taxonomy, {
				...query,
				orderby: 'count',
				order: 'desc',
				hide_empty: true,
				_fields: 'id,name',
			} );
		case 'author':
			return getEntityRecords( 'root', 'user', {
				...query,
				has_published_posts: [ 'post' ],
				_fields: 'id,name',
			} );
		case 'post':
			return getEntityRecords( 'postType', context.post_type, {
				...query,
				status: 'publish',
				_fields: 'id,title',
			} );
		default:
			return null;
	}
};

/**
 * Choose another term, author, month or post, of the same kind as is previewed.
 *
 * @param {Object}   props          Props.
 * @param {Object}   props.context  What is previewed.
 * @param {Function} props.onChange Called with what to preview instead.
 * @return {Element} Control.
 */
function ItemControl( { context, onChange } ) {
	const [ search, setSearch ] = useState( '' );
	const debouncedSetSearch = useDebounce( setSearch, 300 );
	const { type, taxonomy, post_type: postType, dates } = context;

	const records = useSelect(
		( select ) => getEntityOptions( select, context, search ),
		[ context, search ]
	);

	const isDate = type === 'date';
	const value = isDate ? context.date : context.id;
	const options = isDate
		? dates.map( ( { date, name } ) => ( { value: date, label: name } ) )
		: [
				// Always list the current one, or the field would look empty.
				{ value, label: decodeEntities( context.name ) },
				...( records ?? [] )
					.filter( ( { id } ) => id !== value )
					.map( ( { id, name, title } ) => ( {
						value: id,
						label: decodeEntities( name ?? title?.rendered ),
					} ) ),
		  ];

	return (
		<ComboboxControl
			label={
				type === 'post'
					? __( 'Show the template for', 'hm-query-loop' )
					: __( 'Show posts from', 'hm-query-loop' )
			}
			value={ value }
			options={ options }
			allowReset={ false }
			// The months are all listed already.
			onFilterValueChange={ isDate ? undefined : debouncedSetSearch }
			onChange={ ( chosen ) =>
				chosen &&
				onChange( {
					type,
					...( taxonomy ? { taxonomy } : {} ),
					...( postType ? { post_type: postType } : {} ),
					...( isDate ? { date: chosen } : { id: chosen } ),
				} )
			}
		/>
	);
}

/**
 * Choose the search term to preview search results with.
 *
 * @param {Object}   props          Props.
 * @param {Object}   props.context  What is previewed.
 * @param {Function} props.onChange Called with what to preview instead.
 * @return {Element} Control.
 */
function SearchTermControl( { context, onChange } ) {
	const [ value, setValue ] = useState( context.search );
	const debouncedOnChange = useDebounce( onChange, 300 );

	return (
		<TextControl
			label={ __( 'Search term', 'hm-query-loop' ) }
			help={ __(
				'Leave empty to preview everything a search can find.',
				'hm-query-loop'
			) }
			value={ value }
			onChange={ ( search ) => {
				setValue( search );
				debouncedOnChange( { type: 'search', search: search.trim() } );
			} }
		/>
	);
}

/**
 * Show a panel in the template's settings to choose what to preview it with, if it is used for several things.
 *
 * The choice only affects the preview, until the editor is closed. It isn't
 * saved to the template.
 *
 * @return {Element|null} The panel, if there is a choice to make.
 */
function TemplatePreviewControl() {
	const { setPreviewAs } = useDispatch( STORE );

	const { template, context, chosen } = useSelect( ( select ) => {
		const slug = getTemplate( select );
		return {
			template: slug,
			context: slug ? select( STORE ).getContext( slug ) : null,
			chosen: slug ? select( STORE ).getPreviewAs( slug ) : null,
		};
	}, [] );

	if ( ! context?.can_choose && ! context?.kinds ) {
		return null;
	}

	const kinds = context.kinds ?? [];
	const findKind = ( previewed ) =>
		kinds.findIndex( ( { preview_as: kind } ) =>
			Object.keys( kind ).every(
				( key ) => kind[ key ] === previewed[ key ]
			)
		);
	// The kind just chosen, which the preview may not have caught up with.
	const currentKind = findKind( chosen ?? context );
	const isPreviewed = currentKind === findKind( context );
	const onChange = ( previewAs ) => setPreviewAs( template, previewAs );
	const ChoiceControl =
		context.type === 'search' ? SearchTermControl : ItemControl;

	return (
		<PluginDocumentSettingPanel
			name="hm-query-loop-template-preview"
			title={ __( 'Template preview', 'hm-query-loop' ) }
		>
			<Flex direction="column" gap={ 4 }>
				{ kinds.length > 0 && (
					<SelectControl
						label={ __( 'Preview as', 'hm-query-loop' ) }
						value={ String( currentKind ) }
						options={ kinds.map( ( { name }, i ) => ( {
							value: String( i ),
							label: decodeEntities( name ),
						} ) ) }
						onChange={ ( i ) => onChange( kinds[ i ].preview_as ) }
					/>
				) }
				{ context.can_choose && isPreviewed && (
					<ChoiceControl
						// Start a new search for each kind.
						key={ currentKind }
						context={ context }
						onChange={ onChange }
					/>
				) }
				<p
					style={ { margin: 0 } }
					className="components-base-control__help"
				>
					{ __(
						'Changes what every query loop in this template shows here. This is not saved.',
						'hm-query-loop'
					) }
				</p>
			</Flex>
		</PluginDocumentSettingPanel>
	);
}

registerPlugin( 'hm-query-loop-template-preview', {
	render: TemplatePreviewControl,
} );
