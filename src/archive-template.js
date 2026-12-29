/**
 * Which archive template is being edited, if any.
 */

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
