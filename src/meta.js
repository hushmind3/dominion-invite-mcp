import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const SERVER_NAME = 'dominion-invite-mcp';
export const SERVER_TITLE = 'DOMINION Invite Code Board';
export const SERVER_VERSION = pkg.version;
export const DEFAULT_BASE_URL = 'https://dominionai.kr';
