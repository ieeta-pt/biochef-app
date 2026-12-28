// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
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
});
