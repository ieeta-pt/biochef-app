import { connectionFits, handlesOf } from './connections';
import { workflows } from './graph';
import { nameOf, type Names } from './names';
import type { Canvas, CanvasNode, Rules } from './types';

export interface Place {
  node: string;
  handle: string;
  // "After Randbase (SEQTK), in New workflow".
  label: string;
}

// Where a step can go on the canvas: after each block that gives what it takes, one workflow after
// the other, and the last blocks of each first.
export function placesFor(canvas: Canvas, names: Names, step: CanvasNode, rules: Rules): Place[] {
  const [inputs] = handlesOf(step, rules);
  const places: (Place & { base: string })[] = [];
  for (const members of workflows(canvas)) {
    if (members.includes(step.id)) continue;
    const workflow = nameOf(canvas, members, names);
    for (const id of [...members].reverse()) {
      const node = canvas.nodes.find((each) => each.id === id)!;
      if (node.type === 'combineNode' || node.type === 'outputWorkflowNode') continue;
      const [, outputs] = handlesOf(node, rules);
      for (const handle of outputs) {
        if (!inputs.some((input) => connectionFits(node, handle, step, input, rules))) continue;
        const called = node.type === 'inputWorkflowNode' && node.data.fileName ? node.data.fileName : node.data.label;
        const base = `After ${called}${outputs.length > 1 ? `, ${handle}` : ''}, in ${workflow}`;
        places.push({ node: id, handle, base, label: base });
      }
    }
  }
  return places.map(({ base, ...place }) => {
    const same = places.filter((other) => other.base === base);
    return same.length > 1 ? { ...place, label: `${base}, the ${['first', 'second', 'third', 'fourth', 'fifth'][same.length - 1 - same.findIndex((other) => other.node === place.node && other.handle === place.handle)] ?? 'other'}` } : place;
  });
}
