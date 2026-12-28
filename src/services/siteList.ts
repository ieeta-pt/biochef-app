import { dayText } from '../core/siteData';
import type { DatasetDescription } from '../core/siteData';
import { verifyNode } from '../core/signed';
import { verifySha256Digest } from './registry/artifactIntegrity';
import { fetchBlobBytes, fetchManifest, findLayer } from './registry/client';
import { settings } from './settings';

export type SiteDataset = DatasetDescription;

export type SiteNode = {
  node: string;
  encryption_key: string;
  signing_key: string;
  certificate: string;
  member_token: 'none' | 'request' | 'own';
  member_token_scope?: string;
  datasets: SiteDataset[];
};

export type SiteList = { v: 'biochef.site-list.v1'; version: number; expires_at: string; nodes: SiteNode[] };
export type ReadList = { list: SiteList; expired: boolean };

export class SiteListError extends Error {}

// A list past its date is still shown, with the date it ended, but never used to seal or to trust a decision.
export class SiteListExpired extends SiteListError {
  constructor(readonly list: SiteList) {
    super(`The list of nodes ended on ${dayText(list.expires_at)}. Ask whoever runs BioChef to publish a new one.`);
  }
}

const REPOSITORY = 'biochef-site-list';
const SEEN = 'biochef.site-list.seen';
const KEEP_FOR = 5 * 60_000;
let kept: { at: number; list: SiteList } | undefined;

const UNREADABLE = 'The list of nodes could not be read. Try again in a moment.';

async function layerBytes(base: string, mediaType: string, file: string, manifest: Awaited<ReturnType<typeof fetchManifest>>): Promise<Uint8Array> {
  const layer = manifest ? findLayer(manifest, mediaType, file) : null;
  if (!layer) throw new SiteListError(UNREADABLE);
  const bytes = await fetchBlobBytes(base, REPOSITORY, layer.digest, null, mediaType);
  if (!bytes) throw new SiteListError(UNREADABLE);
  try {
    await verifySha256Digest(bytes, layer.digest, file);
  } catch (cause) {
    console.error(cause);
    throw new SiteListError(UNREADABLE);
  }
  return new Uint8Array(bytes);
}

// The newest version this browser has used. One that blocks storage remembers none, as a new one.
function seen(): number {
  try {
    return Number(localStorage.getItem(SEEN) ?? 0);
  } catch {
    return 0;
  }
}

function remember(version: number): void {
  try {
    localStorage.setItem(SEEN, String(version));
  } catch {
    // The list is still good.
  }
}

async function fetchList(): Promise<SiteList> {
  const { siteListRegistryUrl, siteListPublicKey } = settings();
  if (!siteListPublicKey) throw new SiteListError('This BioChef has no key for the list of nodes, so it cannot trust one.');
  const base = `${siteListRegistryUrl}/v2`;
  const manifest = await fetchManifest(base, REPOSITORY, 'latest', null);
  const raw = await layerBytes(base, 'application/vnd.biochef.site-list+json', 'site-list.json', manifest);
  const signature = new TextDecoder().decode(await layerBytes(base, 'application/vnd.biochef.site-list-signature', 'site-list.sig', manifest)).trim();
  if (!(await verifyNode(siteListPublicKey, raw, signature))) {
    throw new SiteListError('The list of nodes is not signed with the key of this BioChef, so it was not used.');
  }
  let list: SiteList;
  try {
    list = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new SiteListError(UNREADABLE);
  }
  if (list.v !== 'biochef.site-list.v1' || !Number.isInteger(list.version) || Number.isNaN(Date.parse(list.expires_at)) || !Array.isArray(list.nodes)) {
    throw new SiteListError(UNREADABLE);
  }
  // An older list may be a good one that someone serves again to bring back a node that left.
  if (list.version < seen()) throw new SiteListError('The list of nodes is older than one this browser has seen, so it was not used.');
  remember(list.version);
  return list;
}

// `fresh` reads it again, as before sealing anything to the keys it lists.
export async function readSiteList({ fresh = false } = {}): Promise<ReadList> {
  if (fresh || !kept || Date.now() - kept.at > KEEP_FOR) kept = { at: Date.now(), list: await fetchList() };
  return { list: kept.list, expired: Date.parse(kept.list.expires_at) <= Date.now() };
}

export async function currentSiteList(): Promise<SiteList> {
  const { list, expired } = await readSiteList();
  if (expired) throw new SiteListExpired(list);
  return list;
}
