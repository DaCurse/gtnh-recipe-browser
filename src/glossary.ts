/**
 * The only script of the glossary and of the pages of removed topics. It reports the page view and
 * nothing depends on it. Builds without reporting settings leave it out.
 */
import { trackEvent } from './lib/analytics';
import { cameFrom } from './lib/topics/pageOrigin';
import { GLOSSARY, groupOfPath } from './lib/topics/topicGroups';

const group = groupOfPath(location.pathname);
trackEvent('$pageview', {
  screen: location.pathname.includes(`/${GLOSSARY}`) ? 'glossary' : 'removed_topic',
  ...(group && { topic_group: group }),
  ...cameFrom(),
});
