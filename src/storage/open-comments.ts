import {commentThreadStates} from "../core/model.js";

/**
 * A comment that Review counts in the list of artifacts and in the bar. Nobody
 * resolved it, and no agent has it now.
 */
export const isOpenComment = `comment_threads.state = '${commentThreadStates.open}'
  AND comment_threads.dispatch_id IS NULL`;
