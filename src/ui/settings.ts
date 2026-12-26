import { version } from '../../package.json';
import type { UiLang } from '../core/i18n';
import { isNative, siteUrl } from '../core/platform';
import type { AccentId, AlarmMode, StoreData, ThemeMode } from '../core/store';
import {
  captureFocusKey,
  closeDialogSafe,
  creditHtml,
  esc,
  isDialogOpen,
  morphHtml,
  openDialogSafe,
  restoreFocusKey,
} from './dom';
import { msr } from './m3Icon';

export type SettingsPage = 'root' | 'appearance' | 'alarms' | 'network' | 'privacy' | 'about';

export interface SettingsCallbacks {
  onPatch: (patch: Partial<StoreData>) => void;
  onTestAlarm: () => void;
  onClearData: () => void;
  onToast: (msg: string) => void;
}

export interface SettingsController {
  prepare: (store: StoreData) => void;
  open: (store: StoreData, subpage?: SettingsPage) => void;
  update: (store: StoreData) => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

interface OptionItem<T extends string> {
  id: T;
  label: string;
}

interface AccentOption extends OptionItem<AccentId> {
  hex: string;
}

type ToggleKey =
  | 'rideAuto'
  | 'batterySaver'
  | 'hapticsEnabled'
  | 'livePillEnabled'
  | 'includeUpcoming'
  | 'includeSuspended'
  | 'showLocalNames';

const PAGE_TITLES: Record<SettingsPage, string> = {
  root: 'Settings',
  appearance: 'Appearance',
  alarms: 'Alarms & GPS',
  network: 'Network',
  privacy: 'Privacy & Data',
  about: 'About',
};

const THEME_OPTIONS: readonly OptionItem<ThemeMode>[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'amoled', label: 'AMOLED' },
  { id: 'auto', label: 'Auto' },
];

const ACCENT_OPTIONS: readonly AccentOption[] = [
  { id: 'gold', label: 'Gold', hex: '#ffd400' },
  { id: 'blue', label: 'Blue', hex: '#1a73e8' },
  { id: 'red', label: 'Red', hex: '#e11d48' },
  { id: 'pink', label: 'Pink', hex: '#db2777' },
  { id: 'green', label: 'Green', hex: '#059669' },
  { id: 'violet', label: 'Violet', hex: '#7c3aed' },
];

const LANG_OPTIONS: readonly OptionItem<UiLang>[] = [
  { id: 'en', label: 'English' },
  { id: 'mr', label: 'मराठी' },
  { id: 'hi', label: 'हिंदी' },
];

const LEAD_OPTIONS: readonly { value: 1 | 2; label: string }[] = [
  { value: 1, label: '1 stop before' },
  { value: 2, label: '2 stops before' },
];

const ALARM_MODE_OPTIONS: readonly OptionItem<AlarmMode>[] = [
  { id: 'loud', label: 'Loud 880 Hz' },
  { id: 'chime', label: 'Soft chime' },
  { id: 'vibrate', label: 'Vibrate only' },
];

const ALARM_SHORT_LABELS: Record<AlarmMode, string> = {
  loud: 'Loud',
  chime: 'Chime',
  vibrate: 'Vibrate',
};

const THEME_SET = new Set<string>(THEME_OPTIONS.map((o) => o.id));
const ACCENT_SET = new Set<string>(ACCENT_OPTIONS.map((o) => o.id));
const LANG_SET = new Set<string>(LANG_OPTIONS.map((o) => o.id));
const ALARM_MODE_SET = new Set<string>(ALARM_MODE_OPTIONS.map((o) => o.id));
const PAGE_SET = new Set<string>(['root', 'appearance', 'alarms', 'network', 'privacy', 'about']);

const TOGGLE_KEYS = new Set<string>([
  'rideAuto',
  'batterySaver',
  'hapticsEnabled',
  'livePillEnabled',
  'includeUpcoming',
  'includeSuspended',
  'showLocalNames',
]);

