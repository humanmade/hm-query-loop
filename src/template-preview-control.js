/**
 * Choose which term an archive template is previewed with.
 *
 * Built as its own script because it depends on wp-editor, which core warns
 * against loading on the widgets screens, where the plugin's main script is
 * also used. It reaches the preview's store by name, so as not to bundle and
 * register a second copy.
 */

/**
 * WordPress dependencies
 */
import { ComboboxControl } from '@wordpress/components';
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
import { getArchiveTemplate } from './archive-template';

const STORE = 'hm-query-loop/preview';

/**
 * Show a panel in the template's settings to choose the previewed term, for templates used for several.
 *
 * The choice only affects the preview, until the editor is closed. It isn't
 * saved to the template.
 *
 * @return {Element|null} The panel, if there is a choice to make.
 */
function TemplatePreviewControl() {
	const [ search, setSearch ] = useState( '' );
	const debouncedSetSearch = useDebounce( setSearch, 300 );
	const { setTemplateTerm } = useDispatch( STORE );

	const { template, context } = useSelect( ( select ) => {
		const slug = getArchiveTemplate( select );
		return {
			template: slug,
			context: slug ? select( STORE ).getContext() : null,
		};
	}, [] );

	const terms = useSelect(
		( select ) =>
			context?.can_choose
				? select( 'core' ).getEntityRecords(
						'taxonomy',
						context.taxonomy,
						{
							search,
							per_page: 20,
							orderby: 'count',
							order: 'desc',
							hide_empty: true,
							_fields: 'id,name',
							context: 'view',
						}
				  )
				: null,
		[ context, search ]
	);

	if ( ! context?.can_choose ) {
		return null;
	}

	// Always list the current term, or the field would look empty.
	const options = [
		{ value: context.term_id, label: decodeEntities( context.name ) },
		...( terms ?? [] )
			.filter( ( { id } ) => id !== context.term_id )
			.map( ( { id, name } ) => ( {
				value: id,
				label: decodeEntities( name ),
			} ) ),
	];

	return (
		<PluginDocumentSettingPanel
			name="hm-query-loop-template-preview"
			title={ __( 'Template preview', 'hm-query-loop' ) }
		>
			<ComboboxControl
				label={ __( 'Show posts from', 'hm-query-loop' ) }
				help={ __(
					'Previews every query loop in this template as on this archive. This is not saved.',
					'hm-query-loop'
				) }
				value={ context.term_id }
				options={ options }
				allowReset={ false }
				onFilterValueChange={ debouncedSetSearch }
				onChange={ ( termId ) =>
					termId && setTemplateTerm( template, termId )
				}
			/>
		</PluginDocumentSettingPanel>
	);
}

registerPlugin( 'hm-query-loop-template-preview', {
	render: TemplatePreviewControl,
} );
