import { esc, haptic } from './dom';

export interface TabItem {
  id: string;
  label: string;
  /** Inner HTML of the panel. */
  body: string;
}

/**
 * Material 3 secondary tabs with their panels. Every panel stays in the DOM and only the
 * active one shows, so switching is instant and keeps what is inside. Wire up with `bindTabs`.
 */
export function tabsHtml(group: string, items: TabItem[], active: string): string {
  const current = items.some((i) => i.id === active) ? active : items[0]?.id;
  const strip = items
    .map((i) => {
      const on = i.id === current;
      return `<button type="button" role="tab" id="tab-${esc(group)}-${esc(i.id)}" aria-controls="panel-${esc(group)}-${esc(i.id)}" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-tab-group="${esc(group)}" data-tab-id="${esc(i.id)}">${esc(i.label)}</button>`;
    })
    .join('');
  const panels = items
    .map(
      (i) =>
        `<div role="tabpanel" class="tab-panel" id="panel-${esc(group)}-${esc(i.id)}" aria-labelledby="tab-${esc(group)}-${esc(i.id)}"${i.id === current ? '' : ' hidden'}>${i.body}</div>`,
    )
    .join('');
  return `<div class="tab-strip" role="tablist">${strip}</div>${panels}`;
}

/** Shows one tab of a group already rendered inside `root`. */
export function selectTab(root: HTMLElement, group: string, id: string): void {
  for (const btn of root.querySelectorAll<HTMLElement>('[data-tab-id]')) {
    if (btn.dataset.tabGroup !== group) continue;
    const on = btn.dataset.tabId === id;
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
    const panel = root.querySelector<HTMLElement>(`#${btn.getAttribute('aria-controls')}`);
    if (panel) panel.hidden = !on;
  }
}

/** Handles taps and arrow keys for every tab group inside `root`. Returns an unbind function. */
export function bindTabs(root: HTMLElement, onChange?: (group: string, id: string) => void): () => void {
  const activate = (btn: HTMLElement): void => {
    const { tabGroup, tabId } = btn.dataset;
    if (!tabGroup || !tabId) return;
    if (btn.getAttribute('aria-selected') !== 'true') haptic(8);
    selectTab(root, tabGroup, tabId);
    onChange?.(tabGroup, tabId);
  };
  const onClick = (ev: Event): void => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-tab-id]');
    if (btn) activate(btn);
  };
  const onKey = (ev: KeyboardEvent): void => {
    const step = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-tab-id]');
    if (!step || !btn?.parentElement) return;
    ev.preventDefault();
    const all = [...btn.parentElement.querySelectorAll<HTMLElement>('[data-tab-id]')];
    const next = all[(all.indexOf(btn) + step + all.length) % all.length];
    activate(next);
    next.focus();
  };
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKey);
  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKey);
  };
}
