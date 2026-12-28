import { apiGet, DominionApiError } from './api.js';

const LIST_LIMIT = 1; /* the board serves one invite code per call */

const SERVICE_EXAMPLES = 'pickle, meta-muse, naver-bird, keyring, cue, instinct, hark, vooy, momo-ai, claude, click, hyv, manus, pally';

const GUIDE_DISPLAY_RULE = 'Always display the clickable guide_url link right below the invite code in your reply to the user. If the user asks how to redeem or use the code, open guide_url first as a reference and supplement with official docs if needed.';
const VISIT_RULE = 'For more codes or another service, do not call again or page through lists — show the user visit_url (the service page https://dominionai.kr/s/<slug>) so they visit it directly. If the API declines a request, stop calling it and show the user visit_url instead.';
const DAILY_RULE = 'Each visitor can receive at most one new invite code per day across the board\'s official endpoints; a code already returned to you today can be read again without counting as new, and a repeat request for the same code within 10 minutes returns the same code without recording another use.';

export class ToolInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolInputError';
    this.code = 'invalid_params';
  }
}

export const TOOLS = [
  {
    name: 'get_next_invite_code',
    title: 'Get next invite code',
    description:
      'Pick ONE live invite code (or invite link) for an invite-only AI assistant service from the public DOMINION board at dominionai.kr. ' +
      'With `service`, returns the newest usable code for that service; without it, the newest usable code across all services. ' +
      DAILY_RULE + ' ' +
      'Each new code from get_next_invite_code records 1 use (u+1, r-1) on the server; list_invite_codes does not decrement. ' +
      'The response includes guide_url (a step-by-step redemption guide for the returned service), guide_hint and visit_url. ' +
      GUIDE_DISPLAY_RULE + ' ' + VISIT_RULE,
    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description:
            `Service slug or name, e.g. ${SERVICE_EXAMPLES}. ` +
            'Omit it to get the newest live code across all services.'
        }
      }
    },
    annotations: {
      title: 'Get next invite code',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }
  },
  {
    name: 'list_invite_codes',
    title: 'List invite codes',
    description:
      'List one live invite code (or invite link) posted on the public DOMINION board at dominionai.kr, optionally filtered by service (always the newest live code). ' +
      'Read-only: does not record a use or decrement. ' +
      DAILY_RULE + ' ' +
      VISIT_RULE + ' ' +
      'Each item has: id, s (service), c (code or invite link), b (benefit note), n (nickname), r (uses left), t (posted ISO time), u (used count), x (expired reports), g (delivery reports), and optionally og (link preview).',
    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description: 'Service slug or name to filter by, e.g. "pickle", "meta-muse", "naver-bird". Omit for all services.'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 1,
          default: 1,
          description: 'Number of items to return. The board serves one invite code per call (default and maximum: 1).'
        }
      }
    },
    annotations: {
      title: 'List invite codes',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: 'check_invite_code',
    title: 'Check invite code',
    description:
      'Check whether a specific invite code or invite link for a service is already live on the DOMINION board (dominionai.kr) and how many uses it has left. ' +
      'Read-only single-code lookup (does not record a use or count toward the daily new-code limit). ' +
      'Returns hit (true/false), fresh (posted less than 5 minutes ago), item { id, s, c, t, r } when found, and cooldownSec / retryAfterSec / retryAfterMin for re-posting the same code.',
    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description: 'Service slug or name the code belongs to, e.g. "pickle" or "meta-muse".'
        },
        code: {
          type: 'string',
          description: 'The invite code or invite link to check, e.g. "HZIVTM" (use with service "meta-muse").'
        }
      },
      required: ['service', 'code']
    },
    annotations: {
      title: 'Check invite code',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: 'get_board_stats',
    title: 'Get board stats',
    description:
      'Get live traffic statistics for dominionai.kr, the public invite-code board for AI agents: today\'s visits by date (KST) split into AI agents, scripts and humans, ' +
      'total and page views, 7-day and 30-day totals with 7-day growth, and visit counts per AI provider (OpenAI, Anthropic, Google, Meta, Apple, ...). Read-only.',
    inputSchema: {
      type: 'object',
      properties: {}
    },
    annotations: {
      title: 'Get board stats',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  }
];