// Minimal inline Material Symbols Rounded paths for dialog chrome so navigation
// controls stay sharp even if `m3Icon.ts` only registers navigation/section icons.
const CHROME_ICON = {
  back: '<svg class="msr" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="m7.825 13 4.9 4.9q.3.3.288.7t-.313.7q-.3.275-.7.288-.4.012-.7-.288l-6.6-6.6q-.15-.15-.213-.325Q4.425 12.2 4.425 12t.062-.375q.063-.175.213-.325l6.6-6.6q.275-.275.688-.275.412 0 .712.275.3.3.3.713 0 .412-.3.712L7.825 11H19q.425 0 .713.288Q20 11.575 20 12t-.287.713Q19.425 13 19 13H7.825Z"/></svg>',
  close:
    '<svg class="msr" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 13.4l-4.9 4.9q-.275.275-.7.275t-.7-.275q-.275-.275-.275-.7t.275-.7l4.9-4.9-4.9-4.9q-.275-.275-.275-.7t.275-.7q.275-.275.7-.275t.7.275l4.9 4.9 4.9-4.9q.275-.275.7-.275t.7.275q.275.275.275.7t-.275.7L13.4 12l4.9 4.9q.275.275.275.7t-.275.7q-.275.275-.7.275t-.7-.275L12 13.4Z"/></svg>',
  chevron:
    '<svg class="msr" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12.6 12 8.7 8.1q-.275-.275-.275-.7t.275-.7q.275-.275.7-.275t.7.275l4.6 4.6q.15.15.213.325.062.175.062.375t-.062.375q-.063.175-.213.325l-4.6 4.6q-.275.275-.7.275t-.7-.275q-.275-.275-.275-.7t.275-.7l3.9-3.9Z"/></svg>',
  check:
    '<svg class="msr" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m9.55 15.15 8.475-8.475q.3-.3.7-.3t.7.3q.3.3.3.713 0 .412-.3.712l-9.175 9.2q-.3.3-.7.3t-.7-.3L4.55 13.1q-.3-.3-.288-.713.013-.412.313-.712.3-.3.713-.3.412 0 .712.3l3.55 3.475Z"/></svg>',
} as const;

function labelOf<T extends string>(options: readonly OptionItem<T>[], id: T): string {
  return options.find((opt) => opt.id === id)?.label ?? id;
}

function getAccent(store: StoreData): AccentId {
  return store.accent ?? 'gold';
}

function appearanceSummary(store: StoreData): string {
  const parts = [labelOf(THEME_OPTIONS, store.theme), labelOf(ACCENT_OPTIONS, getAccent(store))];
  if (store.lang !== 'en') {
    parts.push(labelOf(LANG_OPTIONS, store.lang));
  }
  return parts.join(' · ');
}

function alarmsSummary(store: StoreData): string {
  const stopLabel = store.alarmLeadStops === 2 ? '2 stops' : '1 stop';
  const parts = [stopLabel, ALARM_SHORT_LABELS[store.alarmMode]];
  if (store.batterySaver) parts.push('Saver');
  return parts.join(' · ');
}

function networkSummary(store: StoreData): string {
  const parts: string[] = [];
  if (store.includeUpcoming) parts.push('Line 4');
  if (store.includeSuspended) parts.push('Monorail');
  if (store.showLocalNames) parts.push('Local names');
  return parts.length > 0 ? parts.join(' · ') : 'Live lines only';
}

function toggleRowHtml(
  key: ToggleKey,
  title: string,
  subtitle: string,
  checked: boolean,
): string {
  return `
    <button
      type="button"
      class="set-toggle-row${checked ? ' on' : ''}"
      role="switch"
      aria-checked="${checked ? 'true' : 'false'}"
      data-set-toggle="${key}"
      data-focus-key="toggle-${key}"
    >
      <span class="set-row-copy">
        <span class="set-row-title">${esc(title)}</span>
        <span class="set-row-sub">${esc(subtitle)}</span>
      </span>
      <span class="set-switch${checked ? ' on' : ''}" aria-hidden="true">
        <span class="set-switch-thumb"></span>
      </span>
    </button>
  `;
}

