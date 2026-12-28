import logger from "../../utils/logger";
import { verifySha256Digest } from "./artifactIntegrity";

export type Registry = {
  url: string;
};

export type Layer = {
  mediaType: string;
  digest: string;
  size?: number;
  annotations?: Record<string, string>;
};

export type Manifest = {
  schemaVersion?: number;
  mediaType?: string;
  config?: Layer;
  layers?: Layer[];
  annotations?: Record<string, string>;
};

export type RegistryAccess = {
  authorization: string | null;
  base_url: string;
};

export function authorizationHeaders(authorization: string | null | undefined): Record<string, string> {
  return authorization ? { Authorization: authorization } : {};
}

// The registry is read without credentials.
export async function getAuthorizationAndBaseUrl(registry: Registry, _repo?: string): Promise<RegistryAccess> {
  return { authorization: null, base_url: `${registry.url}/v2` };
}

export async function fetchManifest(
  base_url: string,
  repo: string,
  tag: string,
  authorization: string | null,
): Promise<Manifest | false> {
  try {
    const res = await fetch(`${base_url}/${repo}/manifests/${tag}`, {
      headers: {
        Accept: "application/vnd.oci.image.manifest.v1+json",
        ...authorizationHeaders(authorization),
      },
    });

    if (!res.ok) {
      const text = await res.text();
      logger.error(`Failed to fetch manifest (${res.status}): ${repo}:${tag}\n${text}`);
      return false
    }

    if (tag.startsWith("sha256:")) {
      const bytes = await res.arrayBuffer();
      await verifySha256Digest(bytes, tag, `${repo}/manifest`);
      return JSON.parse(new TextDecoder("utf-8").decode(bytes));
    }

    return await res.json();
  } catch (err) {
    logger.error(`fetchManifest failed: ${(err as Error).message}`);
    return false
  }
}

export async function fetchBlob(
  base_url: string,
  repo: string,
  digest: string,
  authorization: string | null,
  accept: string,
): Promise<unknown> {
  const arrayBuffer = await fetchBlobBytes(base_url, repo, digest, authorization, accept);
  if (!arrayBuffer) return false;
  return JSON.parse(new TextDecoder("utf-8").decode(arrayBuffer));
}

export async function fetchBlobBytes(
  base_url: string,
  repo: string,
  digest: string,
  authorization: string | null,
  accept: string,
): Promise<ArrayBuffer | false> {
  try {
    const res = await fetch(`${base_url}/${repo}/blobs/${digest}`, {
      headers: {
        Accept: accept,
        ...authorizationHeaders(authorization),
      },
    });

    if (!res.ok) {
      const text = await res.text();

      logger.error(
        `fetchBlob failed for ${repo}@${digest} (${res.status} ${res.statusText})`,
        text
      );

      return false;
    }
    return await res.arrayBuffer();

  } catch (err) {
    logger.error(`fetchBlob network error for ${repo}@${digest}`, err);
    return false;
  }
}

export function findLayer(manifest: Manifest, mediaType: string, fileName: string): Layer | null {
  const matchingLayers = manifest.layers?.filter(
    layer =>
      layer.mediaType === mediaType &&
      layer.annotations?.["org.opencontainers.image.title"] === fileName
  );
  return matchingLayers?.length === 1 ? matchingLayers[0] : null;
}

export function digestFromReference(digestReference: string | undefined): string {
  const digest = digestReference?.split("@").pop();
  if (!digest?.startsWith("sha256:")) {
    throw new Error(`Invalid immutable digest reference: ${digestReference}`);
  }
  return digest;
}
