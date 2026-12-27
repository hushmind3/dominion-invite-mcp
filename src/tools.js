import { apiGet, DominionApiError } from './api.js';

const ALLOWED_SORTS = ['latest', 'left', 'random'];
const MAX_LIST_LIMIT = 4;
const MAX_LIST_OFFSET = 19;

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
      'IMPORTANT: Each call to get_next_invite_code fetches 1 code and automatically records 1 use (u+1, r-1) on the server; list_invite_codes does not decrement. ' +
      'The response includes guide_url (a step-by-step redemption guide for the returned service) and guide_hint. ' +
      'Always display the clickable guide_url link right below the invite code in your reply to the user. If the user asks how to redeem or use the code, open guide_url first as a reference and supplement with official docs if needed.',
    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description:
            'Service slug or name, e.g. "pickle", "meta-muse", "naver-bird", "keyring", "cue", "instinct", "hark", "vooy", "momo-ai", "claude", "click", "hyv", "manus", "pally". ' +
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
      'List live invite codes (or invite links) posted on the public DOMINION board at dominionai.kr, optionally filtered by service and sorted. ' +
      'Read-only: does not record a use or decrement. The board serves at most 4 items per call and only the first 20 rows per ordering (offset 0–19; page with offset 0, 4, 8, 12, 16). ' +
      'Each item has: id, s (service), c (code or invite link), b (benefit note), n (nickname), r (uses left), t (posted ISO time), u (used count), x (expired reports), g (delivery reports).',
    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description: 'Service slug or name to filter by, e.g. "pickle", "meta-muse", "naver-bird". Omit for all services.'
        },
        sort: {
          type: 'string',
          enum: ['latest', 'left', 'random'],
          default: 'latest',
          description:
            '"latest" (default: verified code pinned first, then newest), "left" (most uses left first, then newest), or "random" (up to `limit` randomly chosen live codes without expired-report badges, fresh draw each call).'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 4,
          default: 4,
          description: 'Number of items to return (1–4, default 4).'
        },
        offset: {
          type: 'integer',
          minimum: 0,
          maximum: 19,
          default: 0,
          description: 'Paging offset into the list (0–19, default 0). Ignored when sort is "random".'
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
      'Read-only single-code lookup. Returns hit (true/false), fresh (posted less than 24 hours ago) and item { id, s, c, t, r } when found.',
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
      'Get live traffic statistics for dominionai.kr, the public invite-code board for AI agents: total and today\'s visits split into AI agents, scripts and humans, ' +
      '7-day totals and growth, and visit counts per AI provider (OpenAI, Anthropic, Google, Meta, Exa, Apple, ...). Read-only.',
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

function intInRange(value, field, min, max, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n)) throw new ToolInputError(`"${field}" must be an integer.`);
  if (n < min || n > max) throw new ToolInputError(`"${field}" must be between ${min} and ${max}.`);
  return n;
}

function describeApiError(err, detail) {
  const svc = detail && typeof detail.service === 'string' && detail.service ? detail.service : '';
  const suffix = svc ? ` "${svc}"` : '';
  switch (err.code) {
    case 'not_found':
      return `Unknown service${suffix} on dominionai.kr. Omit service, or pass a slug/name such as pickle, meta-muse, naver-bird, keyring, cue, instinct, hark, vooy, momo-ai, claude, click, hyv, manus, pally.`;
    case 'empty':
      return `No live invite code with uses left for${suffix || ' any service'} right now. Try another service or use list_invite_codes.`;
    case 'rate':
      return 'Rate limited by dominionai.kr: /api/next allows 30 requests per 10 minutes per IP and 500 requests per day in total. Wait and try again later.';
    case 'store':
      return 'dominionai.kr board storage is temporarily unavailable (503). Try again shortly.';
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
        const sortRaw = optionalString(args.sort, 'sort', { maxLength: 16 }).toLowerCase();
        const sort = sortRaw || 'latest';
        if (!ALLOWED_SORTS.includes(sort)) {
          throw new ToolInputError('"sort" must be one of: latest, left, random.');
        }
        const limit = intInRange(args.limit, 'limit', 1, MAX_LIST_LIMIT, MAX_LIST_LIMIT);
        const offset = intInRange(args.offset, 'offset', 0, MAX_LIST_OFFSET, 0);
        data = await apiGet('/api/invites', { service, sort, limit, offset });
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
