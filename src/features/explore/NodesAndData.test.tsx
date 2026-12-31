// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteDataset, SiteList, SiteNode } from '../../services/siteList';
import type { Template } from '../../core/workflow/templates';
import type { Tool } from '../../services/registry/types';
import ExplorePage from './ExplorePage';

const world = vi.hoisted(() => ({
  key: 'spki' as string | undefined,
  read: (): Promise<{ list: unknown; expired: boolean }> => Promise.reject(new Error('not set')),
  token: false,
  signOut: () => {},
  sites: vi.fn(async () => ({ data: [] as { node: string; status: string }[] })),
  tools: [] as Tool[],
  templates: [] as Template[],
  toolsLoad: (): Promise<boolean> => Promise.resolve(true),
  studies: null as null | { studiesUrl: string },
}));

vi.mock('../../services/settings', () => ({ settings: () => ({ registryUrl: 'https://registry.example.org', siteListPublicKey: world.key, studies: world.studies }) }));
vi.mock('../../services/siteList', async (original) => {
  const real = await original<typeof import('../../services/siteList')>();
  return { ...real, readSiteList: () => world.read() };
});
vi.mock('../../services/login/login', () => ({
  idToken: () => {
    if (!world.token) throw new Error('signed out');
    return 'id-token';
  },
  whenSignedOut: (tell: () => void) => {
    world.signOut = tell;
    return () => undefined;
  },
}));
vi.mock('../../services/templates', () => ({ loadTemplates: async () => world.templates }));
vi.mock('../../services/coordinator', () => ({ coordinator: () => ({ GET: world.sites }) }));
vi.mock('../../services/registry/catalog', () => ({
  loadToolIndex: () => world.toolsLoad(),
  getAllTools: () => world.tools,
  loadTool: () => Promise.resolve(true),
  getTool: () => undefined,
}));

const node = (name: string, datasets: SiteDataset[]): SiteNode => ({
  node: name, encryption_key: 'age1x', signing_key: 'k', certificate: 'sha256:c', member_token: 'none', datasets,
});
const FULL: SiteDataset = {
  id: 'silo-a-exomes', title: 'Exome variants, adults', description: 'Whole exomes of adults',
  data_type: 'VCF', references: ['GRCh38'], size: { unit: 'people', from: 100, to: 1000 },
  use_conditions: [{ label: 'General research use', code: 'DUO:0000042' }],
};
const BARE: SiteDataset = { id: 'silo-b-reads', title: 'Reads' };
const list = (nodes: SiteNode[], expiresAt = '2036-12-31T00:00:00Z'): SiteList => ({ v: 'biochef.site-list.v1', version: 1, expires_at: expiresAt, nodes });
const tool = (id: string, inputTypes: string[], outputTypes = ['TEXT']) => ({ id, name: id, inputTypes, outputTypes, category: 'x', description: '', runtime: {}, repo: id, version: '1', parameters: [] }) as unknown as Tool;

