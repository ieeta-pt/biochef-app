// Shapes of the signed catalogue (hub/catalog/generate.py, _catalog_entry) and
// of each tool's bundle.json, as registry.biochef.app serves them.

export type WasmRuntime = {
  wasm_digest: string;
  js_digest: string;
  data_digest?: string;
  files?: { path: string; digest: string }[];
};

export type Runtime = {
  modes: string[];
  wasm: WasmRuntime;
  native?: { digest: string };
};

export type CatalogEntry = {
  id: string;
  name: string;
  description: string;
  category: string | null;
  inputTypes: string[];
  outputTypes: string[];
  package: string;
  version: string;
  digest_reference: string;
  manifest_digest: string;
  runtime: Runtime;
  evidence: {
    bundle_json: string;
    sbom_cdx_json: string;
    build_evidence_json: string;
    hub_commit: string;
    attestations: {
      subject: string;
      cyclonedx: { discovery: string; predicate_type: string };
      slsa_provenance: {
        artifact_type: string;
        build_type: string;
        builder_id: string;
        discovery: string;
        oci_attachment: string;
        predicate_type: string;
        provenance_digest: string;
      };
    };
  };
  verification: {
    status: string;
    cosign_signature: string;
    cyclonedx_attestation: string;
    slsa_provenance: string;
    slsa_builder_id: string;
    certificate_identity: string;
    certificate_oidc_issuer: string;
  };
};

export type VerifiedCatalog = {
  schema: string;
  channel: string;
  version: string;
  sequence: number;
  registry: string;
  package_prefix: string;
  generated_at?: string;
  packages: Record<string, CatalogEntry>;
};

export type CatalogSignature = {
  schema: string;
  alg: string;
  keyid: string;
  signed_media_type: string;
  signed_digest: string;
  signature: string;
};

export type ToolParameter = {
  name: string;
  type: "integer" | "float" | "string" | "flag";
  flag?: string;
  default?: number | string;
  required?: boolean;
  hidden?: boolean;
};

export type ToolInput = {
  name: string;
  types: string[];
  mode: "file" | "stdin" | "sidecar";
  flag?: string;
  filename?: string;
};

export type ToolOutput = {
  name: string;
  types: string[];
  mode: "file" | "stdout";
  flag?: string;
  filename?: string;
};

export type ToolBundle = {
  id: string;
  name: string;
  version: string;
  description: string;
  category?: string;
  bin: string;
  io: { inputs: ToolInput[]; outputs: ToolOutput[] };
  parameters: ToolParameter[];
  runtime: Runtime;
};

// A catalogue entry, or an entry of the unsigned development index, and once
// loadTool has run, its bundle.json on top.
export type Tool = Partial<Omit<CatalogEntry, "category">> &
  Partial<Omit<ToolBundle, "category">> & {
    name: string;
    category?: string | null;
    runtime: Runtime;
    repo: string;
    catalogEntry?: CatalogEntry;
    localDevelopment?: boolean;
  };
