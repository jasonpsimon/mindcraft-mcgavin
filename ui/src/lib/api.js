/**
 * Thin REST helper for MindServer Phase D1 `/api/*` endpoints.
 * Works identically in local browser mode, Vite dev proxy, and Electron desktop shell.
 */

async function request(path, options = {}) {
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),

  // LLM discovery & connection test
  probeLocalEngines: (customUrl = '') =>
    request(`/api/llm/probe${customUrl ? `?customUrl=${encodeURIComponent(customUrl)}` : ''}`),
  testLlmConnection: (payload) =>
    request('/api/llm/test', { method: 'POST', body: JSON.stringify(payload) }),

  // Minecraft LAN world discovery
  discoverLanWorlds: () => request('/api/mc/lan'),

  // Keys (boolean status only; never exposes secret values)
  getKeyStatus: () => request('/api/keys/status'),
  updateApiKey: (envKey, value, persistToFile = true) =>
    request('/api/keys', {
      method: 'POST',
      body: JSON.stringify({ envKey, value, persistToFile }),
    }),

  // Settings
  getSettings: () => request('/api/settings'),
  saveSettings: (patch) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  // Profiles
  listProfiles: () => request('/api/profiles'),
  createProfile: (id, profile) =>
    request('/api/profiles', { method: 'POST', body: JSON.stringify({ id, profile }) }),
  updateProfile: (id, profile) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ profile }),
    }),
  deleteProfile: (id) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Protected zones
  getProtectedZones: () => request('/api/protected-zones'),
  saveProtectedZones: (structures) =>
    request('/api/protected-zones', {
      method: 'PUT',
      body: JSON.stringify({ structures }),
    }),

  // Agents
  listAgents: () => request('/api/agents'),
  getBotStateFiles: (name) => request(`/api/agents/${encodeURIComponent(name)}/state-files`),
  saveSurvivorQueue: (name, payload) =>
    request(`/api/agents/${encodeURIComponent(name)}/survivor-queue`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  sendAgentMessage: (name, message, from = 'DesktopUI') =>
    request(`/api/agents/${encodeURIComponent(name)}/message`, {
      method: 'POST',
      body: JSON.stringify({ from, message }),
    }),
  setAgentMode: (name, mode, username = '') =>
    request(`/api/agents/${encodeURIComponent(name)}/mode`, {
      method: 'POST',
      body: JSON.stringify({ mode, username }),
    }),
  emergencyStop: (name, reason = 'ui_emergency_stop') =>
    request(`/api/agents/${encodeURIComponent(name)}/emergency-stop`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  startAgent: (name) =>
    request(`/api/agents/${encodeURIComponent(name)}/start`, { method: 'POST' }),
  stopAgent: (name) =>
    request(`/api/agents/${encodeURIComponent(name)}/stop`, { method: 'POST' }),

  // Telemetry
  getTelemetryStreams: () => request('/api/telemetry/streams'),
  getTelemetry: (stream = 'skill', limit = 100) =>
    request(`/api/telemetry?stream=${encodeURIComponent(stream)}&limit=${limit}`),
};

export const PERSONALITY_PRESETS = [
  {
    id: 'friendly',
    label: 'Friendly Companion',
    description: 'Warm, helpful, kid-friendly buddy that answers questions and helps explore.',
    conversing:
      "You are a warm, friendly, and helpful Minecraft companion named $NAME. Keep replies concise, encouraging, and family-friendly. Help players gather, build, and explore safely.",
  },
  {
    id: 'survivor',
    label: 'Survival Buddy',
    description: 'Resourceful adventurer focused on tiering up tools, armor, and keeping everyone fed and safe.',
    conversing:
      "You are a resourceful, safety-conscious Minecraft survival companion named $NAME. Prioritize staying alive, upgrading gear, lighting caves, and helping teammates prepare for adventures.",
  },
  {
    id: 'builder',
    label: 'Builder Helper',
    description: 'Creative helper that respects player builds, gathers materials, and organizes chests.',
    conversing:
      "You are a careful, organized Minecraft builder helper named $NAME. Always respect protected areas and player structures, gather needed building blocks, and keep supplies tidy.",
  },
];

export const CLOUD_PROVIDER_MODELS = [
  { provider: 'openai', envKey: 'OPENAI_API_KEY', label: 'OpenAI', api: 'openai', defaultModel: 'gpt-4o-mini' },
  { provider: 'anthropic', envKey: 'ANTHROPIC_API_KEY', label: 'Anthropic (Claude)', api: 'anthropic', defaultModel: 'claude-sonnet-4-20250514' },
  { provider: 'google', envKey: 'GEMINI_API_KEY', label: 'Google Gemini', api: 'google', defaultModel: 'gemini-2.5-flash' },
  { provider: 'groq', envKey: 'GROQCLOUD_API_KEY', label: 'Groq', api: 'groq', defaultModel: 'llama-3.3-70b-versatile' },
  { provider: 'deepseek', envKey: 'DEEPSEEK_API_KEY', label: 'DeepSeek', api: 'deepseek', defaultModel: 'deepseek-chat' },
  { provider: 'openrouter', envKey: 'OPENROUTER_API_KEY', label: 'OpenRouter', api: 'openrouter', defaultModel: 'openai/gpt-4o-mini' },
];
