import { settings } from './settings';

export class StudiesOff extends Error {
  constructor() {
    super('Studies are not set up in this BioChef.');
  }
}

export function studiesSettings() {
  const studies = settings().studies;
  if (!studies) throw new StudiesOff();
  return studies;
}
