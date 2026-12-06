import { describe, expect, it } from 'vitest';
import { playgroundFrameUrl, readPlaygroundSelection, PLAYGROUND_ORIGIN } from './playground';

describe('Playground selection messages', () => {
  const activity = { url: `${PLAYGROUND_ORIGIN}/activities/base-ten/?embed=csm`, title: 'Base-ten blocks' };
  it('deduplicates selections and keeps presentation options out of saved URLs', () => {
    expect(readPlaygroundSelection({ type: 'playground:select', activities: [activity, activity] }))
      .toEqual([{ url: `${PLAYGROUND_ORIGIN}/activities/base-ten/`, title: activity.title }]);
  });
  it.each([null, {}, { type: 'playground:select', activities: [] },
    { type: 'playground:select', activities: [{ ...activity, url: 'https://evil.example/activities/base-ten/' }] },
    { type: 'playground:select', activities: [{ ...activity, title: '' }] },
    { type: 'playground:select', activities: [{ ...activity, title: 'x'.repeat(201) }] },
  ])('rejects invalid payload %j', data => expect(readPlaygroundSelection(data)).toBeNull());
  it('retains existing activity parameters in the frame', () => {
    const url = new URL(playgroundFrameUrl(`${activity.url}&task=2`, 'http://localhost:3000'));
    expect(url.searchParams.get('task')).toBe('2');
    expect(url.searchParams.get('parent_origin')).toBe('http://localhost:3000');
    expect(url.searchParams.get('embed')).toBe('csm');
  });
});
