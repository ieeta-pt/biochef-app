import { digest, tokenClaims } from '../../core/signed';
import { typesFit } from '../../core/workflow/connections';
import { fromFile, type WorkflowFile } from '../../core/workflow/file';
import { listed } from '../../core/workflow/notices';
import { drawingMatches, drawingOfApproved, type StudyWorkflow } from '../../core/workflow/studyForm';
import type { Canvas, Rules } from '../../core/workflow/types';
import type { ForBuilder } from '../../services/forBuilder';
import { ApiError, NeedsLogin } from '../../services/http';
import { PHRASES, session } from '../../services/login/login';
import { openWorkflow } from '../../services/openWorkflow';
import { readSiteList, SiteListError, type ReadList } from '../../services/siteList';
import { studies, type StudySummary, type StudyView } from '../../services/studies';

export const ALREADY = 'This version is already in the study.';
export const TAKEN_BACK = "This workflow was taken back, so it can't be shared again as it is.";
export const OTHER_KEPT = 'The studies registry kept another workflow than the one sent, so it is not shared. Try again, and if it happens again, tell whoever runs BioChef.';
export const NOT_ITS_DIGEST = 'The workflow from the study does not give its digest, so it was not opened.';
export const DRAWING_DID_NOT_MATCH = 'The drawing saved with it did not match, so this is the workflow as the nodes see it.';

export type Member = { name: string; role: string };
export type Target = {
  id: string;
  name: string;
  about: string;
  // The nodes of a study that cannot run it say so, and it is not chosen.
  fits: boolean;
  version: number;
  members: Member[];
  shared: { digest: string; withdrawn: boolean }[];
};

// The types the steps take from the data blocks. The data stays here, so it is what the nodes need.
export function typesNeeded(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): string[] {
  const inputs = new Set(canvas.nodes.filter((node) => node.type === 'inputWorkflowNode').map((node) => node.id));
  const types = canvas.edges.flatMap((edge) => {
    const step = canvas.nodes.find((node) => node.id === edge.target);
    if (!inputs.has(edge.source) || step?.type !== 'workflowNode') return [];
    return rules.toolOf(step.data.label)?.io?.inputs?.find((input) => input.name === edge.targetHandle)?.types ?? [];
  });
  return [...new Set(types)];
}

const nameIn = (person: { binding_token?: string; ls_aai_id?: string; member: string }) => {
  const name = person.binding_token ? tokenClaims(person.binding_token).name : undefined;
  return typeof name === 'string' && name.trim() ? name : (person.ls_aai_id ?? person.member);
};

// A study fits unless every one of its datasets says its type and none is one the workflow takes.
function fitsTypes(view: StudyView, version: number, needed: string[], nodes: ReadList | null, rules: Pick<Rules, 'isBinaryType'>): boolean {
  if (needed.length === 0 || !nodes) return true;
  const signed = view.versions.find((v) => v.version === version)?.study_version;
  const datasets = (signed?.nodes ?? []).flatMap((n) => n.datasets.map((id) => nodes.list.nodes.find((listed) => listed.node === n.node)?.datasets.find((d) => d.id === id)));
  return datasets.some((dataset) => !dataset?.data_type || typesFit([dataset.data_type], needed, rules));
}

function targetOf(summary: StudySummary, view: StudyView, needed: string[], nodes: ReadList | null, rules: Pick<Rules, 'isBinaryType'>): Target {
  const version = summary.latest_version as number;
  const signed = view.versions.find((v) => v.version === version)?.study_version;
  const me = session()?.person.sub;
  const members = (signed?.members ?? [])
    .filter((m) => !('ls_aai_id' in m) || m.ls_aai_id !== me)
    .map((m) => ({ name: nameIn(m), role: m.member === signed?.proposer ? 'Created it, runs workflows' : 'Runs workflows' }));
  const by = summary.role === 'proposer' ? 'You created it' : `${summary.proposer_name ?? 'Someone without a name'} created it`;
  return {
    id: summary.study_id,
    name: summary.name?.trim() || summary.goal,
    about: `${by}. ${summary.nodes.length === 1 ? 'Node' : 'Nodes'} ${listed(summary.nodes, summary.nodes.length)}.`,
    fits: fitsTypes(view, version, needed, nodes, rules),
    version,
    members,
    shared: view.workflows.filter((w) => w.study_version === version).map((w) => ({ digest: w.digest, withdrawn: w.withdrawn })),
  };
}

// The studies a workflow can go to: version 1 signed, and not ended. Those that fit come first.
export async function shareTargets(needed: string[], rules: Pick<Rules, 'isBinaryType'>, now = new Date()): Promise<Target[]> {
  const [summaries, nodes] = await Promise.all([studies.list(), readSiteList().catch(() => null)]);
  const open = summaries.filter((s) => s.role !== 'pending' && s.latest_version !== null && (!s.ends_at || Date.parse(s.ends_at) > now.getTime()));
  const targets = await Promise.all(open.map(async (s) => targetOf(s, await studies.view(s.study_id), needed, nodes, rules)));
  return targets.sort((a, b) => Number(b.fits) - Number(a.fits));
}

export class Refused extends Error {}

// Shares it without asking any node: they hear of it only when someone presses Run.
export async function shareWith(target: Target, workflow: StudyWorkflow, about: { name: string; canvas: unknown }): Promise<string> {
  const sent = await digest(workflow);
  const before = target.shared.find((s) => s.digest === sent);
  if (before) throw new Refused(before.withdrawn ? TAKEN_BACK : ALREADY);
  try {
    const { digest: kept } = await studies.addWorkflow(target.id, { study_version: target.version, workflow, about, ask: false });
    if (kept !== sent) throw new Refused(OTHER_KEPT);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const now = (await studies.view(target.id)).workflows.find((w) => w.digest === sent);
    throw new Refused(now?.withdrawn ? TAKEN_BACK : now ? ALREADY : error.message);
  }
  return sent;
}

export function shareProblem(error: unknown): string {
  if (error instanceof NeedsLogin) return PHRASES.keepUpToDate;
  if (error instanceof Refused || error instanceof ApiError || error instanceof SiteListError) return error.message;
  console.error(error);
  return 'It could not be shared. Try again in a moment.';
}

// What a member opens from a study: the drawing saved with it when its own form gives the digest of
// the workflow, or else the workflow itself, with its blocks one under the other.
export async function sharedCanvas(item: ForBuilder, rules: Pick<Rules, 'toolOf'>): Promise<{ canvas: WorkflowFile; notice?: string } | { error: string }> {
  if ((await digest(item.workflow)) !== item.digest) return { error: NOT_ITS_DIGEST };
  const read = item.drawing ? fromFile(JSON.stringify(item.drawing)) : null;
  // Each tool loads first, because the form of a step follows its recipe.
  if (read && 'canvas' in read) await openWorkflow(read.canvas);
  const drawn = read && 'canvas' in read ? await drawingMatches(item.drawing, item.digest, rules) : null;
  if (drawn) return { canvas: { nodes: drawn.nodes, edges: drawn.edges } };
  return { canvas: drawingOfApproved(item.workflow as StudyWorkflow), notice: DRAWING_DID_NOT_MATCH };
}
