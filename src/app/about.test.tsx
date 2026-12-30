// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import About from './About';

afterEach(cleanup);

describe('the About page', () => {
  it('links to the toolkit, the code, the paper and the two institutions, each in a new tab', () => {
    render(<About />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.textContent || a.querySelector('img')?.alt, a.getAttribute('href')])).toEqual([
      ['Github', 'https://github.com/ieeta-pt/gto'],
      ['Biochef Github', 'https://github.com/ieeta-pt/Biochef'],
      ['Paper', 'https://doi.org/10.1186/s12859-026-06431-1'],
      ['IEETA', 'https://www.ieeta.pt/'],
      ['Universidade de Aveiro', 'https://www.ua.pt/'],
    ]);
    for (const a of links) expect([a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
    expect(screen.getByRole('heading', { level: 1, name: 'About BioChef' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Contributors', 'Credits', 'License & Resources', 'Version History']);
  });

  it('says the versions newest first, the first one is the one of the package, and the lock file and the citation say the same', () => {
    render(<About />);
    const versions = [...document.querySelectorAll('dt')].map((dt) => dt.textContent);
    expect(versions).toEqual(['v2.0.0', 'v1.1.0', 'v1.0.0']);
    const read = (file: string) => readFileSync(file, 'utf8');
    const version = (JSON.parse(read('package.json')) as { version: string }).version;
    const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version?: string }> };
    const citation = /^version:\s*"?([^"\s]+)"?\s*$/m.exec(read('CITATION.cff'))?.[1];
    expect([versions[0], lock.version, lock.packages['']?.version, citation]).toEqual([`v${version}`, version, version, version]);
  });

  it('names the contributors in order', () => {
    render(<About />);
    const contributors = screen.getByRole('heading', { name: 'Contributors' }).closest('section')!;
    expect([...contributors.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'José Luís Oliveira - Project Supervisor',
      'Jorge Miguel Silva - Project Supervisor',
      'Joaquim Rosa - Main Developer',
      'João Andrade - Contributor',
      'Miguel Reis - Contributor',
      'João Roldão - Contributor',
    ]);
  });
});
