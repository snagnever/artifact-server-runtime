/**
 * Open each artifact of an older SQLite or Cloudflare D1 database ready for use.
 *
 * Annotate was the default before, so a stored `annotate` shows a choice only
 * when a person changed the mode of the artifact later.
 */
export const openUnchosenArtifactsInInteractStatement =
  `UPDATE artifacts SET review_mode = 'interact'
    WHERE review_mode = 'annotate' AND NOT EXISTS (
      SELECT 1 FROM actions
      WHERE actions.artifact_id = artifacts.id
        AND actions.action = 'change_review_mode'
    )`;
