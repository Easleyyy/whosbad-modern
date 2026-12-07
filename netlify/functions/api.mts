import { pgDb } from '../lib/db';
import { isSquareConfigured, realSquareGateway } from '../lib/squareClient';
import { handleReferences } from '../lib/referencesRoutes';
import { handleAchats } from '../lib/achatsRoutes';
import { handleSales } from '../lib/salesRoutes';
import { handleTshirts } from '../lib/tshirtsRoutes';
import { handleAdherents } from '../lib/adherentsRoutes';
import { handleTraining } from '../lib/trainingRoutes';
import { handleSquare } from '../lib/squareRoutes';
import { handleChat } from '../lib/chatRoutes';
import { json } from '../lib/http';
import Anthropic from '@anthropic-ai/sdk';
import { CHAT_SYSTEM_PROMPT } from '../lib/chatSystemPrompt';

// Single entry point for every /api/* route (see netlify.toml) — one Netlify Function instead
// of one per domain, same spirit as the old server.js (one file, many routes), but each
// domain's logic lives in its own testable module under netlify/lib/ (see any *.ts there:
// every handler takes its dependencies as arguments, never reaches for a global).

let anthropic: Anthropic | undefined;

// claude-sonnet-4-5 was retired on 2026-11-30 (every call then failed with a 404, shown in the
// app as "Erreur réseau"). Claude Opus 5.5: thinking is always on there and `temperature` is no
// longer accepted; effort "low" keeps this short JSON extraction fast, which matters because the
// whole call must finish inside Netlify's ~10 s function limit. max_tokens leaves room for the
// thinking that now shares the budget with the JSON answer.
const CHAT_MODEL = 'claude-opus-5-5';

async function askClaude(message: string, today: string): Promise<string> {
  // No SDK retries: a retry after a slow first attempt would only run into Netlify's limit;
  // failing fast lets the app show a clear message instead.
  anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 9_000, maxRetries: 0 });
  const r = await anthropic.beta.messages.create({
    model: CHAT_MODEL,
    max_tokens: 8000,
    output_config: { effort: 'low' },
    // On a safety decline the API re-runs the request on a fallback model inside the same call.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: `${CHAT_SYSTEM_PROMPT}\n\n(Contexte — aujourd'hui : ${today})`,
    messages: [{ role: 'user', content: message }],
  });
  if (r.stop_reason === 'refusal') {
    return JSON.stringify({ action: 'conversation', message: 'Je ne peux pas traiter cette demande telle quelle — reformule-la ?' });
  }
  // With thinking on, the first block is a (empty) thinking block: read the text blocks only.
  return r.content
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
}

export default async (req: Request): Promise<Response> => {
  const path = new URL(req.url).pathname.replace(/^\/api\//, '');
  const [head, ...rest] = path.split('/');
  const sub = rest.join('/');
  const square = isSquareConfigured() ? realSquareGateway() : null;

  try {
    switch (head) {
      case 'references': return handleReferences(req, pgDb, sub);
      case 'achats': return handleAchats(req, pgDb, sub);
      case 'data': return handleSales(req, pgDb, 'data');
      case 'add': return handleSales(req, pgDb, 'add');
      case 'update': return handleSales(req, pgDb, 'update');
      case 'delete': return handleSales(req, pgDb, 'delete');
      case 'tshirts': return handleTshirts(req, pgDb, sub);
      case 'adherents': return handleAdherents(req, pgDb);
      case 'training': return handleTraining(req, pgDb);
      case 'square': return handleSquare(req, pgDb, square, sub);
      case 'chat': return handleChat(req, pgDb, { askClaude, square });
      default: return json({ success: false, error: 'Route inconnue' }, 404);
    }
  } catch (e) {
    console.error(`[/api/${path}]`, e instanceof Error ? e.message : e);
    return json({ success: false, error: e instanceof Error ? e.message : 'Erreur serveur' }, 500);
  }
};
