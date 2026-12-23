import { createContext, useContext } from 'react';
import type { LiveControlState } from './types';

export interface RevisionedResult { revision: number }
export interface ShowCommandCoordinator {
  readonly busy: boolean;
  execute<T extends RevisionedResult>(action: (session: LiveControlState, revision: number) => Promise<T>): Promise<T>;
}
export const ShowCommandContext = createContext<ShowCommandCoordinator | null>(null);
export function useShowCommands() { return useContext(ShowCommandContext); }
