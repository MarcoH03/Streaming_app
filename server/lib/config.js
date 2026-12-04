// Paths and settings. Everything the server remembers lives in DATA_DIR as plain JSON files.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonFile } from './jsonfile.js';

export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_DIR = path.resolve(SERVER_DIR, '..', 'web');
export const DATA_DIR = path.resolve(process.env.HC_DATA_DIR || path.join(SERVER_DIR, 'data'));
export const CACHE_DIR = path.join(DATA_DIR, 'cache');

export const DEFAULT_SETTINGS = {
  port: 8484,
  /** [{ id, name, type: 'shows' | 'movies', path }] */
  libraries: [],
  /** TMDB v3 API key or v4 "API Read Access Token". Empty = TVmaze for shows, no movie metadata. */
  tmdbKey: '',
  /** Language for titles and descriptions (TMDB only; TVmaze is English). */
  language: 'en-US',
  /** Preferred audio language ('' = the file's default track). ISO 639-1, e.g. 'ja'. */
  audioLanguage: '',
  /** Subtitle language ('' = none). */
  subtitleLanguage: '',
  /** 'off' | 'foreign' (only when the audio isn't in the subtitle language) | 'always' */
  subtitleMode: 'foreign',
  /** Minutes between automatic rescans (0 = only on start and when asked). */
  rescanMinutes: 30,
};

export const settings = new JsonFile(path.join(DATA_DIR, 'settings.json'), DEFAULT_SETTINGS);
// Fill in keys added in newer versions.
settings.data = { ...DEFAULT_SETTINGS, ...settings.data };
