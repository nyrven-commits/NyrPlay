import { describe, expect, it } from 'vitest';
import {
  censorChatMessage,
  containsChatBadWords,
  inspectDisplayName,
  inspectPassword,
  inspectUsername,
} from './index';

describe('badwords filter', () => {
  it('flags common profanity and leet speak', () => {
    expect(inspectDisplayName('anjing')).toMatchObject({ category: 'profanity' });
    expect(inspectDisplayName('b4ngs4t')).toMatchObject({ category: 'profanity' });
    expect(inspectDisplayName('fuck you')).not.toBeNull();
  });

  it('keeps whitelisted multi-word phrases', () => {
    expect(inspectDisplayName('anjing laut')).toBeNull();
    expect(censorChatMessage('anjing laut').censoredCount).toBe(0);
  });

  it('blocks reserved names only for identity and passwords', () => {
    expect(inspectDisplayName('admin')).toMatchObject({ category: 'reserved' });
    expect(inspectUsername('support')).toMatchObject({ category: 'reserved' });
    expect(inspectPassword('root')).toMatchObject({ category: 'reserved' });
    expect(containsChatBadWords('admin')).toBe(false);
    expect(censorChatMessage('admin tolong bantu')).toMatchObject({
      text: 'admin tolong bantu',
      censoredCount: 0,
    });
  });

  it('censors chat words while preserving spacing', () => {
    expect(censorChatMessage('halo   anjing\tsekali')).toMatchObject({
      text: 'halo   ***\tsekali',
      censoredCount: 1,
    });
  });

  it('does not flag clean text', () => {
    expect(inspectDisplayName('Naufal Pratama')).toBeNull();
    expect(inspectPassword('MyUniquePassword!42')).toBeNull();
  });
});
