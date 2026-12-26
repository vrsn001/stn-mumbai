import { gnssAvailable } from '../core/gnss';
import { t, type UiLang } from '../core/i18n';
import type { NetworkChoice } from '../core/store';
import { creditHtml, closeDialogSafe, esc, morphHtml, openDialogSafe } from './dom';
import { msr } from './m3Icon';

export type DrawerItem =
  | 'nearby'
  | 'tips'
  | 'coach'
  | 'ticket'
  | 'help'
  | 'tools'
  | 'satellites'
  | 'theme'
  | 'settings'
  | 'about';

interface DrawerState {
  dark: boolean;
  lang?: UiLang;
  networks?: NetworkChoice | 'bus';
}

export interface DrawerController {
  /** Builds the menu ahead of time, so the first tap only has to show it. */
  prepare: (state: DrawerState) => void;
  open: (state: DrawerState) => void;
  close: () => void;
}

interface Row {
  id: DrawerItem;
  icon: string;
  label: string;
}

function groups(dark: boolean, lang: UiLang): { title: string; rows: Row[] }[] {
  const s = t(lang);
  return [
    {
      title: 'Travel',
      rows: [
        { id: 'nearby', icon: 'location_on', label: s.nearby },
        { id: 'tips', icon: 'alt_route', label: s.travelTips },
        { id: 'coach', icon: 'train', label: s.coachGuide },
        { id: 'ticket', icon: 'confirmation_number', label: s.ticket },
      ],
    },
    { title: 'Safety', rows: [{ id: 'help', icon: 'verified_user', label: s.helplines }] },
    {
      title: 'App',
      rows: [
        { id: 'tools', icon: 'notifications_active', label: s.tripTools },
        // Browsers cannot see satellites.
        ...(gnssAvailable ? [{ id: 'satellites', icon: 'satellite', label: 'Satellites' } as const] : []),
        dark
          ? { id: 'theme', icon: 'light_mode', label: lang === 'en' ? 'Light theme' : s.day }
          : { id: 'theme', icon: 'dark_mode', label: lang === 'en' ? 'Dark theme' : s.night },
        { id: 'settings', icon: 'settings', label: 'Settings' },
        { id: 'about', icon: 'info', label: 'About' },
      ],
    },
  ];
}

/** Mounts the Material 3 navigation drawer: everything that is not one of the four main tabs. */
export function mountDrawer(
  dialogEl: HTMLElement,
  onSelect: (item: DrawerItem) => void,
  onNetworks?: (choice: NetworkChoice | 'bus') => void,
): DrawerController {
  dialogEl.classList.add('drawer');
  dialogEl.setAttribute('aria-label', 'Menu');

  const close = (): void => closeDialogSafe(dialogEl);

  dialogEl.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement;
    const choice = target.closest<HTMLElement>('[data-networks]');
    if (choice) {
      // Bus is a page of its own. The others stay open, so the change is easy to undo.
      if (choice.dataset.networks === 'bus') close();
      for (const btn of dialogEl.querySelectorAll('[data-networks]')) {
        btn.setAttribute('aria-pressed', String(btn === choice));
      }
      onNetworks?.(choice.dataset.networks as NetworkChoice | 'bus');
      return;
    }
    const item = target.closest<HTMLElement>('[data-drawer]')?.dataset.drawer as DrawerItem | undefined;
    if (item) {
      close();
      // Let the menu start leaving before the next screen does its work.
      requestAnimationFrame(() => onSelect(item));
    } else if (target === dialogEl) {
      close();
    }
  });
  dialogEl.addEventListener('close', () => dialogEl.classList.remove('on'));

  const prepare = ({ dark, lang = 'en', networks = 'both' }: DrawerState): void => {
      const s = t(lang);
      const choices: [NetworkChoice | 'bus', string][] = [
        ['metro', s.metro],
        ['local', s.local],
        ['bus', s.bus],
        ['both', s.both],
      ];
      morphHtml(
        dialogEl,
        `<nav class="drawer-card" aria-label="Menu">
          <div class="drawer-hd">STN<span class="brand-dot">.</span> Mumbai</div>
          <div class="drawer-title" id="drawer-networks">${esc(s.travelBy)}</div>
          <div class="drawer-seg" role="group" aria-labelledby="drawer-networks">
            ${choices
              .map(
                ([id, label]) =>
                  `<button type="button" data-networks="${id}" aria-pressed="${id === networks}">${esc(label)}</button>`,
              )
              .join('')}
          </div>
          ${groups(dark, lang)
            .map(
              (g) => `<div class="drawer-group">
                <div class="drawer-title">${esc(g.title)}</div>
                ${g.rows
                  .map(
                    (r) =>
                      `<button type="button" class="drawer-row" data-drawer="${r.id}">${msr(r.icon)}<span>${esc(r.label)}</span></button>`,
                  )
                  .join('')}
              </div>`,
            )
            .join('')}
          <footer class="app-credit">${creditHtml}</footer>
        </nav>`,
      );
  };

  return {
    prepare,
    open: (state) => {
      prepare(state);
      openDialogSafe(dialogEl);
    },
    close,
  };
}
