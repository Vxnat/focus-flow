import { describe, expect, it } from 'vitest';
import { parseDirectVideoInput, parseYouTubeSearchHtml } from '../../src/core/youtube-search-parser';

describe('parseDirectVideoInput', () => {
  it('recognizes raw 11-char video IDs and standard YouTube URLs', () => {
    expect(parseDirectVideoInput('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseDirectVideoInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe('dQw4w9WgXcQ');
    expect(parseDirectVideoInput('youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseDirectVideoInput('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('dQw4w9WgXcQ');
    expect(parseDirectVideoInput('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseDirectVideoInput('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share')).toBe('dQw4w9WgXcQ');
  });

  it('returns null for normal search keywords or malformed inputs', () => {
    expect(parseDirectVideoInput('lofi hip hop study')).toBeNull();
    expect(parseDirectVideoInput('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseDirectVideoInput('   ')).toBeNull();
  });
});

describe('parseYouTubeSearchHtml', () => {
  it('filters strictly to videoRenderer, handles livestreams, and skips ads/shorts/channels', () => {
    const mockData = {
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      { adSlotRenderer: { videoId: 'ad123456789' } },
                      {
                        reelShelfRenderer: {
                          items: [{ videoRenderer: { videoId: 'short123456', title: { simpleText: 'Short' } } }],
                        },
                      },
                      { channelRenderer: { channelId: 'UC123', title: { simpleText: 'Channel' } } },
                      { radioRenderer: { playlistId: 'RD123', title: { simpleText: 'Mix' } } },
                      {
                        videoRenderer: {
                          videoId: 'abcDEF_1234',
                          title: { runs: [{ text: 'System Design; Deep Dive' }] },
                          ownerText: { runs: [{ text: 'Tech Channel' }] },
                          lengthText: { simpleText: '18:24' },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: 'live1234567',
                          title: { simpleText: 'Lofi Live Radio' },
                          longBylineText: { runs: [{ text: 'Lofi Girl' }] },
                          badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'LIVE' } }],
                          viewCountText: { runs: [{ text: '12K watching' }] },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };

    const html = `<!doctype html><html><script>var ytInitialData = ${JSON.stringify(mockData)};</script></html>`;
    const parsed = parseYouTubeSearchHtml(html, 8);

    expect(parsed.blockedByConsent).toBe(false);
    expect(parsed.items).toEqual([
      {
        videoId: 'abcDEF_1234',
        title: 'System Design; Deep Dive',
        author: 'Tech Channel',
        durationText: '18:24',
        isLive: false,
      },
      {
        videoId: 'live1234567',
        title: 'Lofi Live Radio',
        author: 'Lofi Girl',
        durationText: 'LIVE',
        isLive: true,
      },
    ]);
  });

  it('detects consent.youtube.com gate gracefully', () => {
    const html = '<html><body><form action="https://consent.youtube.com/save"></form></body></html>';
    const parsed = parseYouTubeSearchHtml(html);
    expect(parsed.blockedByConsent).toBe(true);
    expect(parsed.items).toEqual([]);
  });
});

