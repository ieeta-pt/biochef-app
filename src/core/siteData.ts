// What a node publishes about one dataset in the site list. Only the id and the title are always there.
export interface DatasetDescription {
  id: string;
  title: string;
  description?: string;
  data_type?: string;
  references?: string[];
  use_conditions?: { label: string; code?: string }[];
  size?: { unit: string; from: number; to: number };
}

export interface PublishingNode {
  node: string;
  datasets: DatasetDescription[];
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function countText(datasets: number, nodes: number): string {
  return `${plural(datasets, 'dataset', 'datasets')} in ${plural(nodes, 'node', 'nodes')}`;
}

// "100 to 1,000 people".
export function sizeText(size: NonNullable<DatasetDescription['size']>): string {
  return `${size.from.toLocaleString('en-US')} to ${size.to.toLocaleString('en-US')} ${size.unit}`;
}

// The letter in the circle of a node: "silo-a" and "Node A" are A, "hospital" is H.
export function nodeLetter(node: string): string {
  const last = node.split(/[-_.\s]/).filter(Boolean).pop() ?? node;
  return (last[0] ?? '?').toUpperCase();
}

function datasetText(dataset: DatasetDescription): string {
  return [
    dataset.id,
    dataset.title,
    dataset.description,
    dataset.data_type,
    ...(dataset.references ?? []),
    ...(dataset.use_conditions ?? []).flatMap((condition) => [condition.label, condition.code]),
  ].join('\n').toLowerCase();
}

// Every word has to be somewhere in the dataset or in the name of its node. A node whose name
// matches keeps all its datasets, and a node with none that match is left out.
export function searchNodes<T extends PublishingNode>(nodes: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return nodes;
  return nodes.flatMap((node) => {
    const name = node.node.toLowerCase();
    const datasets = node.datasets.filter((dataset) => {
      const text = `${name}\n${datasetText(dataset)}`;
      return words.every((word) => text.includes(word));
    });
    return datasets.length > 0 ? [{ ...node, datasets }] : [];
  });
}

// "3 January", with the year when it is not this one.
export function dayText(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const withYear = date.getUTCFullYear() !== now.getUTCFullYear();
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: withYear ? 'numeric' : undefined, timeZone: 'UTC' });
}
