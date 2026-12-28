import { fromFile, type WorkflowFile } from '../core/workflow/file';
import { readIndex, type Template } from '../core/workflow/templates';

// The build copies examples/workflows next to the page, with its index.
const FOLDER = 'examples/workflows/';

async function fetched(name: string): Promise<string> {
  const response = await fetch(FOLDER + name);
  if (!response.ok) throw new Error(`${name} could not be loaded (${response.status}).`);
  return response.text();
}

let index: Promise<Template[]> | null = null;

// The list of templates, asked for once. A failure is asked for again the next time.
export function loadTemplates(): Promise<Template[]> {
  index ??= fetched('index.json').then((text) => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
    const read = readIndex(value);
    if (!read) throw new Error('The list of templates is not in the shape the editor reads.');
    return read;
  });
  index.catch(() => {
    index = null;
  });
  return index;
}

const files = new Map<string, Promise<WorkflowFile>>();

// A template's workflow, as it is in its file. It still has to open with openWorkflow.
export function loadTemplate(template: Template): Promise<WorkflowFile> {
  let file = files.get(template.file);
  if (!file) {
    file = fetched(template.file).then((text) => {
      const read = fromFile(text);
      if ('error' in read) throw new Error(`${template.name}: ${read.error}`);
      return read.canvas;
    });
    files.set(template.file, file);
    file.catch(() => files.delete(template.file));
  }
  return file;
}

// The templates with a step that uses this tool.
export async function templatesUsing(tool: string): Promise<Template[]> {
  const all = await loadTemplates();
  const workflows = await Promise.all(all.map(loadTemplate));
  return all.filter((_, index) => workflows[index].nodes.some((node) => node.type === 'workflowNode' && node.data.label === tool));
}