function rootPageHtml(store: StoreData): string {
  const rows: { page: Exclude<SettingsPage, 'root'>; icon: string; title: string; sub: string }[] = [
    {
      page: 'appearance',
      icon: 'palette',
      title: 'Appearance',
      sub: appearanceSummary(store),
    },
    {
      page: 'alarms',
      icon: 'notifications_active',
      title: 'Alarms & GPS',
      sub: alarmsSummary(store),
    },
    {
      page: 'network',
      icon: 'layers',
      title: 'Network',
      sub: networkSummary(store),
    },
    {
      page: 'privacy',
      icon: 'verified_user',
      title: 'Privacy & Data',
      sub: 'No cookies · On-device',
    },
    {
      page: 'about',
      icon: 'info',
      title: 'About',
      sub: 'Made in Mumbai by Lakshay Rohilla',
    },
  ];

  return `
    <div class="set-group" role="list">
      ${rows
        .map(
          (row) => `
        <button
          type="button"
          class="set-row"
          role="listitem"
          data-set-page="${row.page}"
          data-focus-key="page-${row.page}"
        >
          <span class="set-row-icon" aria-hidden="true">${msr(row.icon)}</span>
          <span class="set-row-copy">
            <span class="set-row-title">${esc(row.title)}</span>
            <span class="set-row-sub">${esc(row.sub)}</span>
          </span>
          <span class="set-row-end" aria-hidden="true">${CHROME_ICON.chevron}</span>
        </button>`,
        )
        .join('')}
    </div>
  `;
}

function appearancePageHtml(store: StoreData): string {
  const activeAccent = getAccent(store);

  return `
    <div class="set-group-label" id="setThemeLabel">Theme</div>
    <div class="set-seg-group" role="group" aria-labelledby="setThemeLabel">
      ${THEME_OPTIONS.map((opt) => {
        const active = store.theme === opt.id;
        return `
          <button
            type="button"
            class="set-seg${active ? ' on' : ''}"
            data-set-theme="${opt.id}"
            data-focus-key="theme-${opt.id}"
            aria-pressed="${active ? 'true' : 'false'}"
          >${esc(opt.label)}</button>`;
      }).join('')}
    </div>

    <div class="set-group-label" id="setAccentLabel">Accent color</div>
    <div class="set-swatch-grid" role="group" aria-labelledby="setAccentLabel">
      ${ACCENT_OPTIONS.map((opt) => {
        const active = activeAccent === opt.id;
        return `
          <button
            type="button"
            class="set-swatch${active ? ' on' : ''}"
            data-set-accent="${opt.id}"
            data-focus-key="accent-${opt.id}"
            aria-pressed="${active ? 'true' : 'false'}"
          >
            <span class="set-swatch-dot" style="background:${opt.hex}" aria-hidden="true">${active ? CHROME_ICON.check : ''}</span>
            <span class="set-swatch-name">${esc(opt.label)}</span>
          </button>`;
      }).join('')}
    </div>

    <div class="set-group-label" id="setLangLabel">Language</div>
    <div class="set-lang-group" role="group" aria-labelledby="setLangLabel">
      ${LANG_OPTIONS.map((opt) => {
        const active = store.lang === opt.id;
        return `
          <button
            type="button"
            class="set-lang-btn${active ? ' on' : ''}"
            data-set-lang="${opt.id}"
            data-focus-key="lang-${opt.id}"
            aria-pressed="${active ? 'true' : 'false'}"
          >${esc(opt.label)}</button>`;
      }).join('')}
    </div>
  `;
}

