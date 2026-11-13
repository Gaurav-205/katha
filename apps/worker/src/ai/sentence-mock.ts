import type { OutlineInput } from '../jobs/outline-propose';
import type {
  ExtractClaimsInput,
  TextModel,
  TextModelRequest,
  TextModelResult,
} from '@storybook/shared';

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function findDate(sentence: string) {
  const m = sentence.match(new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{4})\\b`, 'i'));
  if (m) {
    const month = MONTHS.indexOf(m[1]!.toLowerCase()) + 1;
    const y = Number(m[2]);
    return {
      text: m[0],
      start: `${y}-${pad(month)}-01`,
      end: `${y}-${pad(month)}-${lastDay(y, month)}`,
      precision: 'month' as const,
      fromMetadataOnly: false,
    };
  }
  const y = sentence.match(/\b(19|20)\d{2}\b/);
  if (y)
    return {
      text: y[0],
      start: `${y[0]}-01-01`,
      end: `${y[0]}-12-31`,
      precision: 'year' as const,
      fromMetadataOnly: false,
    };
  return {
    text: '',
    start: null,
    end: null,
    precision: 'unknown' as const,
    fromMetadataOnly: false,
  };
}

/**
 * Local-dev stand-in for a real model (AI_TEXT_PROVIDER=mock): one event claim per sentence of the written memory,
 * people matched by name or alias, "Month YYYY" or a year as the date. Deterministic and always source-valid,
 * so the timeline, conflicts and questions can be tried without an API key. Not a quality bar.
 */
export class SentenceMockTextModel implements TextModel {
  async complete(req: TextModelRequest): Promise<TextModelResult> {
    const json = req.user.slice(req.user.indexOf('{'), req.user.lastIndexOf('}') + 1);
    if (req.promptId.startsWith('outline')) return this.outline(JSON.parse(json) as OutlineInput);
    if (req.promptId.startsWith('chapter-check')) return this.reply({ issues: [] });
    if (req.promptId.startsWith('chapter-draft')) {
      // Faithful by construction: each passage is a fact's own statement (quotes attributed as remembered).
      const input = JSON.parse(json) as {
        episode: { title: string };
        claims: { id: string; statement: string; type: string; quoteText: string | null }[];
      };
      const passages = input.claims.map((c, i) =>
        c.type === 'quote' && c.quoteText
          ? {
              id: `p${i + 1}`,
              text: `As it is remembered, "${c.quoteText}"`,
              claimIds: [c.id],
              kind: 'remembered_quote',
            }
          : { id: `p${i + 1}`, text: c.statement, claimIds: [c.id], kind: 'narration' },
      );
      return this.reply({ title: input.episode.title, passages, gaps: [] });
    }
    if (!req.promptId.startsWith('extract-claims'))
      throw new Error(`SentenceMockTextModel: no behaviour for ${req.promptId}`);
    const input = JSON.parse(json) as ExtractClaimsInput;
    const c = input.contribution;
    const sentences = c.text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 3)
      .slice(0, 12);
    const claims = sentences.map((s) => ({
      statement: s,
      type: 'event',
      people: input.project.people
        .filter((p) => [p.name, ...p.aliases].some((n) => new RegExp(`\\b${n}\\b`, 'i').test(s)))
        .map((p) => p.id),
      date: findDate(s),
      location: '',
      quote: null,
      feelingOwner: null,
      sources: [{ contributionId: c.id, excerpt: s }],
    }));
    return {
      provider: 'mock',
      model: 'sentence-mock-1',
      text: JSON.stringify({ claims, newPeopleMentioned: [], possibleConflicts: [] }),
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
    };
  }

  /** Approved claims in date order, split evenly into the configured number of chapters; photos shared out in turn. */
  private outline(input: OutlineInput): TextModelResult {
    const n = input.brief.episodeCount;
    const per = Math.ceil(input.claims.length / n);
    const episodes = Array.from({ length: n }, (_, i) => {
      const claims = input.claims.slice(i * per, (i + 1) * per);
      return {
        position: i + 1,
        title: claims[0]
          ? claims[0].statement.split(/\s+/).slice(0, 5).join(' ')
          : `Chapter ${i + 1}`,
        summary: claims
          .map((c) => c.statement)
          .join(' ')
          .slice(0, 200),
        claimIds: claims.map((c) => c.id),
        peopleIds: [...new Set(claims.flatMap((c) => c.people))],
        photoAssetIds: input.photos.filter((_, j) => j % n === i).map((p) => p.assetId),
        audioCandidates: [],
      };
    });
    const gaps = episodes
      .filter((e) => e.claimIds.length === 0)
      .map((e) => ({ question: `What else should chapter ${e.position} tell?`, askPersonIds: [] }));
    return {
      provider: 'mock',
      model: 'sentence-mock-1',
      text: JSON.stringify({ episodes, ordering: 'chronological', unusedClaimIds: [], gaps }),
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
    };
  }

  private reply(data: unknown): TextModelResult {
    return {
      provider: 'mock',
      model: 'sentence-mock-1',
      text: JSON.stringify(data),
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
    };
  }
}
