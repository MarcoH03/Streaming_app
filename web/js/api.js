// Talks to the Home Cinema server (the same address this page was loaded from).

async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    keepalive: method !== 'GET' && JSON.stringify(body || {}).length < 60000,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
  return data;
}

export const api = {
  status: () => request('GET', '/api/status'),
  library: () => request('GET', '/api/library'),
  show: id => request('GET', `/api/shows/${id}`),
  movie: id => request('GET', `/api/movies/${id}`),
  media: fileId => request('GET', `/api/media/${fileId}`),
  person: name => request('GET', `/api/people/${encodeURIComponent(name)}`),
  play: body => request('POST', '/api/play', body),
  ping: (id, state) => request('POST', `/api/sessions/${id}/ping`, state),
  stop: id => request('DELETE', `/api/sessions/${id}`).catch(() => {}),
  report: body => request('POST', '/api/report', body).catch(() => {}),
  progress: body => request('POST', '/api/progress', body).catch(() => {}),
  watched: (fileIds, watched) => request('POST', '/api/watched', { fileIds, watched }),
  prefs: (itemId, prefs) => request('POST', `/api/prefs/${itemId}`, prefs).catch(() => {}),
  settings: () => request('GET', '/api/settings'),
  saveSettings: s => request('PUT', '/api/settings', s),
  addLibrary: lib => request('POST', '/api/libraries', lib),
  removeLibrary: id => request('DELETE', `/api/libraries/${id}`),
  fs: path => request('GET', `/api/fs${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  scan: refreshMeta => request('POST', '/api/scan', { refreshMeta }),
  problems: () => request('GET', '/api/problems'),
  searchMeta: (type, q, year) => request('GET', `/api/search-meta?type=${type}&q=${encodeURIComponent(q)}${year ? `&year=${year}` : ''}`),
  setMatch: (itemId, match) => request('POST', `/api/items/${itemId}/match`, match || { skip: true }),
};
