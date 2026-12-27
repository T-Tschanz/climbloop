import type { Role } from '../types';

export type DraftPick = { slot: number; championId: number; locked: boolean };
export type DraftInput = {
  version: 1;
  phase: 'drafting' | 'finalization';
  queue: number;
  map: number;
  patch: string;
  allies: DraftPick[];
  enemies: DraftPick[];
  localSlot: number;
  role: Role | null;
  remainingMs: number | null;
};
export type DraftEvent =
  | { type: 'session'; input: DraftInput }
  | { type: 'disconnect' | 'dodge' | 'loading' | 'reconnect' };
export type Revision = { generation: number; revision: number };
export type DraftSnapshot = DraftInput & Revision & { deadlineMs: number | null; ready: boolean };
export type RunePage = { primary: number; secondary: number; perks: number[]; shards: number[] };
export type ItemBlock = { label: string; items: number[] };
export type Candidate = {
  id: string; label: string; championId: number; role: Role;
  page: RunePage; blocks: ItemBlock[];
};
// Only reviewed (or synthetic) catalogs may produce choices. See recommend().
export type CatalogSource = 'fixture' | 'reviewed' | 'unreviewed';
export type Catalog = {
  version: 1; patch: string; map: number; source: CatalogSource;
  candidates: Candidate[];
};
export type Counts = { wins: number; games: number };
export type EvidencePack = {
  version: 1; patch: string; source: 'fixture' | 'reviewed'; cutoff: number;
  championId: number; role: Role; priorStrength: number; baseline: Counts;
  rows: { candidateId: string; context: string; counts: Counts }[];
};
export type Choice = Candidate & {
  reasons: string[]; score: number;
  evidence: null | (Counts & { adjusted: number; context: string });
};
export type Recommendation = Revision & {
  version: 1; patch: string; choices: Choice[]; reason: string;
  source: CatalogSource; packId: string; expiresMs: number | null;
};
export type ApplyRequest = Revision & {
  version: 1; confirmation: string; choiceId: string; packId: string;
  parts: ('runes' | 'items')[];
};
export type PartResult = { status: 'skipped' | 'verified' | 'failed' | 'unknown'; reason: string };
export type ApplyResult = { version: 1; runes: PartResult; items: PartResult };

// Defense in depth on projected public objects. Adapters must still allowlist their own fields.
export function assertPublicV1(value: unknown): void {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1)
    throw new Error('Unsupported draft schema');
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node)) {
      if (/puuid|summoner|account|riotid|gamename|tagline|displayname|playername|authorization|password|token|apikey|credential/i.test(key.replace(/[^a-z]/gi,'')))
        throw new Error('Private field in public draft data');
      visit(child);
    }
  }
  visit(value);
}
