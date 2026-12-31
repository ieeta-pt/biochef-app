import type { Edge, Node } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import logger from '../../core/logger';
import { workflows } from '../../core/workflow/graph';
import { hasStep, isKept, sameKept, toKeep, type KeptWorkflow } from '../../core/workflow/library';
import { holderOf, type Links, type Names } from '../../core/workflow/names';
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
  setLinks: (change: (links: Links) => Links) => void;
}

// Keeps each workflow of the canvas in the library of this browser, as it changes, so that it can be
// opened again after it leaves the canvas. Only the window that has the canvas (`on`) keeps anything.
export function useLibrary(canvas: OnCanvas, on: boolean) {
  const { nodes, edges, names, links, testWith, setLinks } = canvas;
  const latest = useRef(canvas);
  latest.current = canvas;
  // What the library has of each, so that one that did not change keeps its date.
  const has = useRef(new Map<string, KeptWorkflow>());
  const read = useRef<Promise<unknown>>(Promise.resolve());
  const waits = useRef(false);
  // Whether this browser keeps them: one without room, or with its storage off, does not.
  const [works, setWorks] = useState(true);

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
      if (before && sameKept(before, kept)) continue;
      const entry = { id, ...kept, savedAt: new Date().toISOString() };
      has.current.set(id, entry);
      library.put(entry).catch((error: unknown) => {
        has.current.delete(id);
        setWorks(false);
        logger.error(error);
      });
    }
  }, []);

  // Another window can have changed it since this one had the canvas.
  useEffect(() => {
    if (!on) return;
    read.current = library.all().then(
      (all) => void (has.current = new Map(all.map((each) => [each.id, each]))),
      (error: unknown) => {
        setWorks(false);
        logger.error(error);
      },
    );
  }, [on]);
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
  }, [on, nodes, edges, names, links, testWith, keepAll]);
  // Leaving the builder does not wait.
  useEffect(() => () => void keepAll(), [keepAll]);

  // Takes one out of the library. If it is on the canvas again, as after an undo, it is kept again.
  const remove = useCallback((id: string) => {
    has.current.delete(id);
    return library.remove(id);
  }, []);
  return { remove, works };
}
