import { describe, expect, it } from 'vitest';
import { parseCallTranscript, toDrafts } from './call-transcript';

const said = (text: string) => parseCallTranscript(text).turns.map((t) => [t.speaker, t.text]);

describe('reading a call transcript', () => {
  it('reads "Name: text", with times, wrapped lines and Hinglish', () => {
    const p = parseCallTranscript(
      `Meera Shah: Uski chai was terrible, yaar.\nBut we laughed.\n[00:01:05] Arjun: It was 9:30 at night.\n0:01:20 - आशा: हाँ, बिल्कुल। Note: he had two cups.\n`,
    );
    expect(p.turns).toEqual([
      { speaker: 'Meera Shah', text: 'Uski chai was terrible, yaar. But we laughed.' },
      { speaker: 'Arjun', text: 'It was 9:30 at night.' },
      { speaker: 'आशा', text: 'हाँ, बिल्कुल। Note: he had two cups.' },
    ]);
    expect(p.speakers[0]).toEqual({ name: 'Meera Shah', words: 8 });
    expect(p.unnamed).toEqual([]);
  });

  it('reads WebVTT voice tags and names, and joins cues of the same person', () => {
    const vtt = `WEBVTT\n\nNOTE made by a tool\n\n1\n00:00:01.000 --> 00:00:03.000 align:start\n<v Meera>We missed\n\n00:00:03.000 --> 00:00:05.000\n<v Meera>the bus &amp; the train.</v>\n\n00:05.000 --> 00:06.000\nArjun: <i>Twice.</i>\n`;
    expect(said(vtt)).toEqual([
      ['Meera', 'We missed the bus & the train.'],
      ['Arjun', 'Twice.'],
    ]);
  });

  it('reads SRT, with Windows line endings and a byte order mark', () => {
    const srt = `\uFEFF1\r\n00:00:01,000 --> 00:00:03,000\r\nMeera: One night\r\non the roof.\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nArjun: Yes.\r\n`;
    expect(said(srt)).toEqual([
      ['Meera', 'One night on the roof.'],
      ['Arjun', 'Yes.'],
    ]);
  });

  it('never gives words without a name to the person who spoke before', () => {
    const vtt = `WEBVTT\n\n00:01.000 --> 00:02.000\nMeera: I was fine.\n\n00:03.000 --> 00:04.000\nI hated every minute.\n\n00:05.000 --> 00:06.000\nMeera: Really.`;
    const p = parseCallTranscript(vtt);
    expect(p.turns.map((t) => t.text)).toEqual(['I was fine.', 'Really.']);
    expect(p.unnamed).toEqual(['I hated every minute.']);
    const plain = parseCallTranscript('Meera: I was fine.\n\nI hated every minute.');
    expect(plain.unnamed).toEqual(['I hated every minute.']);
    const two = `WEBVTT\n\n00:01.000 --> 00:02.000\nwho? <v Meera>Me. <v Arjun>No, me.`;
    expect(said(two)).toEqual([
      ['Meera', 'Me.'],
      ['Arjun', 'No, me.'],
    ]);
  });

  it('gives nothing for empty or nameless text', () => {
    expect(parseCallTranscript('').turns).toEqual([]);
    expect(parseCallTranscript('just some notes').turns).toEqual([]);
  });

  it('stays fast on a very long or hostile transcript', () => {
    const start = performance.now();
    parseCallTranscript('a '.repeat(300_000));
    parseCallTranscript('<v '.repeat(200_000));
    parseCallTranscript('00:00:01.000 --> \n' + '<'.repeat(500_000));
    parseCallTranscript('Meera: hello there\n\n'.repeat(25_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('making drafts', () => {
  it('splits between turns, loses no words, and keeps every draft under the limit', () => {
    const turns = Array.from({ length: 40 }, (_, i) => `Turn ${i}. ${'word '.repeat(60).trim()}.`);
    const drafts = toDrafts(turns, 1000);
    expect(drafts.every((d) => d.length <= 1000)).toBe(true);
    expect(drafts.join('\n\n')).toBe(turns.join('\n\n'));
  });
  it('cuts one very long turn at a sentence, or between words', () => {
    const long = 'We went up to the roof. '.repeat(100).trim();
    const drafts = toDrafts([long], 500);
    expect(drafts.every((d) => d.length <= 500 && d.endsWith('.'))).toBe(true);
    expect(drafts.join(' ').replace(/\s+/g, ' ')).toBe(long);
    expect(toDrafts(['x'.repeat(1200)], 500).map((d) => d.length)).toEqual([500, 500, 200]);
  });
});
