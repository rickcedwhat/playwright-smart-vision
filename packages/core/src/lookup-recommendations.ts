import type { inspectAppearance } from './appearance-evidence.js';
import type { Search } from './template-suggestions.js';

type Appearance = Awaited<ReturnType<typeof inspectAppearance>>;
type Match = Search['matches'][number];

export interface Recommendation {
  action: 'compare-saved' | 'disambiguate' | 'verify-layout' | 'add-variant' | 'replace-template' | 'report-regression';
  title: string;
  reason: string;
  requiresUserInput: boolean;
  match?: Match;
}

export function matchLabel(m: Match): string {
  return m.screen + '.' + m.element + (m.variant ? ' (' + m.variant + ')' : '');
}

/** Order by what can be checked first. Conditional edits are never automatic. */
export function recommendationsFor(element: string, matches: Match[], appearance?: Appearance): Recommendation[] {
  const region = appearance && 'library' in appearance ? appearance : undefined;
  const saved = region?.library.matches ?? matches;
  // Both library searches already rank their hits by correlation.
  const choices: Recommendation[] = saved.slice(0, 3).map(match => ({
    action: 'compare-saved',
    title: 'Check ' + matchLabel(match),
    reason: 'Visual score ' + match.confidence.toFixed(3) + ' at the ' +
      (region ? 'review region' : 'best candidate') + '. Verify identity before reuse.',
    requiresUserInput: false,
    match,
  }));
  if (region) {
    choices.push({
      action: 'add-variant', title: 'Add a variant to ' + element,
      reason: saved.length ? 'If these are the same control and both styles are valid, group them together.'
        : 'If both styles are valid, keep the original and add the highlighted appearance.',
      requiresUserInput: true,
    });
    if (!saved.length) {
      choices.push({
        action: 'replace-template', title: 'Replace the old template',
        reason: 'Only if the original style has been retired.',
        requiresUserInput: true,
      }, {
        action: 'report-regression', title: 'Report a regression',
        reason: 'If the change was unintended, keep the templates and report a bug.',
        requiresUserInput: true,
      });
    }
  } else if (appearance?.status === 'ambiguous' && appearance.observations.length > 1) {
    choices.push({
      action: 'disambiguate', title: 'Distinguish the repeated text',
      reason: 'Found ' + appearance.observations.length + ' possible regions. Compare their nearby landmarks before choosing one.',
      requiresUserInput: false,
    });
  } else if (appearance?.status === 'unconfirmed') {
    choices.push({
      action: 'verify-layout', title: 'Check the surrounding layout',
      reason: 'The text matches, but nearby landmarks could not confirm the position.',
      requiresUserInput: false,
    });
  }
  return choices.slice(0, 3);
}