function alarmsPageHtml(store: StoreData): string {
  return `
    <div class="set-group-label" id="setLeadLabel">Early warning</div>
    <div class="set-seg-group" role="group" aria-labelledby="setLeadLabel">
      ${LEAD_OPTIONS.map((opt) => {
        const active = store.alarmLeadStops === opt.value;
        return `
          <button
            type="button"
            class="set-seg${active ? ' on' : ''}"
            data-set-lead="${opt.value}"
            data-focus-key="lead-${opt.value}"
            aria-pressed="${active ? 'true' : 'false'}"
          >${esc(opt.label)}</button>`;
      }).join('')}
    </div>

    <div class="set-group-label" id="setAlarmModeLabel">Sound mode</div>
    <div class="set-seg-group" role="group" aria-labelledby="setAlarmModeLabel">
      ${ALARM_MODE_OPTIONS.map((opt) => {
        const active = store.alarmMode === opt.id;
        return `
          <button
            type="button"
            class="set-seg${active ? ' on' : ''}"
            data-set-alarm-mode="${opt.id}"
            data-focus-key="alarm-mode-${opt.id}"
            aria-pressed="${active ? 'true' : 'false'}"
          >${esc(opt.label)}</button>`;
      }).join('')}
    </div>

    <div class="set-actions">
      <button
        type="button"
        class="set-btn-filled"
        data-set-action="test-alarm"
        data-focus-key="action-test-alarm"
      >
        ${msr('notifications_active')}
        <span>Test alarm</span>
      </button>
    </div>

    <div class="set-group">
      ${toggleRowHtml(
        'rideAuto',
        'Detect Local or Metro',
        'Switches for you when GPS shows you riding the other network. Never during a trip alarm.',
        store.rideAuto,
      )}
      ${toggleRowHtml(
        'batterySaver',
        'Battery saver GPS',
        'Reduces GPS polling rate when traveling on long straight stretches.',
        store.batterySaver,
      )}
      ${toggleRowHtml(
        'hapticsEnabled',
        'Touch haptics',
        'Soft micro-ticks on tabs, pills, buttons and trip events.',
        store.hapticsEnabled,
      )}
      ${toggleRowHtml(
        'livePillEnabled',
        'Live Pill (Dynamic Island)',
        'Status-bar live trip chip on Android 16+ (Oppo, Vivo, OnePlus, Samsung, Pixel). Falls back to Trip Card on older phones.',
        store.livePillEnabled,
      )}
    </div>
  `;
}

function networkPageHtml(store: StoreData): string {
  return `
    <div class="set-group">
      ${toggleRowHtml(
        'includeUpcoming',
        'Show upcoming lines (Line 4)',
        'Include Green Line 4 stations marked as upcoming before full service opens.',
        store.includeUpcoming,
      )}
      ${toggleRowHtml(
        'includeSuspended',
        'Include suspended (Monorail)',
        'Show Mumbai Monorail corridor and stations while service is suspended.',
        store.includeSuspended,
      )}
      ${toggleRowHtml(
        'showLocalNames',
        'Show Marathi/Hindi station names',
        'Display local script names alongside English station names.',
        store.showLocalNames,
      )}
    </div>
  `;
}

function privacyPageHtml(): string {
  return `
    <div class="set-shield-card">
      <div class="set-shield-head">
        <span class="set-row-icon" aria-hidden="true">${msr('verified_user')}</span>
        <div class="set-shield-title">No cookies · No ads · No account</div>
      </div>
      <p class="set-shield-copy">
        Your GPS position is used on this phone and never sent to us or anyone else. If you report
        a crowd or a delay, only the station or line and your report are sent, without your name.
        Satellite photos load from Esri, which sees the part of the map you open.
        <a href="${siteUrl('/privacy.html')}" target="_blank" rel="noopener noreferrer">Full privacy policy</a>.
        Your saved QR ticket stays in local IndexedDB on this device, and your preferences stay
        in localStorage.
      </p>
    </div>

    <div class="set-group set-storage-list">
      <div class="set-storage-item">
        <span class="set-storage-key">GPS coordinates</span>
        <span class="set-storage-val">Only on this phone</span>
      </div>
      <div class="set-storage-item">
        <span class="set-storage-key">Saved QR ticket</span>
        <span class="set-storage-val">Local IndexedDB</span>
      </div>
      <div class="set-storage-item">
        <span class="set-storage-key">Preferences &amp; pins</span>
        <span class="set-storage-val">localStorage (stn)</span>
      </div>
    </div>

    <div class="set-actions">
      <button
        type="button"
        class="set-btn-danger"
        data-set-action="clear-data"
        data-focus-key="action-clear-data"
      >Clear all local data</button>
    </div>
  `;
}