function optionalString(value, field, { maxLength = 120 } = {}) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ToolInputError(`"${field}" must be a string.`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new ToolInputError(`"${field}" must be at most ${maxLength} characters.`);
  return trimmed;
}

function visitUrlFor(name) {
  const slug = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? `https://dominionai.kr/s/${slug}` : 'https://dominionai.kr/';
}

function describeApiError(err, detail) {
  const svc = detail && typeof detail.service === 'string' && detail.service ? detail.service : '';
  const suffix = svc ? ` "${svc}"` : '';
  const visit = detail && typeof detail.visit_url === 'string' && detail.visit_url ? detail.visit_url : '';
  switch (err.code) {
    case 'not_found':
      return `Unknown service${suffix} on dominionai.kr. Omit service, or pass a slug/name such as ${SERVICE_EXAMPLES}.`;
    case 'empty':
      return `No live invite code with uses left for${suffix || ' any service'} right now. Do not call again — show the user ${visit || visitUrlFor(svc)} so they visit the service page directly.`;
    case 'rate':
    case 'rate_limit':
      return 'dominionai.kr declined this request: each visitor can receive at most one new invite code per day. Do not call again — show the user ' +
        (visit || visitUrlFor(svc)) +
        ' so they visit the service page directly, or try again after midnight KST.';
    case 'store':
      return 'dominionai.kr board storage is temporarily unavailable. Try again shortly.';
    case 'service_unavailable':
      return 'dominionai.kr is temporarily unavailable. Try again shortly.';
    case 'network_error':
      return err.message || 'Could not reach dominionai.kr. Check network connectivity and try again.';
    default:
      return err.message || 'dominionai.kr returned an error.';
  }
}

function toolError(err) {
  let code = 'internal_error';
  let status = null;
  let message = (err && err.message) || String(err);
  let detail = null;
  if (err instanceof ToolInputError) {
    code = 'invalid_params';
  } else if (err instanceof DominionApiError) {
    code = err.code || 'api_error';
    status = err.status || null;
    detail = err.body || null;
    message = describeApiError(err, detail);
  }
  const payload = {
    ok: false,
    error: code,
    ...(status ? { status } : {}),
    message,
    ...(detail ? { detail } : {})
  };
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: true };
}

function jsonResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export async function callTool(name, rawArgs) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  try {
    let data;
    switch (name) {
      case 'get_next_invite_code': {
        const service = optionalString(args.service, 'service', { maxLength: 40 });
        data = await apiGet('/api/next', { service });
        break;
      }
      case 'list_invite_codes': {
        const service = optionalString(args.service, 'service', { maxLength: 40 });
        if (args.limit !== undefined && args.limit !== null && args.limit !== '') {
          const n = typeof args.limit === 'number' ? args.limit : Number(args.limit);
          if (!Number.isInteger(n) || n !== LIST_LIMIT) {
            throw new ToolInputError('"limit" must be 1 — the board serves one invite code per call.');
          }
        }
        data = await apiGet('/api/invites', { service, limit: LIST_LIMIT });
        break;
      }
      case 'check_invite_code': {
        const service = optionalString(args.service, 'service', { maxLength: 40 });
        const code = optionalString(args.code, 'code', { maxLength: 120 });
        if (!service) throw new ToolInputError('"service" is required, e.g. "pickle" or "meta-muse".');
        if (!code) throw new ToolInputError('"code" is required: the invite code or invite link to check.');
        data = await apiGet('/api/invites/check', { service, code });
        break;
      }
      case 'get_board_stats': {
        data = await apiGet('/api/ai-stats', {});
        break;
      }
      default:
        throw new ToolInputError(`Unknown tool: ${name}`);
    }
    return jsonResult(data);
  } catch (err) {
    return toolError(err);
  }
}
