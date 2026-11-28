// The saved runs in runs/, bundled into the app so they can be watched.
// (In `npm run dev`, a new run file shows up on the next page load.)

import type { RunFile } from './session.ts';

export interface SavedRun {
  /** File name without .json; used in the page address (?run=...). */
  file: string;
  run: RunFile;
}

const files = import.meta.glob<RunFile>('../../runs/*.json', { eager: true, import: 'default' });

/** Newest first. */
export const savedRuns: SavedRun[] = Object.entries(files)
  .map(([path, run]) => ({ file: path.split('/').pop()!.replace(/\.json$/, ''), run }))
  .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt));
