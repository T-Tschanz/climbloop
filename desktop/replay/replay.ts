import { DraftSession } from '../../lib/draft/session';
import { recommend } from '../../lib/draft/recommend';
import type { Recommendation } from '../../lib/draft/contracts';
import { pilotCatalog } from '../../tests/fixtures/catalog/pilot';
import { scenarios } from '../../tests/fixtures/draft/scenarios';

export function replay() {
  const session = new DraftSession();
  let cache: Recommendation | null = null;
  return scenarios().map(step => {
    const snapshot = session.update(step.event,step.at);
    if (!snapshot?.ready) cache = null;
    else if (!cache || cache.generation !== snapshot.generation || cache.revision !== snapshot.revision)
      cache = recommend(snapshot,pilotCatalog);
    const state = !snapshot ? 'clear' : !snapshot.ready ? 'preview' : cache?.choices.length ? 'options' : 'unsupported';
    return {step,snapshot,state,recommendation:cache};
  });
}
