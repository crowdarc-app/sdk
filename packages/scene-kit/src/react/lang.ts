import { createContext, useContext } from 'react';
import type { SceneLang } from '../bind.ts';

/** The language of the stage around a part (the stream's, or the page's): English by default. */
export const SceneLangContext = createContext<SceneLang>('en');

export function useSceneLang(): SceneLang {
  return useContext(SceneLangContext);
}
