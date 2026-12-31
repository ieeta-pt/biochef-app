import type { Edge, Node } from '@xyflow/react';
import { useEffect, useRef, useState } from 'react';
import logger from '../../core/logger';
import type { InStudy } from '../../core/workflow/inStudy';
import type { Links, Names } from '../../core/workflow/names';
import { session } from '../../services/login/login';
import { readInStudy } from '../../services/inStudy';
import type { Placed } from './useLibrary';

// The canvas at one moment, and the blocks of it that are one workflow.
export interface Before {
  nodes: Node[];
  edges: Edge[];
  names: Names;
  links: Links;
  members: string[];
}

export interface Changed extends Placed {
  was: Before;
}

// Follows the workflows of the canvas that are in a study. Gives the first that nodes approved and
// was changed since, with the canvas as it was when it was still the approved one. That is known only
// when this page saw it so: one that opens already changed asks nothing.
export function useApproved({ nodes, edges, names, links }: Omit<Before, 'members'>, placed: Placed[], setStudy: (id: string, study: InStudy | null) => void) {
  const asApproved = useRef(new Map<string, Before>());
  const [answered, setAnswered] = useState<string[]>([]);
  useEffect(() => {
    const same = placed.filter((each) => each.study.same);
    for (const { id, members } of same) asApproved.current.set(id, { nodes, edges, names, links, members });
    setAnswered((now) => (now.some((id) => same.some((each) => each.id === id)) ? now.filter((id) => !same.some((each) => each.id === id)) : now));
  }, [placed, nodes, edges, names, links]);

  // What each node decided is read once for each version, for whoever is signed in.
  const read = useRef(new Set<string>());
  useEffect(() => {
    if (!session()) return;
    for (const { id, study } of placed) {
      if (read.current.has(study.digest)) continue;
      read.current.add(study.digest);
      readInStudy(study).then(
        (now) => setStudy(id, now && { ...study, ...now }),
        (error: unknown) => logger.warn(error),
      );
    }
  }, [placed, setStudy]);

  const found = placed.find(({ id, study }) => !study.same && study.approved.length > 0 && !answered.includes(id) && asApproved.current.has(id));
  const changed: Changed | null = found ? { ...found, was: asApproved.current.get(found.id)! } : null;
  return {
    changed,
    // The person said what the change is for, so nothing more is asked until it is as approved again.
    answer: (id: string) => setAnswered((now) => [...now, id]),
  };
}
