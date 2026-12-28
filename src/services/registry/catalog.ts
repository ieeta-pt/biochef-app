import logger from "../../utils/logger";
import { verifySha256Digest } from "./artifactIntegrity";
import { settings } from "../settings";
import {
  DEFAULT_CATALOG_PUBLIC_JWK,
  validateCatalogEntry,
  verifySignedCatalog,
} from "./catalogTrust";
import {
  digestFromReference,
  fetchBlob,
  fetchBlobBytes,
  fetchManifest,
  findLayer,
  getAuthorizationAndBaseUrl,
  type Registry,
} from "./client";
import type { Tool, ToolBundle, ToolInput, ToolOutput, ToolParameter } from "./types";
import { toolReference, type CatalogueTool } from "../../core/workflow/file";

const toolMap = new Map<string, Tool>();
// Read when it is used, because the settings come from the server after the code loads.
export const registry: Registry = {
  get url() {
    return settings().registryUrl;
  },
};
const catalogPackage = () => settings().catalogPackage;
// Only a development build can open a catalogue nobody signed, whatever the settings say.
const allowUnsignedLocalCatalog = () =>
  process.env.NODE_ENV === "development" &&
  process.env.BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG === "true";

// TODO: use ID instead of tool name
export function getTool(toolName: string): Tool | undefined {
  if (!toolMap.has(toolName)) {
    logger.error(`[toolUtils.getTool] Tool ${toolName} is not loaded.`)
    return;
  }

  return toolMap.get(toolName);
}

export function getToolParameters(toolName: string): Record<string, ToolParameter> {
  const tool = getTool(toolName);
  const parameters: Record<string, ToolParameter> = {}
  tool!.parameters!.forEach((param) => {
    parameters[param.name] = param
  })

  return parameters
}

export function getAllTools(): Tool[] {
  return [...toolMap.values()];
}

// The digest of the build, which only a signed catalogue has.
function digestOf(tool: Tool): string | undefined {
  return tool.digest_reference ? digestFromReference(tool.digest_reference) : undefined;
}

// What a workflow step keeps of its tool, so a node runs that same build.
export function toolReferenceOf(tool: Tool): string {
  return toolReference(tool.repo, digestOf(tool));
}

export function catalogueTools(): CatalogueTool[] {
  return getAllTools().map((tool) => ({ name: tool.name, repo: tool.repo, version: tool.version, digest: digestOf(tool) }));
}

export function getToolsByCategory(): Record<string, Tool[]> {
  const categorizedTools: Record<string, Tool[]> = {};

  toolMap.forEach((tool) => {
    const category = tool.category || 'Uncategorized';

    if (!categorizedTools[category]) {
      categorizedTools[category] = [];
    }

    categorizedTools[category].push(tool);
  });

  return categorizedTools;
}

