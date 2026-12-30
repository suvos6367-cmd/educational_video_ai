/* Thin re-export so the smoke test can reach internals (including the private
 * rule table) without duplicating any regexes. */
export { matchIntent, INTENT_EXAMPLES } from '../src/core/nlu';
export { allPatterns } from '../src/core/nlu';
export { safeEval as safeEvalCheck } from '../src/core/assistant';
