// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tool } from '../../services/registry/types';
import ExplorePage from './ExplorePage';

const catalogue = vi.hoisted(() => ({
  tools: [] as Tool[],
  load: (): Promise<boolean> => Promise.resolve(true),
  bundle: (): Promise<boolean> => Promise.resolve(true),
}));
vi.mock('../../services/templates', () => ({
  templatesUsing: async (tool: string) => (tool === 'Align (minimap2)' ? [{ file: 'read-mapping.json', name: 'Read mapping', sentence: 'Maps reads.', takes: ['FASTQ', 'FASTA'], group: 'Reads' }] : []),
}));
const server = vi.hoisted(() => ({ studies: false }));
vi.mock('../../services/settings', () => ({
  settings: () => ({ registryUrl: 'https://registry.example.org', ...(server.studies && { studies: { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' } }) }),
}));
vi.mock('../../services/registry/catalog', () => ({
  loadToolIndex: () => catalogue.load(),
  getAllTools: () => catalogue.tools,
  loadTool: () => catalogue.bundle(),
  getTool: (name: string) => catalogue.tools.find((tool) => tool.name === name),
}));

const runtime = { modes: ['wasm'], wasm: { wasm_digest: 'a', js_digest: 'b' } };
const make = (id: string, name: string, inputTypes: string[], outputTypes: string[], category: string | null = 'Text Processing', description = `${name} does a thing`): Tool => ({
  id, name, inputTypes, outputTypes, category, description, runtime, repo: id, version: '1.0-bc.1',
  parameters: [
    { name: 'threads', type: 'integer', flag: '-t' },
    { name: 'secret', type: 'string', flag: '--x', hidden: true },
  ],
});
const many = Array.from({ length: 12 }, (_, n) => make(`extra.${n}`, `Extra ${String(n).padStart(2, '0')}`, ['TEXT'], ['TEXT']));
const TOOLS = [
  make('bcftools.view', 'View (BCFtools)', ['BCF', 'VCF'], ['VCF']),
  make('minimap2.align', 'Align (minimap2)', ['FASTA', 'FASTQ'], ['SAM', 'TEXT'], 'Genomic Operations'),
  make('coreutils.seq', 'Seq (coreutils)', [], ['NUM'], 'Mathematical Operations'),
  make('mystery', 'Mystery', ['TEXT'], ['TEXT'], null),
  make('bedtools.complement', 'Complement (bedtools)', ['BED', 'CHROM_SIZES', 'FAI', 'GFF', 'GVCF', 'GVCF_GZ', 'VCF', 'VCF_GZ'], ['BED'], 'Genomic Operations'),
  ...many,
];

let where = '';
let how = '';
function Where() {
  const location = useLocation();
  where = location.pathname + location.search;
  how = useNavigationType();
  return null;
}

async function open(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/explore/tools/*" element={<ExplorePage />} />
        <Route path="*" element={<p>Somewhere else</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const rows = () => screen.queryAllByRole('button').filter((b) => b.hasAttribute('data-tool')).map((b) => b.getAttribute('data-tool'));
const search = (text: string) => fireEvent.change(screen.getByPlaceholderText(/^Search \d+ tools/), { target: { value: text } });

beforeEach(() => {
  catalogue.tools = TOOLS;
  catalogue.load = () => Promise.resolve(true);
  catalogue.bundle = () => Promise.resolve(true);
  window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('what Explore says first', () => {
  it('does not speak of an account on a server without studies', async () => {
    await open('/explore/tools');
    expect(screen.getByText('Find the tools and data you can use.')).toBeTruthy();
    expect(screen.queryByText(/account/i)).toBeNull();
  });

  it('says looking around needs no account when there are studies', async () => {
    server.studies = true;
    try {
      await open('/explore/tools');
      expect(screen.getByText('Find the tools and data you can use. Looking around needs no account.')).toBeTruthy();
    } finally {
      server.studies = false;
    }
  });
});

describe('the list', () => {
  it('shows ten, the common ones first, and says how many there are', async () => {
    await open('/explore/tools');
    expect(rows()).toHaveLength(10);
    expect(rows()[0]).toBe('bcftools.view');
    expect(screen.getByText(`${TOOLS.length} tools`)).toBeTruthy();
    expect(screen.getByText('Common tools first')).toBeTruthy();
    expect(screen.getByPlaceholderText(`Search ${TOOLS.length} tools by name or by what they do`)).toBeTruthy();
  });

  it('shows the first type, how many more, and all of them for a screen reader', async () => {
    await open('/explore/tools');
    search('complement');
    const row = screen.getByRole('button', { name: /Complement/ });
    const takes = within(row).getByLabelText('Takes: BED, CHROM_SIZES, FAI, GFF, GVCF, GVCF_GZ, VCF, VCF_GZ');
    expect(takes.textContent).toBe('VCF +7');
    expect(takes.getAttribute('title')).toBe('BED, CHROM_SIZES, FAI, GFF, GVCF, GVCF_GZ, VCF, VCF_GZ');
    search('seq');
    expect(screen.getByRole('button', { name: /Seq .*Takes nothing.*Gives: NUM/ })).toBeTruthy();
    search('minimap2');
    expect(within(screen.getByRole('button', { name: /Align/ })).getByLabelText('Gives: SAM, TEXT')).toBeTruthy();
  });

  it('searches with the filter on, and says when nothing matches', async () => {
    await open('/explore/tools?type=FASTQ');
    expect(rows()).toEqual(['minimap2.align']);
    search('align');
    expect(rows()).toEqual(['minimap2.align']);
    expect(screen.getByText('1 of 1 tool takes FASTQ')).toBeTruthy();
    search('plink');
    expect(rows()).toEqual([]);
    expect(screen.getByText('Nothing matches "plink".')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Ask for it/ }).getAttribute('href')).toContain('biochef-recipes/issues/new');
  });

  it('opens already filtered from an address of before, and says when no tool takes a type', async () => {
    await open('/explore/tools?type=VCF');
    expect(rows()).toEqual(['bcftools.view', 'bedtools.complement']);
    expect(screen.getByRole('button', { name: 'VCF', pressed: true })).toBeTruthy();
    cleanup();
    await open('/explore/tools?type=PLINK');
    expect(rows()).toEqual([]);
    expect(screen.getByText('No tool in the catalogue takes PLINK.')).toBeTruthy();
    cleanup();
    // No tool takes it, so the list has the one that gives it.
    await open('/explore/tools?type=NUM');
    expect(rows()).toEqual(['coreutils.seq']);
    expect(screen.getByRole('radio', { name: 'give NUM', checked: true })).toBeTruthy();
    expect(screen.getByText('1 tool gives NUM')).toBeTruthy();
  });

  it('has the tools that take a type, or the ones that give it, and keeps the side for the next type', async () => {
    await open('/explore/tools?takes=VCF');
    expect(rows()).toEqual(['bcftools.view', 'bedtools.complement']);
    expect(screen.getByRole('radiogroup', { name: 'Show tools that' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'give VCF' }));
    expect(where).toBe('/explore/tools?gives=VCF');
    expect(rows()).toEqual(['bcftools.view']);
    expect(screen.getByText('1 tool gives VCF')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'BED' }));
    expect(where).toBe('/explore/tools?gives=BED');
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(where).toBe('/explore/tools');
    expect(screen.queryByRole('radiogroup', { name: 'Show tools that' })).toBeNull();
  });

  it('keeps the chosen type in the address, with the main eight first', async () => {
    await open('/explore/tools');
    fireEvent.click(screen.getByRole('button', { name: 'Filter by data type' }));
    const chips = within(screen.getByRole('group', { name: 'Data type' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['All', 'TEXT', 'VCF', 'BCF', 'BED', 'CHROM_SIZES', 'FAI', 'FASTA', 'FASTQ', 'More types']);
    fireEvent.click(screen.getByRole('button', { name: 'More types' }));
    fireEvent.click(screen.getByRole('button', { name: 'NUM' }));
    // No tool takes it, so the list has the one that gives it.
    expect(where).toBe('/explore/tools?gives=NUM');
    expect(rows()).toEqual(['coreutils.seq']);
    expect(screen.getByText('1 tool gives NUM')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(where).toBe('/explore/tools');
  });

  it('shows every tool by what it does, with Other for those without a group', async () => {
    await open('/explore/tools');
    fireEvent.click(screen.getByRole('button', { name: `See all ${TOOLS.length} by what they do` }));
    const groups = screen.getAllByRole('button').filter((b) => /\d+ tools?/.test(b.textContent ?? ''));
    expect(groups.map((g) => g.querySelector('span')?.textContent)).toEqual(['Text Processing', 'Genomic Operations', 'Mathematical Operations', 'Other']);
    fireEvent.click(screen.getByRole('button', { name: /^Other/ }));
    expect(rows()).toEqual(['mystery']);
    // A search made inside a group looks everywhere, and the count is the one of the list.
    search('extra');
    expect(rows()).toHaveLength(12);
    expect(screen.getByText(`12 of ${TOOLS.length} tools`)).toBeTruthy();
    expect(screen.queryByText('Other, 1 tool')).toBeNull();
    search(' ');
    expect(screen.getByText('Other, 1 tool')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All groups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to common tools' }));
    expect(rows()).toHaveLength(10);
  });
});

describe('the list in the address', () => {
  it('keeps the search there, without an entry in the history for each key', async () => {
    await open('/explore/tools');
    search('extra');
    expect(where).toBe('/explore/tools?q=extra');
    expect(how).toBe('REPLACE');
    search('');
    expect(where).toBe('/explore/tools');
  });

  it('keeps the group open there, and shows the same list when it opens again', async () => {
    await open('/explore/tools');
    fireEvent.click(screen.getByRole('button', { name: `See all ${TOOLS.length} by what they do` }));
    expect(where).toBe('/explore/tools?groups=');
    fireEvent.click(screen.getByRole('button', { name: /^Other/ }));
    expect(where).toBe('/explore/tools?group=Other');
    cleanup();
    await open('/explore/tools?group=Other');
    expect(screen.getByText('Other, 1 tool')).toBeTruthy();
    expect(rows()).toEqual(['mystery']);
    cleanup();
    await open('/explore/tools?groups=');
    expect(screen.getByRole('button', { name: /^Genomic Operations/ })).toBeTruthy();
  });

  it('comes back with the search and the tool that was open', async () => {
    await open('/explore/tools/extra.3?q=extra');
    expect((screen.getByPlaceholderText(/^Search/) as HTMLInputElement).value).toBe('extra');
    expect(rows()).toHaveLength(12);
    expect(within(screen.getByRole('complementary')).getByRole('heading', { name: 'Extra 03' })).toBeTruthy();
  });
});

describe('the sheet of a tool', () => {
  it('opens with its own address, and closing it leaves the search and the filter as they were', async () => {
    await open('/explore/tools?type=TEXT');
    search('extra');
    fireEvent.click(screen.getByRole('button', { name: /Extra 03/ }));
    expect(where).toBe('/explore/tools/extra.3?type=TEXT&q=extra');
    const sheet = screen.getByRole('complementary');
    expect(within(sheet).getByRole('heading', { name: 'Extra 03' })).toBeTruthy();
    expect(within(sheet).getByText('1.0-bc.1, signed')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(where).toBe('/explore/tools?type=TEXT&q=extra');
    expect((screen.getByPlaceholderText(/^Search/) as HTMLInputElement).value).toBe('extra');
    expect(rows()).toHaveLength(12);
  });

  it('counts and shows only the parameters the recipe does not hide', async () => {
    await open('/explore/tools/bcftools.view');
    const toggle = await screen.findByRole('button', { name: /Parameters/ });
    expect(toggle.textContent).toContain('1');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByText('threads')).toBeTruthy();
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('says what can come after it, closed and with how many, by the rule of the builder', async () => {
    await open('/explore/tools/bcftools.view');
    const toggle = await screen.findByRole('button', { name: /What can come after/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // What takes VCF, and what takes any text, since a VCF is text.
    expect(toggle.textContent).toBe('What can come after 15');
    fireEvent.click(toggle);
    const list = toggle.closest('section')!;
    expect(within(list).getByRole('link', { name: 'Complement (bedtools)' })).toBeTruthy();
    expect(within(list).queryByRole('link', { name: 'Align (minimap2)' })).toBeNull();
  });

  it('says which templates use it', async () => {
    await open('/explore/tools/minimap2.align');
    const toggle = await screen.findByRole('button', { name: /In templates/ });
    await waitFor(() => expect(toggle.textContent).toBe('In templates 1'));
    fireEvent.click(toggle);
    expect(within(toggle.closest('section')!).getByRole('link', { name: 'Read mapping' }).getAttribute('href')).toBe('/build?template=read-mapping.json');
    expect(within(toggle.closest('section')!).getByText('takes FASTQ and FASTA')).toBeTruthy();
  });

  it('names the tab after the tool it has open, and gives the tab back when it closes', async () => {
    document.title = 'Tools · BioChef';
    await open('/explore/tools/minimap2.align');
    expect(document.title).toBe('Align (minimap2) · BioChef');
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Close' }));
    expect(document.title).toBe('Tools · BioChef');
  });

  it('says no template uses a tool that none has', async () => {
    await open('/explore/tools/bcftools.view');
    const toggle = await screen.findByRole('button', { name: /In templates/ });
    await waitFor(() => expect(toggle.textContent).toBe('In templates 0'));
    fireEvent.click(toggle);
    expect(screen.getByText('No template uses it yet.')).toBeTruthy();
  });

  it('counts what takes the BED it gives, and not what takes what it takes', async () => {
    await open('/explore/tools/bedtools.complement');
    expect((await screen.findByRole('button', { name: /What can come after/ })).textContent).toBe('What can come after 14');
  });

  it('says what the tool takes and gives, also when it takes nothing', async () => {
    await open('/explore/tools/coreutils.seq');
    expect(screen.getByRole('complementary').textContent).toContain('TakesnothingGivesNUM');
  });

  it('says that a tool of the development catalogue is not signed, with the version of its bundle', async () => {
    const { version, ...older } = make('local.tool', 'Local tool', ['TEXT'], ['TEXT']);
    catalogue.tools = [{ ...older, localDevelopment: true }];
    catalogue.bundle = () => {
      catalogue.tools = [{ ...older, version, localDevelopment: true }];
      return Promise.resolve(true);
    };
    await open('/explore/tools/local.tool');
    expect(screen.getByText('1.0-bc.1, not signed')).toBeTruthy();
  });

  it('says when the catalogue has no such tool', async () => {
    await open('/explore/tools/x');
    expect(screen.getByText('There is no tool called "x" in the catalogue.')).toBeTruthy();
  });

  it('links to the builder and to trying it there, also on a phone', async () => {
    await open('/explore/tools/minimap2.align');
    expect(screen.getByRole('link', { name: 'Use in a workflow' }).getAttribute('href')).toBe('/build?tool=minimap2.align');
    expect((await screen.findByRole('link', { name: 'Try it in the browser' })).getAttribute('href')).toBe('/build?tool=minimap2.align&try=1');
    cleanup();
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    await open('/explore/tools/minimap2.align');
    expect(screen.getByRole('link', { name: 'Use in a workflow' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to the list' })).toBeTruthy();
  });

  it('offers to try a tool only when each of its inputs has example data', async () => {
    const tool = TOOLS.find((candidate) => candidate.id === 'minimap2.align')!;
    catalogue.tools = TOOLS.map((candidate) =>
      candidate === tool ? { ...tool, io: { inputs: [{ name: 'reads', types: ['FASTQ'] }, { name: 'index', types: ['NO_EXAMPLE'] }], outputs: [] } } : candidate,
    ) as Tool[];
    await open('/explore/tools/minimap2.align');
    await screen.findByText('1.0-bc.1, signed');
    expect(screen.queryByRole('link', { name: 'Try it in the browser' })).toBeNull();
    cleanup();
    catalogue.tools = TOOLS.map((candidate) => (candidate === tool ? { ...tool, io: { inputs: [{ name: 'reads', types: ['NO_EXAMPLE', 'FASTQ'] }], outputs: [] } } : candidate)) as Tool[];
    await open('/explore/tools/minimap2.align');
    expect(await screen.findByRole('link', { name: 'Try it in the browser' })).toBeTruthy();
  });

  it('offers to try a tool only when it runs with the values it starts with, and says what to give it', async () => {
    const tool = TOOLS.find((candidate) => candidate.id === 'minimap2.align')!;
    const needs = (parameters: object[]) => TOOLS.map((candidate) => (candidate === tool ? { ...tool, parameters } : candidate)) as Tool[];
    catalogue.tools = needs([{ name: 'format', type: 'string', flag: '-f', required: true }, { name: 'preset', type: 'string', flag: '-x', required: true }]);
    await open('/explore/tools/minimap2.align');
    expect(await screen.findByText('To try it, use it in a workflow and give it a value for format and preset.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Try it in the browser' })).toBeNull();
    cleanup();
    catalogue.tools = needs([{ name: 'format', type: 'string', flag: '-f', required: true, default: 'sam' }]);
    await open('/explore/tools/minimap2.align');
    expect(await screen.findByRole('link', { name: 'Try it in the browser' })).toBeTruthy();
    expect(screen.queryByText(/To try it/)).toBeNull();
  });

  it('does not offer to try a tool that the example data does not suit', async () => {
    catalogue.tools = [...TOOLS, make('coreutils.cut', 'Cut (coreutils)', ['TEXT'], ['TEXT'])];
    await open('/explore/tools/coreutils.cut');
    await screen.findByText('1.0-bc.1, signed');
    expect(screen.getByRole('link', { name: 'Use in a workflow' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Try it in the browser' })).toBeNull();
    expect(screen.queryByText(/To try it/)).toBeNull();
  });

  it('says when it could not load the parameters', async () => {
    catalogue.bundle = () => Promise.reject(new Error('bundle.json does not match'));
    await open('/explore/tools/minimap2.align');
    expect((await screen.findByRole('alert')).textContent).toContain('bundle.json does not match');
  });

  it('closes with Escape', async () => {
    await open('/explore/tools/minimap2.align');
    fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' });
    expect(where).toBe('/explore/tools');
  });
});

describe('when the catalogue does not come', () => {
  it('says the registry did not answer, and shows no tool', async () => {
    catalogue.load = () => Promise.resolve(false);
    await open('/explore/tools');
    expect(screen.getByRole('alert').textContent).toContain('The list of tools could not be loaded.');
    expect(rows()).toEqual([]);
  });

  it('says the signature did not pass, with the error', async () => {
    catalogue.load = () => Promise.reject(new Error('Catalog signature verification failed'));
    await open('/explore/tools');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The list of tools did not pass its check, so none is shown.');
    expect(alert.textContent).toContain('Catalog signature verification failed');
    expect(rows()).toEqual([]);
  });

  it('tries again', async () => {
    catalogue.load = () => Promise.resolve(false);
    await open('/explore/tools');
    catalogue.load = () => Promise.resolve(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rows()).toHaveLength(10);
  });

  it('shows grey rows while it loads', async () => {
    catalogue.load = () => new Promise(() => undefined);
    await open('/explore/tools');
    expect(screen.getByRole('list', { name: 'Loading the tools' })).toBeTruthy();
  });
});
