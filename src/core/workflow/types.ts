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

export interface InputNode extends NodeBase {
  type: 'inputWorkflowNode';
  data: { label: string; outputs?: Record<string, unknown> };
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
    canRun?: boolean;
  };
}

export type CanvasNode = InputNode | OutputNode | ToolNode;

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
