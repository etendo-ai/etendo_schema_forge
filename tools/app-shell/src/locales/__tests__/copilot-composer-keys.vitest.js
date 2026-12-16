/**
 * @covers tools/app-shell/src/components/copilot/ChatView.jsx
 *
 * No existing locale test owns the copilot composer's labels (`useUI()` echoes a raw key
 * when a locale lacks it, so a gap would show `copilotInsertEmoji` as the aria-label).
 */
import { describe, expect, it } from 'vitest';
import enUS from '../en_US.json';
import esAR from '../es_AR.json';
import esES from '../es_ES.json';

describe('copilot composer labels', () => {
  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('%s declares copilotInsertEmoji', (_n, d) => {
    expect(typeof d.genericLabels.copilotInsertEmoji).toBe('string');
    expect(d.genericLabels.copilotInsertEmoji.trim()).not.toBe('');
  });

  it('translates the label and keeps both Spanish locales equal', () => {
    expect(esES.genericLabels.copilotInsertEmoji).not.toBe(enUS.genericLabels.copilotInsertEmoji);
    expect(esAR.genericLabels.copilotInsertEmoji).toBe(esES.genericLabels.copilotInsertEmoji);
  });
});
