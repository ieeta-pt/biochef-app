import type { Edge, Node } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import logger from '../../core/logger';
import { workflows } from '../../core/workflow/graph';
import { sameAsStudy, type InStudy } from '../../core/workflow/inStudy';
import { hasStep, isKept, sameKept, toKeep, type KeptWorkflow } from '../../core/workflow/library';
import { holderOf, rename, type Links, type Names } from '../../core/workflow/names';
import type { TestWith } from '../../core/workflow/nodeFiles';
import { oneWorkflow } from '../../core/workflow/studyForm';
import { library } from '../../services/library';
import { workflowRules } from '../../services/workflowRules';
import { asCanvas } from './useWorkflow';

// After this long without a change, what is on the canvas goes to the library.
const REST = 800;

interface OnCanvas {
  nodes: Node[];
  edges: Edge[];
  names: Names;
  links: Links;
  testWith: TestWith;
  setNames: (change: (names: Names) => Names) => void;
  setLinks: (change: (links: Links) => Links) => void;
}

// A workflow of the canvas that is in a study.
export interface Placed {
  id: string;
  members: string[];
  study: InStudy;
}

// Keeps each workflow of the canvas in the library of this browser, as it changes, so that it can be
// opened again after it leaves the canvas, with the study it is in. Only the window that has the
// canvas (`on`) keeps anything.
export function useLibrary(canvas: OnCanvas, on: boolean) {
  const { nodes, edges, names, links, testWith, setNames, setLinks } = canvas;
  // The study of each workflow that is in one, by its id in the library.
  const [studies, setStudies] = useState<Record<string, InStudy>>({});
  const placed = useMemo((): Placed[] => {
    if (Object.values(links).every((id) => !studies[id])) return [];
    const whole = { ...asCanvas(nodes, edges), names };
    return workflows(whole).flatMap((members) => {
      const id = links[holderOf(whole, members, names) ?? ''];
      const study = id && studies[id];
      return study ? [{ id, members, study: { ...study, same: sameAsStudy(oneWorkflow(whole, members), study, workflowRules) } }] : [];
    });
  }, [nodes, edges, names, links, studies]);

  const latest = useRef({ ...canvas, placed });
  latest.current = { ...canvas, placed };
  // What the library has of each, so that one that did not change keeps its date.
  const has = useRef(new Map<string, KeptWorkflow>());
  const read = useRef<Promise<unknown>>(Promise.resolve());
  const waits = useRef(false);
  // Whether this browser keeps them: one without room, or with its storage off, does not.
  const [works, setWorks] = useState(true);
  const put = useCallback((entry: KeptWorkflow) => {
    has.current.set(entry.id, entry);
    library.put(entry).catch((error: unknown) => {
      has.current.delete(entry.id);
      setWorks(false);
      logger.error(error);
    });
  }, []);

  const keepAll = useCallback(async () => {
    if (!waits.current) return;
    waits.current = false;
    await read.current;
    const now = latest.current;
    const whole = { ...asCanvas(now.nodes, now.edges), names: now.names, testWith: now.testWith };
    for (const members of workflows(whole)) {
      const id = now.links[holderOf(whole, members, now.names) ?? ''];
      if (!id || !isKept(whole, members, now.names)) continue;
      const before = has.current.get(id);
      const kept = toKeep(oneWorkflow(whole, members), workflowRules, before?.files);
      const study = now.placed.find((each) => each.id === id)?.study;
      const same = before && sameKept(before, kept);
      if (same && JSON.stringify(before.study) === JSON.stringify(study)) continue;
      put({ id, ...kept, ...(study && { study }), savedAt: same ? before.savedAt : new Date().toISOString() });
    }
  }, [put]);

  // Another window can have changed it since this one had the canvas.
  useEffect(() => {
    if (!on) return;
    read.current = library.all().then(
      (all) => {
        has.current = new Map(all.map((each) => [each.id, each]));
        setStudies((now) => ({ ...Object.fromEntries(all.flatMap((each) => (each.study ? [[each.id, each.study]] : []))), ...now }));
        // One that was shared from the page that runs it got its name there, and the canvas takes it once.
        const now = latest.current;
        const canvas = asCanvas(now.nodes, now.edges);
        for (const members of workflows(canvas)) {
          const shared = has.current.get(now.links[holderOf(canvas, members, now.names) ?? '']);
          if (!shared?.named) continue;
          const { named: _taken, ...kept } = shared;
          put(kept);
          setNames((names) => rename(canvas, members, names, shared.name ?? ''));
        }
      },
      (error: unknown) => {
        setWorks(false);
        logger.error(error);
      },
    );
  }, [on, setNames, put]);
  // Each has its id as soon as it has a step, so that the draft has it whenever the builder is left.
  useEffect(() => {
    if (!on) return;
    const whole = { ...asCanvas(nodes, edges), names };
    const made: Links = {};
    for (const members of workflows(whole)) {
      const holder = holderOf(whole, members, names);
      if (holder && !links[holder] && hasStep(whole, members)) made[holder] = crypto.randomUUID();
    }
    if (Object.keys(made).length > 0) setLinks((now) => ({ ...made, ...now }));
  }, [on, nodes, edges, names, links, setLinks]);
  useEffect(() => {
    // A change not kept yet when another window took the canvas is that window's to keep now.
    if (!on) waits.current = false;
    if (!on || nodes.some((node) => node.dragging)) return;
    waits.current = true;
    const timer = setTimeout(() => void keepAll(), REST);
    return () => clearTimeout(timer);
  }, [on, nodes, edges, names, links, testWith, studies, keepAll]);
  // Leaving the builder does not wait.
  useEffect(() => () => void keepAll(), [keepAll]);

  // Takes one out of the library. If it is on the canvas again, as after an undo, it is kept again.
  const remove = useCallback((id: string) => {
    has.current.delete(id);
    return library.remove(id);
  }, []);
  // Where one of the library is in a study now, or nowhere.
  const setStudy = useCallback((id: string, study: InStudy | null) => {
    setStudies((now) => {
      const { [id]: _gone, ...others } = now;
      return study ? { ...others, [id]: study } : others;
    });
  }, []);
  return { placed, put, remove, setStudy, works };
}
