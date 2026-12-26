export type Settings = {
  registryUrl: string;
  catalogPackage: string;
  catalogPublicJwk?: string;
  siteListRegistryUrl: string;      // the registry of the tools when it is not given
  siteListPublicKey?: string;       // base64 of the SPKI
  studies?: { studiesUrl: string; coordinatorUrl: string; loginIssuer: string; loginClientId: string };
};

const STUDY_KEYS = ['studiesUrl', 'coordinatorUrl', 'loginIssuer', 'loginClientId'] as const;
const DEFAULT_CATALOG_PACKAGE = 'biochef-plugins-index';

export class SettingsError extends Error {}

let current: Settings | undefined;

// A server fills every key it knows, so an empty text means the setting is not there.
function text(object: Record<string, unknown>, key: string): string | undefined {
  const value = object[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new SettingsError(`settings.json has a ${key} that is not text.`);
  return value;
}

export function parseSettings(body: string): Settings {
  let object: unknown;
  try {
    object = JSON.parse(body);
  } catch {
    throw new SettingsError('settings.json is not JSON.');
  }
  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    throw new SettingsError('settings.json is not a JSON object.');
  }
  const values = object as Record<string, unknown>;
  const registryUrl = text(values, 'registryUrl');
  if (!registryUrl) throw new SettingsError('settings.json does not say which registry has the tools.');

  const settings: Settings = {
    registryUrl,
    catalogPackage: text(values, 'catalogPackage') ?? DEFAULT_CATALOG_PACKAGE,
    catalogPublicJwk: text(values, 'catalogPublicJwk'),
    siteListRegistryUrl: text(values, 'siteListRegistryUrl') ?? registryUrl,
    siteListPublicKey: text(values, 'siteListPublicKey'),
  };

  const study = Object.fromEntries(STUDY_KEYS.map((key) => [key, text(values, key)]));
  const missing = STUDY_KEYS.filter((key) => !study[key]);
  if (missing.length === 0) {
    settings.studies = study as Settings['studies'];
  } else if (missing.length < STUDY_KEYS.length) {
    console.warn(`settings.json has no ${missing.join(', ')}, so studies are off.`);
  }
  return settings;
}

export async function loadSettings(url = 'settings.json'): Promise<Settings> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new SettingsError('settings.json could not be fetched. The server did not answer.');
  }
  if (!response.ok) throw new SettingsError(`settings.json could not be fetched. The server answered ${response.status}.`);
  current = parseSettings(await response.text());
  return current;
}

export function settings(): Settings {
  if (!current) throw new Error('The settings are read before the page is drawn, and they are not there.');
  return current;
}
