import type { CutEdge } from './connections';
import type { Match } from './file';

export interface Notice {
  severity: 'info' | 'warning';
  text: string;
}

// "A", "A and B", "A, B and C", "A, B, C and 4 more".
export function listed(names: string[], most = 3): string {
  if (names.length > most) return `${names.slice(0, most).join(', ')} and ${names.length - most} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
}

const toolsOf = (matches: Match[]) => [...new Set(matches.map((match) => match.tool))];

// What the person is told when a workflow does not open as it was saved. One notice for each
// kind of change, because one recipe can have forty tools, and they all change at once.
export function openingNotices(matches: Match[], cut: CutEdge[]): Notice[] {
  const notices: Notice[] = [];

  const missing = matches.filter((match) => match.state === 'missing');
  const gone = toolsOf(missing);
  if (gone.length === 1) {
    const steps = missing.length === 1 ? 'its step was' : 'its steps were';
    notices.push({ severity: 'warning', text: `${gone[0]} is not in the catalogue, so ${steps} left out.` });
  } else if (gone.length > 1) {
    notices.push({ severity: 'warning', text: `${listed(gone)} are not in the catalogue, so their steps were left out.` });
  }

  if (cut.length === 1) {
    const { from, to, tool, side } = cut[0];
    notices.push({ severity: 'warning', text: `The connection from ${from} to ${to} was left out, because ${tool} does not have that ${side} now.` });
  } else if (cut.length > 1) {
    notices.push({ severity: 'warning', text: `${cut.length} connections were left out, because their tools do not have those inputs or outputs now.` });
  }

  const changed = matches.filter((match) => match.state === 'other version');
  const other = toolsOf(changed);
  if (other.length === 1) {
    const { tool, was, now } = changed[0];
    notices.push({
      severity: 'info',
      text: `${tool} was ${was ?? 'another build'} when this workflow was saved. The catalogue now has ${now ?? 'another build'}, which is what will run.`,
    });
  } else if (other.length > 1) {
    notices.push({ severity: 'info', text: `${listed(other)} changed since this workflow was saved. The versions the catalogue has now are what will run.` });
  }
  return notices;
}