function aboutPageHtml(): string {
  return `
    <div class="set-about-hero">
      <div class="set-emblem" aria-hidden="true">STN.</div>
      <div class="set-app-name">STN. Mumbai</div>
      <div class="set-app-ver">v${version} · ${isNative ? 'Android' : 'Web'}</div>
      <div class="app-credit">${creditHtml}</div>
    </div>

    <div class="set-shield-card">
      <p class="set-about-note">
        100% free, zero ads, offline-first, built on official Google Material 3 &amp; @material/web.
        Made as an honest public utility for daily Mumbai Local and Metro commuters.
        Timetable &amp; map data: TracksideTransport / reclaim.city &amp; © OpenStreetMap contributors (ODbL 1.0).
      </p>
      <div class="set-meta-pills">
        <span class="set-meta-pill">100% free</span>
        <span class="set-meta-pill">Zero ads</span>
        <span class="set-meta-pill">Offline-first</span>
        <span class="set-meta-pill">Material 3</span>
      </div>
    </div>
  `;
}

/**
 * Mounts the Material 3 Expressive Settings subpage `<dialog>` with multi-view navigation
 * (`root` -> `appearance`, `alarms`, `network`, `privacy`, `about`).
 */
export function mountSettings(
  dialogEl: HTMLElement,
  callbacks: SettingsCallbacks,
): SettingsController {
  dialogEl.classList.add('settings-modal');
  dialogEl.setAttribute('aria-labelledby', 'settingsTitle');

  let currentStore: StoreData | null = null;
  let currentPage: SettingsPage = 'root';

  const close = (): void => closeDialogSafe(dialogEl);

  const onClose = (): void => {
    dialogEl.classList.remove('on');
  };

  const render = (focusKeyOverride?: string | null): void => {
    if (!currentStore) return;
    const focusKey = focusKeyOverride !== undefined ? focusKeyOverride : captureFocusKey(dialogEl);
    const isRoot = currentPage === 'root';
    const title = PAGE_TITLES[currentPage];

    let bodyHtml: string;
    switch (currentPage) {
      case 'appearance':
        bodyHtml = appearancePageHtml(currentStore);
        break;
      case 'alarms':
        bodyHtml = alarmsPageHtml(currentStore);
        break;
      case 'network':
        bodyHtml = networkPageHtml(currentStore);
        break;
      case 'privacy':
        bodyHtml = privacyPageHtml();
        break;
      case 'about':
        bodyHtml = aboutPageHtml();
        break;
      case 'root':
      default:
        bodyHtml = rootPageHtml(currentStore);
        break;
    }

    const headerHtml = isRoot
      ? `
        <h2 class="set-title" id="settingsTitle">${esc(title)}</h2>
        <button
          type="button"
          class="set-hdr-btn"
          data-set-action="close"
          data-focus-key="hdr-close"
          aria-label="Close"
        >
          ${CHROME_ICON.close}
          <span>Close</span>
        </button>
      `
      : `
        <button
          type="button"
          class="set-hdr-btn"
          data-set-action="back"
          data-focus-key="hdr-back"
          aria-label="Back to Settings"
        >
          ${CHROME_ICON.back}
          <span>Back</span>
        </button>
        <h2 class="set-title" id="settingsTitle">${esc(title)}</h2>
        <span class="set-hdr-spacer" aria-hidden="true"></span>
      `;

    morphHtml(
      dialogEl,
      `
      <div class="set-card">
        <div class="set-hdr">${headerHtml}</div>
        <div class="set-body" data-key="${currentPage}">${bodyHtml}</div>
      </div>
    `,
    );

    restoreFocusKey(dialogEl, focusKey);
  };

  const applyPatch = (patch: Partial<StoreData>): void => {
    if (!currentStore) return;
    currentStore = { ...currentStore, ...patch };
    callbacks.onPatch(patch);
    render();
  };

  /** Builds the first page ahead of time, so the first tap only has to show it. */
  const prepare = (store: StoreData): void => {
    if (isDialogOpen(dialogEl)) return;
    currentStore = store;
    currentPage = 'root';
    render(null);
  };

  const open = (store: StoreData, subpage: SettingsPage = 'root'): void => {
    currentStore = store;
    currentPage = PAGE_SET.has(subpage) ? subpage : 'root';
    render(null);
    openDialogSafe(dialogEl);
    restoreFocusKey(dialogEl, currentPage === 'root' ? 'hdr-close' : 'hdr-back');
  };

  const update = (store: StoreData): void => {
    currentStore = store;
    if (isDialogOpen(dialogEl)) {
      render();
    }
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    if (target === dialogEl) {
      close();
      return;
    }

    const actionEl = target.closest<HTMLElement>('[data-set-action]');
    if (actionEl) {
      const action = actionEl.dataset.setAction;
      if (action === 'close') {
        close();
      } else if (action === 'back') {
        const previousPage = currentPage;
        currentPage = 'root';
        render(previousPage !== 'root' ? `page-${previousPage}` : 'hdr-close');
      } else if (action === 'test-alarm') {
        callbacks.onTestAlarm();
      } else if (action === 'clear-data') {
        const confirmed =
          typeof window === 'undefined' ||
          typeof window.confirm !== 'function' ||
          window.confirm(
            'Clear all local settings, saved pins, active trip, and offline QR ticket from this device?',
          );
        if (confirmed) {
          callbacks.onClearData();
        }
      }
      return;
    }

    const pageEl = target.closest<HTMLElement>('[data-set-page]');
    if (pageEl) {
      const next = pageEl.dataset.setPage;
      if (next && PAGE_SET.has(next)) {
        currentPage = next as SettingsPage;
        render('hdr-back');
      }
      return;
    }

    if (!currentStore) return;

    const themeEl = target.closest<HTMLElement>('[data-set-theme]');
    if (themeEl) {
      const theme = themeEl.dataset.setTheme;
      if (theme && THEME_SET.has(theme)) {
        applyPatch({ theme: theme as ThemeMode });
      }
      return;
    }

    const accentEl = target.closest<HTMLElement>('[data-set-accent]');
    if (accentEl) {
      const accent = accentEl.dataset.setAccent;
      if (accent && ACCENT_SET.has(accent)) {
        applyPatch({ accent: accent as AccentId });
      }
      return;
    }

    const langEl = target.closest<HTMLElement>('[data-set-lang]');
    if (langEl) {
      const lang = langEl.dataset.setLang;
      if (lang && LANG_SET.has(lang)) {
        applyPatch({ lang: lang as UiLang });
      }
      return;
    }

    const leadEl = target.closest<HTMLElement>('[data-set-lead]');
    if (leadEl) {
      const lead = leadEl.dataset.setLead === '2' ? 2 : 1;
      applyPatch({ alarmLeadStops: lead });
      return;
    }

    const modeEl = target.closest<HTMLElement>('[data-set-alarm-mode]');
    if (modeEl) {
      const mode = modeEl.dataset.setAlarmMode;
      if (mode && ALARM_MODE_SET.has(mode)) {
        applyPatch({ alarmMode: mode as AlarmMode });
      }
      return;
    }

    const toggleEl = target.closest<HTMLElement>('[data-set-toggle]');
    if (toggleEl) {
      const key = toggleEl.dataset.setToggle;
      if (key && TOGGLE_KEYS.has(key)) {
        const toggleKey = key as ToggleKey;
        applyPatch({ [toggleKey]: !currentStore[toggleKey] } as Partial<StoreData>);
      }
    }
  };

  const onCancel = (ev: Event): void => {
    ev.preventDefault();
    close();
  };

  const onKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && isDialogOpen(dialogEl)) {
      ev.preventDefault();
      close();
    }
  };

  dialogEl.addEventListener('click', onClick);
  dialogEl.addEventListener('cancel', onCancel);
  dialogEl.addEventListener('close', onClose);
  dialogEl.addEventListener('keydown', onKeydown);

  return {
    prepare,
    open,
    update,
    close,
    isOpen: () => isDialogOpen(dialogEl),
    destroy: () => {
      dialogEl.removeEventListener('click', onClick);
      dialogEl.removeEventListener('cancel', onCancel);
      dialogEl.removeEventListener('close', onClose);
      dialogEl.removeEventListener('keydown', onKeydown);
      close();
      dialogEl.innerHTML = '';
      currentStore = null;
    },
  };
}
