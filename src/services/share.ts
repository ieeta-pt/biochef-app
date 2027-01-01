import { newestOf } from '../core/changeover';
import { inTurns } from '../core/inTurns';
import { digest, tokenClaims } from '../core/signed';
import { cleanName, MAX_NAME } from '../core/studyDraft';
import { shortDay } from '../core/studyNews';
import { eitherOf, typesFit } from '../core/workflow/connections';
import { fromFile, type WorkflowFile } from '../core/workflow/file';
import type { InStudy } from '../core/workflow/inStudy';
import { listed } from '../core/workflow/notices';
import { drawingMatches, drawingOfApproved, oneOfEach, type StudyWorkflow } from '../core/workflow/studyForm';
import type { Canvas, Rules } from '../core/workflow/types';
import type { ForBuilder } from './forBuilder';
import { ApiError, NeedsLogin, NotFound } from './http';
import { session } from './login/login';
import { keysIn } from './newKeys';
import { openWorkflow } from './openWorkflow';
import { readSiteList, SiteListError, type ReadList } from './siteList';
import { studies, type StudySummary, type StudyView } from './studies';

// What the page wanted to do when it left for LS Login, so that it comes back to it.
export const SHARE = 'share';
export const RUN = 'run';
export const ALREADY = 'This version is already in the study.';
export const TAKEN_BACK = "This workflow was taken back, so it can't be shared again as it is.";
export const NEW_VERSION = (number: number) => `The study has a version ${number} since you opened this. Close it, open it again, and share it with that one.`;
export const OTHER_KEPT = 'The studies registry kept another workflow than the one sent, so it is not shared. Try again, and if it happens again, tell whoever runs BioChef.';
export const NOT_ITS_DIGEST = 'The workflow from the study does not give its digest, so it was not opened.';
export const TOO_LARGE = 'This workflow is too large to share: its drawing has more than 256 KB. Share it in parts, or make its longest parameters shorter.';
export const DRAWING_DID_NOT_MATCH = 'The drawing saved with it did not match, so this is the workflow as the nodes see it.';

export type Member = { name: string; role: string };
export type Target = {
  id: string;
  name: string;
  about: string;
  // Why it cannot be chosen, or null when it can.
  why: string | null;
  version: number;
  members: Member[];
  // The types the study lets out of its nodes.
  lets: string[];
  // Every workflow the study ever had, once each, and whether its newest version has it.
  shared: { digest: string; withdrawn: boolean; name: string | null; here: boolean }[];
};

// The name the others see it with, or what is wrong with it.
export const plainName = (name: string) => cleanName(name).trim();
export function sharedNameProblem(name: string): string | null {
  const length = [...plainName(name)].length;
  if (length === 0) return 'Give it a name, so the others know what it is.';
  return length > MAX_NAME ? `The name has ${length} characters. It can have ${MAX_NAME}.` : null;
}

// Two shared with the same name are versions of the same workflow, in the order they came.
export const versionNow = (target: Target, name: string) => target.shared.filter((s) => s.name === plainName(name)).length + 1;

// How a workflow stands in the study it was shared with just now.
export function asShared(target: Target, name: string, workflow: StudyWorkflow, digest: string): InStudy {
  const version = versionNow(target, name);
  return { id: target.id, name: target.name, workflow, digest, version, next: version + 1, approved: [], same: true };
}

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

// "VCF", "VCF or BCF", or the first three when a step takes many.
const typesText = (types: string[]) => (types.length > 3 ? `${types.slice(0, 3).join(', ')} or another type it reads` : eitherOf(types));

const plainTarget = (summary: StudySummary): Target => {
  const by = summary.role === 'proposer' ? 'You created it' : `${summary.proposer_name ?? 'Someone without a name'} created it`;
  return {
    id: summary.study_id,
    name: summary.name?.trim() || summary.goal,
    about: `${by}. ${listed(summary.nodes, summary.nodes.length)}.${summary.ends_at ? ` Ends ${shortDay(summary.ends_at)}.` : ''}`,
    why: null,
    version: summary.latest_version as number,
    members: [],
    lets: [],
    shared: [],
  };
};

