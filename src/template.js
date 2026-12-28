/**
 * Which template is being edited, if any.
 */

/**
 * Slugs of the templates that are never previewed.
 *
 * The endpoint decides whether it can preview any other; this only saves
 * asking about those it never can.
 *
 * @type {RegExp}
 */
const NOT_PREVIEWED = /^(search|404|attachment)$/;

/**
 * Get the slug of the template being edited.
 *
 * @param {Function} select Data store selector.
 * @return {string|null} Template slug, or null if it is never previewed, or something else is being edited.
 */
export const getTemplate = ( select ) => {
	const editor = select( 'core/editor' );

	if ( editor?.getCurrentPostType() !== 'wp_template' ) {
		return null;
	}

	const slug = editor.getCurrentPostAttribute( 'slug' );
	return slug && ! NOT_PREVIEWED.test( slug ) ? slug : null;
};
