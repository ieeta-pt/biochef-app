import createClient from 'openapi-fetch';
import { send } from '../http';
import { studiesSettings } from '../studiesConfig';
import type { components, paths } from './api';

export type Schemas = components['schemas'];

export function coordinator() {
  return createClient<paths>({
    baseUrl: studiesSettings().coordinatorUrl,
    fetch: (request) => send('The coordinator', request),
  });
}