async function targetOf(summary: StudySummary, view: StudyView, needed: string[], nodes: ReadList | null, rules: Pick<Rules, 'isBinaryType'>): Promise<Target> {
  const target = plainTarget(summary);
  const signed = view.versions.find((v) => v.version === target.version)?.study_version;
  const me = session()?.person.sub;
  const all = signed?.members ?? [];
  const isMe = (m: (typeof all)[number]) => 'ls_aai_id' in m && m.ls_aai_id === me;
  // Who only gets results is in the version with no LS Login ID, and the registry takes no workflow from
  // them. When everyone in it has one, this person was confirmed after it was signed.
  const by = summary.proposer_name ?? 'whoever created it';
  const mine = all.some(isMe);
  // With new keys, the registry takes nothing from them until a version has those.
  const waits = mine && signed && summary.role === 'member' && (await keysIn(target.id, { study_version: signed }, me)) === 'waiting';
  const out = waits ? `Your new keys go in with version ${target.version + 1}, that ${by} signs.` : mine ? null : all.every((m) => 'ls_aai_id' in m) ? `You go in with version ${target.version + 1}, that ${by} signs.` : 'You only get results in this study.';
  const fits = fitsTypes(view, target.version, needed, nodes, rules);
  return {
    ...target,
    why: out ?? (fits ? null : `Its nodes have no ${typesText(needed)}, so it can’t run this.`),
    members: all
      .filter((m) => !isMe(m))
      .map((m) => ({ name: nameIn(m), role: m.member === signed?.proposer ? 'Created it, runs workflows' : 'ls_aai_id' in m ? 'Runs workflows' : 'Gets results' })),
    lets: signed?.output_rules.types ?? [],
    shared: oneOfEach(view.workflows).map((w) => ({ digest: w.digest, withdrawn: w.withdrawn, name: w.about?.name ?? null, here: w.study_version === target.version })),
  };
}

// The studies a workflow can go to: version 1 signed, and not ended. Those that can take it come first,
// and one that could not be read does not hide the others.
export async function shareTargets(needed: string[], rules: Pick<Rules, 'isBinaryType'>, now = new Date()): Promise<Target[]> {
  const [summaries, nodes] = await Promise.all([studies.list(), readSiteList().catch(() => null)]);
  const open = summaries.filter((s) => s.role !== 'pending' && s.latest_version !== null && (!s.ends_at || Date.parse(s.ends_at) > now.getTime()));
  const read = await inTurns(open, async (summary): Promise<Target | null> => {
    try {
      return await targetOf(summary, await studies.view(summary.study_id), needed, nodes, rules);
    } catch (error) {
      if (error instanceof NeedsLogin) throw error;
      // The person left it, or was taken out, after the list came.
      if (error instanceof NotFound) return null;
      console.warn(error);
      return { ...plainTarget(summary), why: 'It could not be read now.' };
    }
  });
  return read.filter((target) => target !== null).sort((a, b) => Number(b.why === null) - Number(a.why === null));
}

export class Refused extends Error {}
// The registry keeps no larger drawing.
const MAX_DRAWING = 256 * 1024;

// Shares it without asking any node, unless `ask`: then they are asked to approve it in the same request.
export async function shareWith(target: Target, workflow: StudyWorkflow, about: { name: string; canvas: unknown }, ask = false): Promise<string> {
  const sent = await digest(workflow);
  const before = target.shared.find((s) => s.here && s.digest === sent);
  if (before) throw new Refused(before.withdrawn ? TAKEN_BACK : ALREADY);
  if (new TextEncoder().encode(JSON.stringify(about.canvas)).length > MAX_DRAWING) throw new Refused(TOO_LARGE);
  try {
    const { digest: kept } = await studies.addWorkflow(target.id, { study_version: target.version, workflow, about, ask });
    if (kept !== sent) throw new Refused(OTHER_KEPT);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const { versions, workflows } = await studies.view(target.id);
    const newest = newestOf(versions)?.version ?? target.version;
    const now = workflows.find((w) => w.digest === sent && w.study_version === newest);
    throw new Refused(now?.withdrawn ? TAKEN_BACK : now ? ALREADY : newest !== target.version ? NEW_VERSION(newest) : error.message);
  }
  return sent;
}

export function shareProblem(error: unknown): string {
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
  if (read && 'canvas' in read) {
    const loaded = await openWorkflow(read.canvas);
    if ('notLoaded' in loaded) return { error: `${listed(loaded.notLoaded)} did not load, so the workflow was not opened. Open it again from the study.` };
  }
  const drawn = read && 'canvas' in read ? await drawingMatches(item.drawing, item.digest, rules) : null;
  if (drawn) return { canvas: { nodes: drawn.nodes, edges: drawn.edges } };
  return { canvas: drawingOfApproved(item.workflow as StudyWorkflow), notice: DRAWING_DID_NOT_MATCH };
}
