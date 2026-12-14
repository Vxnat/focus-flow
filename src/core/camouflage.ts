export interface CamouflagePreset {
  id: string;
  label: string;
  group: 'audio-safe' | 'workspace';
  title: string;
  faviconSvgDataUri: string;
}

function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const CAMOUFLAGE_PRESETS: readonly CamouflagePreset[] = [
  {
    id: 'meet',
    label: 'Google Meet (Audio-safe)',
    group: 'audio-safe',
    title: 'Meet – Daily Engineering Sync',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#fff"/><path fill="#00832d" d="M4 7a2 2 0 0 1 2-2h9v14H6a2 2 0 0 1-2-2V7z"/><path fill="#0066da" d="M15 9.5l5-3.5v12l-5-3.5z"/></svg>',
    ),
  },
  {
    id: 'slack-huddle',
    label: 'Slack Huddle (Audio-safe)',
    group: 'audio-safe',
    title: 'Huddle · #platform-core — Slack',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#4A154B"/><circle cx="8" cy="12" r="2.2" fill="#36C5F0"/><circle cx="12" cy="8" r="2.2" fill="#2EB67D"/><circle cx="16" cy="12" r="2.2" fill="#ECB22E"/><circle cx="12" cy="16" r="2.2" fill="#E01E5A"/></svg>',
    ),
  },
  {
    id: 'teams',
    label: 'Microsoft Teams (Audio-safe)',
    group: 'audio-safe',
    title: 'Sprint Standup | Microsoft Teams',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#505AC9"/><path fill="#fff" d="M7 8h10v2h-4v7h-2v-7H7z"/></svg>',
    ),
  },
  {
    id: 'lofi',
    label: 'Focus Ambient (Audio-safe)',
    group: 'audio-safe',
    title: 'Deep Focus Ambient — Workspace Audio',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#1E293B"/><circle cx="12" cy="12" r="5" fill="#38BDF8"/></svg>',
    ),
  },
  {
    id: 'gdocs',
    label: 'Google Docs',
    group: 'workspace',
    title: 'Q4 Architecture Notes - Google Docs',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="4" y="2" width="16" height="20" rx="2" fill="#4285F4"/><path fill="#fff" d="M7 8h10v2H7zm0 4h10v2H7zm0 4h7v2H7z"/></svg>',
    ),
  },
  {
    id: 'notion',
    label: 'Notion Wiki',
    group: 'workspace',
    title: 'Engineering Spec · Notion',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3" fill="#fff" stroke="#111" stroke-width="1.5"/><path fill="#111" d="M8 17V7h2l4 6.5V7h2v10h-2l-4-6.5V17z"/></svg>',
    ),
  },
  {
    id: 'github',
    label: 'GitHub PRs',
    group: 'workspace',
    title: 'Pull requests · core/web-client · GitHub',
    faviconSvgDataUri: encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#24292F"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg>',
    ),
  },
];

export function getCamouflagePreset(id: string | undefined): CamouflagePreset {
  const found = CAMOUFLAGE_PRESETS.find((preset) => preset.id === id);
  return found ?? CAMOUFLAGE_PRESETS[0]!;
}

