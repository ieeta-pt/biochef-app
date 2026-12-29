import type { ColumnUse, CombineKind } from '../combine';

// What the rules need of a tool. A catalogue entry with its bundle has all of it.
export interface ToolPort {
  name: string;
  types: string[];
}

export interface ToolParameter {
  name: string;
  type: string;
  flag?: string;
  required?: boolean;
  default?: number | string;
  hidden?: boolean;
}

export interface ToolShape {
  io?: { inputs?: ToolPort[]; outputs?: ToolPort[] };
  parameters?: ToolParameter[];
}

export type ToolOf = (name: string) => ToolShape | undefined;

// The rules do not know the catalogue nor the type definitions, so they get both.
export interface Rules {
  toolOf: ToolOf;
  detectTypes: (value: unknown) => string[];
  isBinaryType: (type: string) => boolean;
}

export interface ParameterValue {
  enabled?: boolean;
  value?: unknown;
}

export interface Position {
  x: number;
  y: number;
}

interface NodeBase {
  id: string;
  position: Position;
  measured?: { width?: number; height?: number };
  selected?: boolean;
}

// One file of a data block, for one node of a test. unzippedFrom is the .gz it came in, unzipped
// in the browser.
export interface NodeFile {
  fileName?: string;
  unzippedFrom?: string;
  out: unknown;
}

export interface InputNode extends NodeBase {
  type: 'inputWorkflowNode';
  // The name of the file it holds, and the type chosen for it when its content fits more than one.
  // When each file stands for a node, the first is the one it holds and the others are in moreFiles.
  data: { label: string; outputs?: Record<string, unknown>; fileName?: string; readAs?: string; unzippedFrom?: string; moreFiles?: NodeFile[] };
}

export interface OutputNode extends NodeBase {
  type: 'outputWorkflowNode';
  data: { label: string };
}

export interface ToolNode extends NodeBase {
  type: 'workflowNode';
  data: {
    label: string;
    // The package, with the digest of its build when the catalogue is signed.
    repo?: string;
    version?: string;
    paramValues?: Record<string, ParameterValue>;
    // The outputs of this step that come back, when they are not the usual ones.
    results?: string[];
  };
}

// Joins what one output of a step sent from each node, in the editor. It gives to no step.
// `leaveOut` has the nodes the person chose to go on without, for the test shown now.
export interface CombineNode extends NodeBase {
  type: 'combineNode';
  data: { label: string; kind: CombineKind; columns?: Record<string, ColumnUse>; leaveOut?: string[] };
}

export type CanvasNode = InputNode | OutputNode | ToolNode | CombineNode;

export interface CanvasEdge {
  id?: string;
  type?: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface Canvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}