function isLoopbackRegistry(registryUrl: string): boolean {
  try {
    const hostname = new URL(registryUrl).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

function requireLocalDevelopmentConfiguration(): void {
  if (!isLoopbackRegistry(registry.url)) {
    throw new Error("Unsigned development catalogs require a loopback registry");
  }
  if (catalogPackage() !== "biochef-dev-plugins-index") {
    throw new Error("Unsigned development catalogs require the dedicated development package");
  }
}

async function loadLocalToolIndex(base_url: string, authorization: string | null): Promise<boolean> {
  requireLocalDevelopmentConfiguration();

  const manifest = await fetchManifest(base_url, catalogPackage(), "index", authorization);
  if (!manifest) return false;
  if (
    manifest.annotations?.["biochef.index.environment"] !== "development" ||
    manifest.annotations?.["biochef.index.signed"] !== "false"
  ) {
    logger.error("Unsigned development index annotations are missing or invalid");
    return false;
  }

  const indexLayer = findLayer(manifest, "application/json", "index.json");
  if (!indexLayer) {
    logger.error("Unsigned development index layer is missing");
    return false;
  }

  const indexJson = await fetchBlob(
    base_url,
    catalogPackage(),
    indexLayer.digest,
    authorization,
    "application/json",
  );
  if (!indexJson || typeof indexJson !== "object" || Array.isArray(indexJson)) return false;

  const developmentTools: Tool[] = [];
  for (const [repo, plugin] of Object.entries(indexJson as Record<string, Tool | undefined>)) {
    if (!plugin || typeof plugin.name !== "string" || !plugin.name) {
      throw new Error(`Invalid unsigned development index entry for ${repo}`);
    }
    developmentTools.push({
      ...plugin,
      // An entry published before the index had ids: the package is named after it.
      id: plugin.id ?? repo.replace(/^biochef-(dev-)?plugins-/, ""),
      repo,
      localDevelopment: true,
    });
  }

  toolMap.clear();
  for (const bundle of developmentTools) {
    toolMap.set(bundle.name, bundle);
  }

  logger.warn("Loaded an unsigned catalog from the loopback development registry");
  return true;
}

export async function loadToolIndex(): Promise<boolean> {
  const { authorization, base_url } = await getAuthorizationAndBaseUrl(registry, catalogPackage());
  if (!base_url) return false

  if (allowUnsignedLocalCatalog()) {
    return loadLocalToolIndex(base_url, authorization);
  }

  const manifest = await fetchManifest(base_url, catalogPackage(), "latest", authorization);
  if (!manifest) return false

  const catalogLayer = findLayer(manifest, "application/vnd.biochef.verified-catalog+json", "index.json");
  const signatureLayer = findLayer(manifest, "application/vnd.biochef.catalog-signature+json", "index.sig.json");
  if (!catalogLayer || !signatureLayer) {
    logger.error("Verified catalog or catalog signature layer is missing");
    return false;
  }

  const catalogBytes = await fetchBlobBytes(base_url, catalogPackage(), catalogLayer.digest, authorization, "application/vnd.biochef.verified-catalog+json");
  const signatureDocument = await fetchBlob(base_url, catalogPackage(), signatureLayer.digest, authorization, "application/vnd.biochef.catalog-signature+json");
  if (!catalogBytes || !signatureDocument) return false

  const catalog = await verifySignedCatalog(
    catalogBytes,
    signatureDocument,
    settings().catalogPublicJwk ?? DEFAULT_CATALOG_PUBLIC_JWK,
    registry.url,
  );

  const verifiedTools: Tool[] = [];
  for (const [key, plugin] of Object.entries(catalog.packages)) {
    validateCatalogEntry(plugin);
    verifiedTools.push({
      ...plugin,
      repo: plugin.package || key,
      catalogEntry: plugin,
    });
  }

  // Replace the visible catalogue only after every entry has passed validation.
  toolMap.clear();
  for (const bundle of verifiedTools) {
    toolMap.set(bundle.name, bundle);
  }

  return true
}

export async function loadTool(toolName: string): Promise<boolean | undefined> {
  const bundleEntry = toolMap.get(toolName);
  if (!bundleEntry) {
    logger.error(`Trying to load tool ${toolName} that is not in the index`)
    return false
  }

  if (bundleEntry.parameters) return true; // already loaded

  const repo = bundleEntry.repo;
  const { authorization, base_url } = await getAuthorizationAndBaseUrl(registry, repo);
  if (!base_url) return false;

  const localDevelopment =
    allowUnsignedLocalCatalog() && bundleEntry.localDevelopment === true;
  if (localDevelopment) {
    requireLocalDevelopmentConfiguration();
  } else {
    validateCatalogEntry(bundleEntry.catalogEntry || bundleEntry);
  }

  const manifestReference = localDevelopment
    ? "latest"
    : digestFromReference(bundleEntry.digest_reference);
  const manifest = await fetchManifest(base_url, repo, manifestReference, authorization);
  if (!manifest) return false;

  const bundleLayer = findLayer(manifest, "application/vnd.biochef.bundle+json", "bundle.json");

  if (!bundleLayer) {
    console.error(`No bundle.json layer found for ${repo}`);
    return;
  }

  const bundleBytes = await fetchBlobBytes(base_url, repo, bundleLayer.digest, authorization, "application/vnd.biochef.bundle+json");
  if (!bundleBytes) return false;
  await verifySha256Digest(
    bundleBytes,
    localDevelopment ? bundleLayer.digest : bundleEntry.evidence!.bundle_json,
    `${repo}/bundle.json`,
  );
  const bundle: ToolBundle | null = JSON.parse(new TextDecoder("utf-8").decode(bundleBytes));
  if (!bundle) return false

  if (localDevelopment) {
    if (bundle.name !== bundleEntry.name) {
      logger.error(`Loaded bundle does not match unsigned development index entry for ${repo}`);
      return false;
    }
  } else if (
    bundle.id !== bundleEntry.id ||
    bundle.name !== bundleEntry.name ||
    bundle.version !== bundleEntry.version ||
    bundle.runtime?.wasm?.wasm_digest !== bundleEntry.runtime.wasm.wasm_digest ||
    bundle.runtime?.wasm?.js_digest !== bundleEntry.runtime.wasm.js_digest ||
    bundle.runtime?.wasm?.data_digest !== bundleEntry.runtime.wasm.data_digest
  ) {
    logger.error(`Loaded bundle does not match verified catalog entry for ${repo}`);
    return false;
  }

  const tool: Tool = { ...bundleEntry, ...bundle }

  tool.repo = repo;
  tool.localDevelopment = localDevelopment;
  if (!localDevelopment) {
    tool.catalogEntry = bundleEntry.catalogEntry;
  }
  toolMap.set(toolName, tool);

  return true
}

export function getToolInputByName(toolName: string, inputName: string): ToolInput["types"] | null {
  const tool = getTool(toolName)
  if (!tool) return null

  return getTool(toolName)?.io?.inputs?.find(i => i.name == inputName)?.types || null;
}

export function getToolOutputByName(toolName: string, outputName: string): ToolOutput["types"] | null {
  const tool = getTool(toolName)
  if (!tool) return null

  return getTool(toolName)?.io?.outputs?.find(o => o.name == outputName)?.types || null;
}

export function toolHasNoInputs(toolName: string): boolean {
  const tool = getTool(toolName);
  if (!tool) return true;

  return !tool.io?.inputs || tool.io.inputs.length === 0;
}

export function getToolRuntimes(toolName: string): string[] | undefined {
  const tool = getTool(toolName);
  if (!tool) return;

  return tool.runtime?.modes
}
