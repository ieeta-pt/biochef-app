import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Which folder may import which. The old code in components, pages, utils and
// contexts stays outside these rules until it is gone, and the new code imports
// from it only what is listed here. app shows the old pages until the new ones
// replace them, and the type modules stay where they are while open pull
// requests add types to them.
const NEW_FOLDERS = ['app', 'core', 'features', 'services', 'ui'];
const TYPE_MODULES = ['utils/dataValue', 'utils/detectDataType', 'utils/typeDefinitions'];
const OLD_CODE_IN_USE: Record<string, string[]> = {
  app: ['pages/AboutPage', 'pages/ToolsPage', 'pages/WorkflowPage'],
  features: TYPE_MODULES,
  services: ['utils/logger', ...TYPE_MODULES],
};
const SRC = fileURLToPath(new URL('.', import.meta.url));
const SPECIFIER = /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*['"]([^'"]+)['"]/g;
const REACT = /^(?:react|react-dom)(?:\/|$)|\/react(?:\/|$)/;

// "features/build/x.ts" is in "features/build", "core/x.ts" in "core".
function folderOf(path: string): string {
  const [top, feature] = path.split('/');
  return top === 'features' && feature ? `features/${feature}` : top;
}

function mayImport(from: string, target: string): boolean {
  const source = folderOf(from);
  const destination = folderOf(target);
  if (!NEW_FOLDERS.includes(destination.split('/')[0])) {
    const allowed = OLD_CODE_IN_USE[source.split('/')[0]] ?? [];
    return allowed.includes(target.replace(/\.[jt]sx?$/, ''));
  }
  if (source === 'app') return true;
  if (source === 'core') return destination === 'core';
  if (source === 'ui') return ['ui', 'core'].includes(destination);
  if (source === 'services') return ['services', 'core'].includes(destination);
  return [source, 'core', 'services', 'ui'].includes(destination);
}

// Each file is a path under src, such as "services/registry/client.ts".
function brokenImports(files: Record<string, string>): string[] {
  const broken: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    for (const [, specifier] of text.matchAll(SPECIFIER)) {
      if (!specifier.startsWith('.')) {
        if (folderOf(file) === 'core' && REACT.test(specifier)) broken.push(`${file} imports ${specifier}`);
        continue;
      }
      const target = posix.normalize(posix.join(posix.dirname(file), specifier));
      if (!mayImport(file, target)) broken.push(`${file} imports ${specifier}`);
    }
  }
  return broken;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(?:[cm]?[jt]sx?)$/.test(name) ? [path] : [];
  });
}

describe('imports between folders', () => {
  it('follow the rules in every file of the new folders', () => {
    const files: Record<string, string> = {};
    for (const folder of NEW_FOLDERS) {
      const directory = join(SRC, folder);
      if (!existsSync(directory)) continue;
      for (const path of sourceFiles(directory)) {
        files[relative(SRC, path).split('\\').join('/')] = readFileSync(path, 'utf8');
      }
    }
    expect(Object.keys(files).length).toBeGreaterThan(0);
    expect(brokenImports(files)).toEqual([]);
  });

  it.each([
    ['core/a.ts', "import { b } from './b';", true],
    ['core/a.ts', "import { x } from '../ui/x';", false],
    ['core/a.ts', "import { useState } from 'react';", false],
    ['core/a.ts', "import { ReactFlow } from '@xyflow/react';", false],
    ['core/a.ts', "import canonicalize from 'canonicalize';", true],
    ['core/a.ts', "import { detectDataType } from '../utils/detectDataType';", false],
    ['ui/a.tsx', "import { b } from '../core/b';", true],
    ['ui/a.tsx', "import { b } from '../services/b';", false],
    ['ui/a.tsx', "import { useState } from 'react';", true],
    ['services/a.ts', "import { b } from '../core/b';", true],
    ['services/a.ts', "import logger from '../utils/logger';", true],
    ['services/a.ts', "import { detectDataType } from '../utils/detectDataType';", true],
    ['services/a.ts', "import { b } from '../utils/toolUtils';", false],
    ['services/a.ts', "import { b } from '../ui/b';", false],
    ['features/build/a.ts', "import { b } from '../../core/b';", true],
    ['features/build/a.ts', "import { b } from '../../services/b';", true],
    ['features/build/a.ts', "import { b } from '../../ui/b';", true],
    ['features/build/a.ts', "import { b } from './b';", true],
    ['features/build/a.ts', "import { b } from '../studies/b';", false],
    ['features/build/a.ts', "export { b } from '../studies/b';", false],
    ['features/build/a.ts', "const b = await import('../studies/b');", false],
    ['features/build/a.ts', "import { getTypeExampleInput } from '../../utils/typeDefinitions';", true],
    ['features/build/a.ts', "import logger from '../../utils/logger';", false],
    ['app/a.tsx', "import { b } from '../features/build/b';", true],
    ['app/a.tsx', "const ToolsPage = lazy(() => import('../pages/ToolsPage'));", true],
    ['app/a.tsx', "import { b } from '../components/RecipePanel';", false],
    ['app/a.tsx', "import { b } from '../../outside';", false],
  ])('%s: %s', (file, text, allowed) => {
    expect(brokenImports({ [file]: text })).toEqual(allowed ? [] : [`${file} imports ${text.match(/['"]([^'"]+)['"]/)![1]}`]);
  });
});