let where = '';
let state: unknown;
function Where() {
  const location = useLocation();
  where = location.pathname + location.search;
  state = location.state;
  return null;
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

async function open(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/explore/tools/*" element={<ExplorePage />} />
        <Route path="/explore/data/*" element={<ExplorePage />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await settle();
}

const showing = (value: SiteList, expired = false) => {
  world.read = () => Promise.resolve({ list: value, expired });
};

beforeEach(() => {
  world.key = 'spki';
  world.token = false;
  world.sites.mockClear();
  world.sites.mockImplementation(async () => ({ data: [] }));
  world.tools = [tool('bcftools.view', ['VCF']), tool('bcftools.query', ['VCF', 'BCF']), tool('bcftools.convert', ['BCF'], ['VCF']), tool('seq', ['FASTA'])];
  world.toolsLoad = () => Promise.resolve(true);
  showing(list([node('silo-a', [FULL]), node('silo-b', [BARE]), node('silo-c', [])]));
  window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('the nodes', () => {
  it('shows every node with its datasets, and how many there are', async () => {
    await open('/explore/data');
    expect(screen.getByText('2 datasets in 3 nodes')).toBeTruthy();
    expect(screen.getByText('From the site list the hub signs')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['silo-a', 'silo-b', 'silo-c']);
    expect(screen.getByText('This node publishes no datasets yet.')).toBeTruthy();
  });

  it('shows what a dataset has, and only the type when nothing else is given', async () => {
    await open('/explore/data');
    const full = screen.getByRole('button', { name: /Exome variants/ });
    for (const text of ['Whole exomes of adults', 'VCF', 'GRCh38', '100 to 1,000 people', 'General research use']) expect(within(full).getByText(text)).toBeTruthy();
    const bare = screen.getByRole('button', { name: /Reads/ });
    expect(bare.textContent).toBe('ReadsType not given');
  });

  it('shows HTML in a description as text', async () => {
    showing(list([node('silo-a', [{ ...BARE, description: '<img src=x onerror=alert(1)><b>bold</b>' }])]));
    await open('/explore/data');
    expect(screen.getByText('<img src=x onerror=alert(1)><b>bold</b>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
  });

  it('searches every word in what the nodes publish, and keeps the search on the way back', async () => {
    await open('/explore/data');
    fireEvent.change(screen.getByPlaceholderText('Search what the nodes publish'), { target: { value: 'grch38 exome' } });
    expect(screen.getByText('1 dataset in 1 node')).toBeTruthy();
    expect(where).toBe('/explore/data?q=grch38+exome');
    fireEvent.click(screen.getByRole('button', { name: /Exome variants/ }));
    expect(where).toBe('/explore/data/silo-a/silo-a-exomes?q=grch38+exome');
    fireEvent.click(screen.getByRole('link', { name: 'All nodes' }));
    expect(where).toBe('/explore/data?q=grch38+exome');
    expect((screen.getByPlaceholderText('Search what the nodes publish') as HTMLInputElement).value).toBe('grch38 exome');
    expect(screen.getByText('1 dataset in 1 node')).toBeTruthy();
  });

  it('puts the focus on the title of a dataset, and back on its card in the list', async () => {
    const forty = Array.from({ length: 40 }, (_, n) => ({ id: `d-${n}`, title: `Dataset ${n}` }));
    showing(list([node('big', forty)]));
    await open('/explore/data');
    fireEvent.click(screen.getByRole('button', { name: 'Show the other 35' }));
    fireEvent.click(screen.getByRole('button', { name: /Dataset 30/ }));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Dataset 30' }));
    fireEvent.click(screen.getByRole('link', { name: 'All nodes' }));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Dataset 30/ }));
  });

  it('says when nothing matches', async () => {
    await open('/explore/data?q=nothing-like-this');
    expect(screen.getByText('0 datasets in 0 nodes')).toBeTruthy();
    expect(screen.getByText('Nothing matches "nothing-like-this".')).toBeTruthy();
  });

  it('keeps the colour of a node when a search leaves out the ones before it', async () => {
    await open('/explore/data?q=reads');
    const card = screen.getByRole('heading', { name: 'silo-b' }).closest('section')!;
    expect(card.querySelector('[aria-hidden="true"]')?.className).toContain('text-seq');
  });

  it('shows twelve nodes, and five datasets of a node until asked for the rest', async () => {
    const forty = Array.from({ length: 40 }, (_, n) => ({ id: `d-${n}`, title: `Dataset ${n}` }));
    showing(list([node('big', forty), ...Array.from({ length: 11 }, (_, n) => node(`node-${n}`, [BARE]))]));
    await open('/explore/data');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(12);
    expect(screen.getByText('51 datasets in 12 nodes')).toBeTruthy();
    const big = screen.getByRole('heading', { name: 'big' }).closest('section')!;
    expect(within(big).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(within(big).getByRole('button', { name: 'Show the other 35' }));
    expect(within(big).getAllByRole('listitem')).toHaveLength(40);
  });
});

describe('the list itself', () => {
  it('shows the date a list ended, and its nodes', async () => {
    showing(list([node('silo-a', [FULL])], '2026-01-03T00:00:00Z'), true);
    await open('/explore/data');
    expect(screen.getByRole('status').textContent).toMatch(/^This list ended on 3 January( 2026)?\. The nodes wait for a new one before they accept anything\.$/);
    expect(screen.getByRole('heading', { name: 'silo-a' })).toBeTruthy();
  });

  it('shows no node when the list did not pass, and says why', async () => {
    const { SiteListError } = await import('../../services/siteList');
    world.read = () => Promise.reject(new SiteListError('The list of nodes is not signed with the key of this BioChef, so it was not used.'));
    await open('/explore/data');
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No node is shown.');
    expect(alert.textContent).toContain('not signed with the key of this BioChef');
  });

  it('says the registry did not answer, and asks again', async () => {
    const { SiteListError } = await import('../../services/siteList');
    world.read = () => Promise.reject(new SiteListError('The list of nodes could not be read. Try again in a moment.'));
    await open('/explore/data');
    expect(screen.getByRole('alert').textContent).toContain('could not be read');
    showing(list([node('silo-a', [FULL])]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'silo-a' })).toBeTruthy();
  });

  it('has no tab for the nodes without the key of the list', async () => {
    world.key = undefined;
    await open('/explore/tools');
    expect(screen.queryByRole('tab', { name: 'Nodes and data' })).toBeNull();
    cleanup();
    await open('/explore/data');
    expect(where).toBe('/explore/tools');
  });

  it('opens the tab from the tools', async () => {
    await open('/explore/tools');
    fireEvent.click(screen.getByRole('tab', { name: 'Nodes and data' }));
    await settle();
    expect(where).toBe('/explore/data');
  });
});

describe('whether a node answers', () => {
  it('says nothing, and asks nobody, without a session', async () => {
    await open('/explore/data');
    expect(world.sites).not.toHaveBeenCalled();
    for (const word of ['Online', 'Having trouble', 'Not answering']) expect(screen.queryByText(word)).toBeNull();
  });

  it('shows what the coordinator says, with a session', async () => {
    world.token = true;
    world.sites.mockImplementation(async () => ({ data: [{ node: 'silo-a', status: 'online' }, { node: 'silo-b', status: 'degraded' }, { node: 'silo-c', status: 'offline' }] }));
    await open('/explore/data');
    expect(world.sites).toHaveBeenCalledWith('/api/v1/sites');
    const badge = (name: string) => within(screen.getByRole('heading', { name }).closest('header')!).queryByText(/Online|Having trouble|Not answering/)?.textContent;
    expect([badge('silo-a'), badge('silo-b'), badge('silo-c')]).toEqual(['Online', 'Having trouble', 'Not answering']);
    // Nothing is broken for the person when a node does not answer, so it is not red.
    expect(screen.getByText('Not answering').className).toContain('text-warn');
    // Only someone signed in sees it.
    act(() => world.signOut());
    expect(screen.queryByText('Online')).toBeNull();
  });
});

describe('one dataset', () => {
  it('says who published it, where its type comes from, how it may be used, and the tools that take it', async () => {
    await open('/explore/data/silo-a/silo-a-exomes');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Exome variants, adults');
    expect(document.title).toBe('Exome variants, adults · BioChef');
    expect(screen.getByText('Whole exomes of adults')).toBeTruthy();
    expect(screen.getByText('silo-a published this description. The data stays in the node.')).toBeTruthy();
    expect(screen.getByText('silo-a gave this type.')).toBeTruthy();
    const use = screen.getByRole('region', { name: 'How you may use it' });
    expect(within(use).getByText('General research use')).toBeTruthy();
    expect(within(use).getByText('DUO:0000042')).toBeTruthy();
    expect(screen.getByText(/2 tools take VCF\./)).toBeTruthy();
    const runs = screen.getByRole('region', { name: 'What runs on it' });
    expect(within(runs).getAllByRole('listitem').map((item) => item.textContent)).toEqual(world.tools.filter((tool) => tool.inputTypes?.includes('VCF')).map((tool) => `${tool.name}gives ${tool.outputTypes!.join()}`));
    expect(screen.queryByRole('link', { name: 'See them all' })).toBeNull();
    cleanup();
    await open('/explore/tools?takes=VCF');
    await settle();
    // The list has the same tools that were counted, and not the ones that only give the type.
    expect(screen.getByText('2 tools take VCF')).toBeTruthy();
    expect(document.querySelectorAll('[data-tool]')).toHaveLength(2);
    fireEvent.click(screen.getByRole('radio', { name: 'give VCF' }));
    expect(where).toBe('/explore/tools?gives=VCF');
    expect(screen.getByText('1 tool gives VCF')).toBeTruthy();
  });

  it('opens a new study with the dataset picked, when this BioChef has studies', async () => {
    await open('/explore/data/silo-a/silo-a-exomes');
    expect(screen.queryByRole('link', { name: 'Use it in a study' })).toBeNull();
    cleanup();
    world.studies = { studiesUrl: 'https://studies.example.org' };
    await open('/explore/data/silo-a/silo-a-exomes');
    fireEvent.click(screen.getByRole('link', { name: 'Use it in a study' }));
    expect(where).toBe('/studies/new?node=silo-a&dataset=silo-a-exomes');
    world.studies = null;
  });

  it('starts a workflow from it without an account, with its type and its name', async () => {
    await open('/explore/data/silo-a/silo-a-exomes');
    fireEvent.click(screen.getByRole('link', { name: 'Start from this data' }));
    expect(where).toBe('/build');
    expect(state).toEqual({ startFrom: { type: 'VCF', title: 'Exome variants, adults', node: 'silo-a' } });
  });

  it('shows five tools, the common ones first, with a link to all of them, and the templates that take the type', async () => {
    const before = world.tools;
    world.tools = [...Array.from({ length: 7 }, (_, i) => tool(`t${i}`, ['VCF'], ['BED', 'VCF'])), tool('bcftools.view', ['VCF'], ['VCF'])];
    world.templates = [{ file: 'a.json', name: 'Variant counts', sentence: 's', takes: ['VCF'], group: 'g' }, { file: 'b.json', name: 'Read mapping', sentence: 's', takes: ['FASTQ'], group: 'g' }];
    await open('/explore/data/silo-a/silo-a-exomes');
    await settle();
    expect(screen.getByText(/8 tools take VCF\./)).toBeTruthy();
    const runs = within(screen.getByRole('region', { name: 'What runs on it' }));
    expect(runs.getAllByText(/^gives /).map((words) => words.textContent)).toEqual(['gives VCF', ...Array(4).fill('gives VCF and 1 more')]);
    expect(runs.getByRole('link', { name: 'Variant counts' }).getAttribute('href')).toBe('/build?template=a.json');
    expect(runs.queryByRole('link', { name: 'Read mapping' })).toBeNull();
    fireEvent.click(runs.getByRole('link', { name: 'See them all' }));
    expect(where).toBe('/explore/tools?takes=VCF');
    world.tools = before;
    world.templates = [];
  });

  it('says no tool takes a type, with where to ask for one', async () => {
    showing(list([node('silo-a', [{ ...FULL, data_type: 'IDAT' }])]));
    await open('/explore/data/silo-a/silo-a-exomes');
    expect(screen.queryByRole('link', { name: 'Start from this data' })).toBeNull();
    expect(screen.getByText(/No tool takes this type yet\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Ask for one/ }).getAttribute('href')).toBe('https://github.com/ieeta-pt/biochef-recipes/issues/new');
  });

  it('shows only the title and the type for a dataset with nothing else', async () => {
    await open('/explore/data/silo-b/silo-b-reads');
    expect(screen.getByText('silo-b published it without a description. The data stays in the node.')).toBeTruthy();
    expect(screen.getAllByText('Type not given').length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: 'How you may use it' })).toBeNull();
    expect(screen.queryByText(/tools? takes?/)).toBeNull();
  });

  it('says a dataset that is gone is not in the list', async () => {
    await open('/explore/data/silo-a/gone');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('This dataset is not in the list of nodes');
    expect(screen.getByText(/silo-a no longer publishes it\./)).toBeTruthy();
    cleanup();
    await open('/explore/data/nowhere/gone');
    expect(screen.getByText(/nowhere is not in the list of nodes\./)).toBeTruthy();
  });

  it('says when the tools could not be counted', async () => {
    world.toolsLoad = () => Promise.resolve(false);
    await open('/explore/data/silo-a/silo-a-exomes');
    expect(screen.getByRole('alert').textContent).toContain('The list of tools could not be loaded, so they are not counted.');
  });
});
