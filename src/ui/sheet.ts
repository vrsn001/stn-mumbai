import type { Station } from '../data/types';
import {
  coachCard,
  lineTimetable,
  localLabel,
  platformExitGuide,
  shortLoopTrap,
  stationGuide,
  stepFreeNote,
} from '../core/everyday';
import { MY_GATE_MAX, changeGateNote, myGate, setMyGate, stationGates } from '../core/gates';
import { floodAtStation } from '../core/floodRisk';
import { lumContrast } from '../core/geo';
import { loadStationPhotos, stationPhoto } from '../core/stationPhotos';
import type { LocateOptions } from '../core/locate';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';
import type { TrackerState, TravelDir } from '../core/tracker';
import {
  formatPingAge,
  getLivePings,
  reportVehiclePing,
  syncVehiclePings,
  type PingMode,
  type PingService,
} from '../core/livePings';
import {
  crowdLabel,
  formatCrowdAge,
  getStationCrowd,
  reportStationCrowd,
  syncStationCrowd,
  type CrowdLevel,
} from '../core/stationCrowd';
import { missedAndNext } from '../core/timetable';
import { isRailTimetableLoaded, loadRailTimetable } from '../core/railTimetable';
import { formatHHMM12 } from '../core/time';
import { requestNotificationPermission } from './alarmOverlay';
import { iconClose } from './icons';
import { bindTabs, selectTab, tabsHtml } from './tabs';
import {
  closeDialogSafe,
  esc,
  haptic,
  isDialogOpen,
  lineChipsHtml,
  openDialogSafe,
  plainLabel,
  shortLineName,
  stationPrimaryLine,
  verifyBadgeLabel,
} from './dom';

export interface SheetOpenContext {
  preferredLineId?: string | null;
  locateOpts?: LocateOptions;
  homeId?: string | null;
  workId?: string | null;
  pinned?: boolean;
  showLocalNames?: boolean;
  gpsFix?: TrackerState['fix'];
  gpsMode?: TrackerState['mode'];
}

export interface SheetCallbacks {
  onSetHere: (stationId: string, lineId: string, dir: TravelDir) => void;
  onAlarmHere: (stationId: string) => void;
  onRouteFrom: (stationId: string) => void;
  onRouteTo: (stationId: string) => void;
  onSetHome: (stationId: string) => void;
  onSetWork: (stationId: string) => void;
  onPin?: (stationId: string) => void;
  onOpenMaps?: (station: Station, mapsUrl: string) => void;
  onCopyReport?: (reportText: string, copied: boolean) => void;
  onToast?: (msg: string) => void;
}

export interface SheetController {
  open: (stationId: string, ctx?: SheetOpenContext) => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

function getCandidateLines(
  idx: NetworkIndex,
  stationId: string,
  opts?: LocateOptions,
): IndexedLine[] {
  const lineIds = idx.byStation.get(stationId) ?? [];
  const all = lineIds
    .map((id) => idx.lineMap.get(id))
    .filter((line): line is IndexedLine => line !== undefined);
  const enabled = all.filter((line) => isLineEnabled(line, opts));
  return enabled.length > 0 ? enabled : all;
}

function buildMapsUrl(station: Station): string {
  const coords = `${station.lat},${station.lng}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords)}&travelmode=walking`;
}

function buildFixReport(station: Station, ctx: SheetOpenContext): string {
  const fixPart =
    ctx.gpsFix && ctx.gpsMode === 'gps'
      ? `${ctx.gpsFix.lat.toFixed(5)}, ${ctx.gpsFix.lng.toFixed(5)} (my GPS)`
      : '____';
  return `STN. location fix: "${station.name}" (${station.id}) is listed at ${station.lat}, ${station.lng} [${station.verified}]. Correct position: ${fixPart}`;
}

/**
 * Mounts the station action sheet `<dialog>` with inline 3-way "I'm here" direction and line selection.
 */
export function mountSheet(
  dialogEl: HTMLElement,
  idx: NetworkIndex,
  callbacks: SheetCallbacks,
): SheetController {
  dialogEl.classList.add('sheet');
  dialogEl.setAttribute('aria-labelledby', 'sheetStationName');
  const goHtml = `
      <div class="dir-grid" id="sheetDirGrid" role="group" aria-label="Choose line and travel direction" hidden></div>
      <div class="g">
        <button type="button" class="inv" data-sheet-action="to">Route to</button>
        <button type="button" data-sheet-action="from">Route from</button>
        <button type="button" data-sheet-action="alarm">Alarm here</button>
        <button type="button" data-sheet-action="here" aria-expanded="false" aria-controls="sheetDirGrid">I'm here</button>
      </div>
      <div class="sheet-next" aria-label="Next trains"></div>`;
  const crowdHtml = `
      <div class="sheet-crowd" aria-label="Live station crowd">
        <div class="crowd-head">
          <span class="lab">Platform crowd</span>
          <span class="crowd-status">Tap to report · clears in 30m</span>
        </div>
        <div class="crowd-row" role="group" aria-label="Report platform crowd level">
          <button type="button" class="crowd-chip" data-crowd-level="light" aria-pressed="false">Light</button>
          <button type="button" class="crowd-chip" data-crowd-level="packed" aria-pressed="false">Packed</button>
          <button type="button" class="crowd-chip" data-crowd-level="crowded" aria-pressed="false">Crowded</button>
        </div>
      </div>`;
  const saveHtml = `
      <div class="g">
        <button type="button" data-sheet-action="home">Set home</button>
        <button type="button" data-sheet-action="work">Set work</button>
        <button type="button" data-sheet-action="pin">Pin</button>
        <button type="button" data-sheet-action="maps">Walk in maps</button>
        <button type="button" data-sheet-action="report" class="span-all">Copy fix report</button>
      </div>`;
  dialogEl.innerHTML = `
    <div class="p">
      <div class="hd">
        <button type="button" class="sheet-close" data-sheet-action="close" aria-label="Close">${iconClose(18)}</button>
        <div class="lab sheet-sub"></div>
        <div class="big" id="sheetStationName"></div>
        <div class="lines sheet-lines" style="margin-top:8px"></div>
        <button type="button" class="sheet-thumb" data-sheet-action="photo" aria-label="See the station photo" hidden><img alt="" decoding="async"></button>
      </div>
      <div class="sheet-chips" hidden></div>
      ${tabsHtml(
        'station',
        [
          { id: 'go', label: 'Go', body: goHtml },
          { id: 'exits', label: 'Exits', body: '<div class="sheet-guide sheet-exits"></div>' },
          { id: 'crowd', label: 'Crowd', body: crowdHtml },
          { id: 'info', label: 'Info', body: '<div class="sheet-guide sheet-info"></div>' },
          { id: 'save', label: 'Save', body: saveHtml },
        ],
        'go',
      )}
    </div>
  `;
  const unbindTabs = bindTabs(dialogEl);

  const hdEl = dialogEl.querySelector<HTMLElement>('.hd')!;
  const subEl = dialogEl.querySelector<HTMLElement>('.sheet-sub')!;
  const nameEl = dialogEl.querySelector<HTMLElement>('.hd .big')!;
  const linesEl = dialogEl.querySelector<HTMLElement>('.sheet-lines')!;
  const guideEl = dialogEl.querySelector<HTMLElement>('.sheet-info')!;
  const exitsEl = dialogEl.querySelector<HTMLElement>('.sheet-exits')!;
  const crowdStatusEl = dialogEl.querySelector<HTMLElement>('.crowd-status')!;
  const crowdRowEl = dialogEl.querySelector<HTMLElement>('.crowd-row')!;
  const crowdButtons = Array.from(dialogEl.querySelectorAll<HTMLButtonElement>('[data-crowd-level]'));
  const pinBtn = dialogEl.querySelector<HTMLButtonElement>('[data-sheet-action="pin"]')!;
  const hereBtn = dialogEl.querySelector<HTMLButtonElement>('[data-sheet-action="here"]')!;
  const dirGridEl = dialogEl.querySelector<HTMLElement>('.dir-grid')!;
  const thumbEl = dialogEl.querySelector<HTMLButtonElement>('.sheet-thumb')!;
  const thumbImg = thumbEl.querySelector('img')!;
  const chipsEl = dialogEl.querySelector<HTMLElement>('.sheet-chips')!;
  const nextTrainsEl = dialogEl.querySelector<HTMLElement>('.sheet-next')!;
  const cardEl = dialogEl.querySelector<HTMLElement>('.p')!;
  const homeBtn = dialogEl.querySelector<HTMLButtonElement>('[data-sheet-action="home"]')!;
  const workBtn = dialogEl.querySelector<HTMLButtonElement>('[data-sheet-action="work"]')!;

  let currentStationId: string | null = null;
  let currentCtx: SheetOpenContext = {};
  let candidateLines: IndexedLine[] = [];
  let selectedLineId: string | null = null;

  const renderCrowd = (stationId: string | null): void => {
    if (!stationId) return;
    const entry = getStationCrowd(stationId);
    if (entry) {
      const noun = entry.count === 1 ? 'report' : 'reports';
      crowdStatusEl.textContent = `${crowdLabel(entry.level)} · ${entry.count} ${noun} · ${formatCrowdAge(entry.updatedAt)}`;
    } else {
      crowdStatusEl.textContent = 'No reports yet · clears in 30m';
    }
    for (const btn of crowdButtons) {
      const level = btn.getAttribute('data-crowd-level');
      btn.setAttribute('aria-pressed', String(entry?.level === level));
    }
  };

  const onCrowdClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('[data-crowd-level]');
    if (!btn || !currentStationId) return;
    const rawLevel = btn.getAttribute('data-crowd-level');
    if (rawLevel !== 'light' && rawLevel !== 'packed' && rawLevel !== 'crowded') return;
    const level: CrowdLevel = rawLevel;
    const stationId = currentStationId;
    haptic(10);
    reportStationCrowd(stationId, level, Date.now(), () => {
      if (currentStationId === stationId) renderCrowd(stationId);
    });
    renderCrowd(stationId);
    const stationName = idx.stationMap.get(stationId)?.name ?? 'station';
    callbacks.onToast?.(`Marked ${stationName} as ${crowdLabel(level)}`);
  };

  const renderNextTrains = (stationId: string, line: IndexedLine | null): void => {
    if (!line) {
      nextTrainsEl.innerHTML = '';
      nextTrainsEl.hidden = true;
      return;
    }

    const stIdx = line.stations.indexOf(stationId);
    const dirs: Array<1 | -1> = [];
    if (stIdx >= 0 && stIdx < line.stations.length - 1) dirs.push(1);
    if (stIdx > 0) dirs.push(-1);

    if (dirs.length === 0) {
      nextTrainsEl.innerHTML = '';
      nextTrainsEl.hidden = true;
      return;
    }

    const mode: PingMode = line.kind === 'metro' ? 'metro' : 'rail';
    const nowMs = Date.now();
    const rows = dirs.map((dir) => {
      const terminusId = dir === 1 ? line.stations[line.stations.length - 1] : line.stations[0];
      const towards = idx.stationMap.get(terminusId)?.name ?? '';
      const arrow = dir === 1 ? '→' : '←';
      const res = missedAndNext(idx, stationId, line.id, dir, nowMs);
      const pings = getLivePings(mode, line.id, dir, nowMs);
      const isExact = res.upcoming[0]?.source === 'gtfs' || res.missed?.source === 'gtfs';
      const badgeHtml =
        pings.length > 0
          ? `<span class="sn-badge is-live">${pings.length} ${pings.length === 1 ? 'rider' : 'riders'} · ${esc(formatPingAge(pings[0].updatedAt, nowMs))}</span>`
          : isExact
            ? '<span class="sn-badge is-exact">Exact TT</span>'
            : '<span class="sn-badge is-sched">Sched.</span>';

      let bodyHtml = '';
      if (res.status === 'suspended') {
        bodyHtml = '<div class="sn-note">Service temporarily suspended</div>';
      } else if (res.status === 'upcoming') {
        bodyHtml = '<div class="sn-note">Opening soon</div>';
      } else {
        const missedMinAgo = res.missed ? (nowMs - res.missed.departsAtMs) / 60_000 : -1;
        const missedHtml =
          res.missed && missedMinAgo >= 0 && missedMinAgo <= 5
            ? `<span class="sn-missed">Missed ${esc(res.missed.clock)}</span>`
            : '';
        const upcomingHtml = res.upcoming
          .slice(0, 3)
          .map((d) => {
            const eta = d.etaMin <= 0 ? 'Now' : `In ${d.etaMin}m`;
            const svcLabel = d.service === 'fast' ? 'Fast' : d.service === 'slow' ? 'Slow' : 'Metro';
            const acChip = d.isAc ? ' <span class="sn-ac">AC</span>' : '';
            const noChip = d.trainNo ? ` <span class="sn-no">#${esc(d.trainNo)}</span>` : '';
            return `<span class="sn-dep"><b>${esc(d.clock)}</b> <span class="sn-eta">${esc(eta)}</span> <span class="sn-svc sn-svc-${esc(d.service)}">${svcLabel}</span>${acChip}${noChip}</span>`;
          })
          .join('');
        const depsHtml =
          upcomingHtml ||
          (res.status === 'ended'
            ? '<span class="sn-note">No more trains today</span>'
            : `<span class="sn-note">${esc(res.note)}</span>`);
        const firstSvc: PingService = res.upcoming[0]?.service ?? (mode === 'metro' ? 'metro' : 'slow');
        const pingBtnHtml =
          res.status === 'live'
            ? `<button type="button" class="sn-ping" data-ping-line="${esc(line.id)}" data-ping-dir="${dir}" data-ping-mode="${mode}" data-ping-service="${esc(firstSvc)}">I'm on this train</button>`
            : '';
        bodyHtml = `<div class="sn-deps">${missedHtml}${depsHtml}</div>${pingBtnHtml}`;
      }

      return `<div class="sn-row">
        <div class="sn-head"><span class="sn-dir">${arrow} ${esc(towards)}</span>${badgeHtml}</div>
        ${bodyHtml}
      </div>`;
    });

    nextTrainsEl.hidden = false;
    nextTrainsEl.innerHTML = rows.join('');
  };

  const syncNextTrainsFor = (stationId: string, line: IndexedLine | null): void => {
    if (!line) return;
    if (line.kind === 'rail' && !isRailTimetableLoaded()) {
      void loadRailTimetable().then((ok) => {
        if (ok && currentStationId === stationId && isDialogOpen(dialogEl)) {
          const active =
            candidateLines.find((candidate) => candidate.id === selectedLineId) ?? line;
          renderNextTrains(stationId, active);
        }
      });
    }
    const mode: PingMode = line.kind === 'metro' ? 'metro' : 'rail';
    const lineId = line.id;
    void syncVehiclePings(mode, lineId).then(() => {
      if (currentStationId === stationId && isDialogOpen(dialogEl)) {
        const active =
          candidateLines.find((candidate) => candidate.id === selectedLineId) ?? line;
        if (active.id === lineId) renderNextTrains(stationId, active);
      }
    });
  };

  const onNextTrainsClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('[data-ping-line]');
    if (!btn || !currentStationId) return;
    const lineId = btn.getAttribute('data-ping-line');
    const rawDir = Number(btn.getAttribute('data-ping-dir'));
    const rawMode = btn.getAttribute('data-ping-mode');
    const rawService = btn.getAttribute('data-ping-service');
    if (!lineId || (rawMode !== 'rail' && rawMode !== 'metro')) return;
    const dir: -1 | 1 = rawDir === -1 ? -1 : 1;
    const mode: PingMode = rawMode;
    const service: PingService | undefined =
      rawService === 'fast' || rawService === 'slow' || rawService === 'metro'
        ? rawService
        : undefined;
    const stationId = currentStationId;
    const station = idx.stationMap.get(stationId);
    const activeLine = candidateLines.find((line) => line.id === lineId) ?? idx.lineMap.get(lineId) ?? null;

    haptic(10);
    reportVehiclePing(
      {
        mode,
        refId: lineId,
        dir,
        service,
        stationId,
        stopName: station?.name,
      },
      Date.now(),
      () => {
        if (currentStationId === stationId && isDialogOpen(dialogEl)) {
          const cur =
            candidateLines.find((line) => line.id === selectedLineId) ?? activeLine;
          renderNextTrains(stationId, cur);
        }
      },
    );
    renderNextTrains(stationId, activeLine);
    callbacks.onToast?.('Shared live! Thanks, Mumbai.');
  };

  const focusDirGrid = (mode: 'first' | 'line' | null, lineId?: string | null): void => {
    if (mode === 'first') {
      dirGridEl.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    } else if (mode === 'line') {
      const target = Array.from(
        dirGridEl.querySelectorAll<HTMLButtonElement>('[data-select-line]'),
      ).find((btn) => btn.dataset.selectLine === lineId);
      target?.focus({ preventScroll: true });
    }
  };

  const renderDirGrid = (focusMode: 'first' | 'line' | null = null, focusLineId?: string | null): void => {
    if (!currentStationId) return;
    const activeLine =
      candidateLines.find((line) => line.id === selectedLineId) ?? candidateLines[0] ?? null;
    if (!activeLine) {
      dirGridEl.hidden = true;
      dirGridEl.innerHTML = '';
      hereBtn.setAttribute('aria-expanded', 'false');
      return;
    }

    selectedLineId = activeLine.id;
    const stIdx = activeLine.stations.indexOf(currentStationId);
    const startName = idx.stationMap.get(activeLine.stations[0])?.name ?? '';
    const endName =
      idx.stationMap.get(activeLine.stations[activeLine.stations.length - 1])?.name ?? '';

    const lineSelectorHtml =
      candidateLines.length > 1
        ? `<div class="dir-lines" style="grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;border-bottom:var(--b2);align-items:center">
            <span class="lab" style="margin-right:4px">Line</span>
            ${candidateLines
              .map((line) => {
                const isSelected = line.id === activeLine.id;
                const style = isSelected
                  ? `background:${esc(line.color)};color:${lumContrast(line.color)};border:var(--b2)`
                  : 'border:var(--b2)';
                return `<button type="button" data-select-line="${esc(line.id)}" aria-pressed="${isSelected}" style="min-height:46px;padding:6px 10px;${style}">${esc(line.code)} · ${esc(shortLineName(line.name))}</button>`;
              })
              .join('')}
          </div>`
        : '';

    const dirButtons: string[] = ['<button type="button" data-dir="0">Pin static</button>'];
    if (stIdx >= 0 && stIdx < activeLine.stations.length - 1 && endName) {
      dirButtons.push(
        `<button type="button" data-dir="1">→ Towards ${esc(endName)}</button>`,
      );
    }
    if (stIdx > 0 && startName) {
      dirButtons.push(
        `<button type="button" data-dir="-1">← Towards ${esc(startName)}</button>`,
      );
    }

    dirGridEl.innerHTML = lineSelectorHtml + dirButtons.join('');
    dirGridEl.hidden = false;
    hereBtn.setAttribute('aria-expanded', 'true');
    focusDirGrid(focusMode, focusLineId);
  };

  const close = (): void => {
    dirGridEl.hidden = true;
    dirGridEl.innerHTML = '';
    hereBtn.setAttribute('aria-expanded', 'false');
    closeDialogSafe(dialogEl);
  };

  const photoHtml = (p: NonNullable<ReturnType<typeof stationPhoto>>, name: string): string =>
    `<figure class="sheet-photo"><img src="${esc(p.src)}" alt="${esc(name)} station" decoding="async"><figcaption>Photo: <a href="${esc(p.page)}" target="_blank" rel="noopener noreferrer">${esc(p.author)}</a>, ${p.licenceUrl ? `<a href="${esc(p.licenceUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.licence)}</a>` : esc(p.licence)}, cropped</figcaption></figure>`;

  /** The list of photos is loaded once; the first station opened gets its picture a moment later. */
  const showPhoto = (stationId: string): void => {
    const photo = stationPhoto(stationId);
    thumbEl.hidden = !photo;
    hdEl.classList.toggle('has-photo', Boolean(photo));
    if (photo) {
      if (!thumbImg.src.endsWith(photo.src)) thumbImg.src = photo.src;
      return;
    }
    void loadStationPhotos().then((fresh) => {
      const late = fresh && currentStationId === stationId && isDialogOpen(dialogEl) ? stationPhoto(stationId) : null;
      if (!late) return;
      showPhoto(stationId);
      guideEl.insertAdjacentHTML('afterbegin', photoHtml(late, idx.stationMap.get(stationId)?.name ?? ''));
    });
  };
  // A photo that cannot load leaves no broken picture behind.
  thumbImg.addEventListener('error', () => {
    thumbEl.hidden = true;
    hdEl.classList.remove('has-photo');
  });

  const open = (stationId: string, ctx: SheetOpenContext = {}): void => {
    const station = idx.stationMap.get(stationId);
    if (!station) return;

    currentStationId = stationId;
    currentCtx = ctx;
    candidateLines = getCandidateLines(idx, stationId, ctx.locateOpts);
    const primaryLine = stationPrimaryLine(
      idx,
      stationId,
      ctx.preferredLineId,
      ctx.locateOpts,
    );
    selectedLineId = primaryLine?.id ?? candidateLines[0]?.id ?? null;

    hdEl.style.setProperty('--lc', primaryLine ? primaryLine.color : 'var(--ink)');
    nameEl.textContent = station.name;
    linesEl.innerHTML = lineChipsHtml(idx, stationId);

    const uniqueLineTitles: string[] = [];
    for (const lineId of idx.byStation.get(stationId) ?? []) {
      const line = idx.lineMap.get(lineId);
      if (!line) continue;
      const title = shortLineName(line.name);
      if (!uniqueLineTitles.includes(title)) uniqueLineTitles.push(title);
    }
    const badge = verifyBadgeLabel(station.verified);
    subEl.textContent =
      uniqueLineTitles.length > 0 ? `${uniqueLineTitles.join(' · ')} · ${badge}` : badge;

    homeBtn.setAttribute('aria-pressed', String(ctx.homeId === stationId));
    workBtn.setAttribute('aria-pressed', String(ctx.workId === stationId));
    pinBtn.textContent = ctx.pinned ? 'Unpin' : 'Pin';
    pinBtn.setAttribute('aria-pressed', String(Boolean(ctx.pinned)));

    const flood = floodAtStation(stationId);
    const named = stationGates(stationId).filter((g) => g.near && !g.closed);
    chipsEl.innerHTML = [
      flood ? `<span class="sheet-chip is-flood">${flood.level === 'high' ? 'High waterlogging' : 'Waterlogging'} risk · ${esc(flood.spot.name)}</span>` : '',
      ...named.slice(0, 3).map((g) => `<button type="button" class="sheet-chip" data-sheet-action="exits"><b>${esc(g.no)}</b>${esc(g.near)}</button>`),
      named.length > 3 ? `<button type="button" class="sheet-chip" data-sheet-action="exits">All ${named.length} exits</button>` : '',
    ].join('');
    chipsEl.hidden = !flood && named.length === 0;
    showPhoto(stationId);

    const guideBits: string[] = [];
    const local = ctx.showLocalNames ? localLabel(stationId) : null;
    if (local) guideBits.push(`<div class="local-name">${esc(local)}</div>`);
    const trap = shortLoopTrap(stationId);
    if (trap) guideBits.push(`<div><span class="lab">Watch the board</span>${esc(trap)}</div>`);
    const exitGuide = platformExitGuide(stationId);
    const guide = stationGuide(stationId);
    if (guide && guide !== exitGuide) guideBits.push(`<div>${esc(guide)}</div>`);
    if (primaryLine) {
      const tt = lineTimetable(primaryLine.id);
      if (tt && tt.firstTrain !== '—') {
        const firstLabel = formatHHMM12(tt.firstTrain);
        const lastLabel = tt.lastTrain === '—' ? '—' : formatHHMM12(tt.lastTrain);
        guideBits.push(
          `<div><span class="lab">Typical hours (${esc(primaryLine.code)})</span>First ~${esc(firstLabel)} · Last ~${esc(lastLabel)} · Peak ${esc(tt.peakEveryMin)} · Off-peak ${esc(tt.offPeakEveryMin)}</div>`,
        );
      }
    }
    const railLine = candidateLines.find((line) => line.kind === 'rail') ?? null;
    if (railLine) {
      const cityEnd = idx.stationMap.get(railLine.stations[0])?.name ?? 'the city end';
      const coach = coachCard(railLine, 0, cityEnd);
      guideBits.push(
        `<details class="info-fold"><summary><span class="info-answer">Coach positions</span></summary><div class="info-body"><span class="lab">${esc(plainLabel(coach.title))}</span>${coach.lines.map((line) => `<p>${esc(line)}</p>`).join('')}</div></details>`,
        `<details class="info-fold"><summary><span class="info-answer">Lifts, stairs and toilets</span></summary><div class="info-body">${esc(stepFreeNote())}</div></details>`,
      );
    }
    const photo = stationPhoto(stationId);
    if (photo) guideBits.unshift(photoHtml(photo, station.name));
    guideEl.innerHTML = guideBits.join('') || '<div>No extra details for this station yet.</div>';
    renderExits(stationId);
    selectTab(dialogEl, 'station', 'go');

    dirGridEl.hidden = true;
    dirGridEl.innerHTML = '';
    hereBtn.setAttribute('aria-expanded', 'false');
    renderNextTrains(stationId, primaryLine);
    syncNextTrainsFor(stationId, primaryLine);
    renderCrowd(stationId);
    void syncStationCrowd().then(() => {
      if (currentStationId === stationId && isDialogOpen(dialogEl)) renderCrowd(stationId);
    });
    openDialogSafe(dialogEl);
  };

  const renderExits = (stationId: string): void => {
    const mine = myGate(stationId);
    const gates = stationGates(stationId);
    const parts: string[] = [];
    const changes = idx.transfersByStation.get(stationId) ?? [];
    for (const c of changes) {
      const to = idx.stationMap.get(c.to);
      if (!to) continue;
      const lineNames = [...new Set([...(idx.byStation.get(c.to) ?? [])].map((id) => shortLineName(idx.lineMap.get(id)?.name ?? id)))];
      parts.push(
        `<div class="gate-change"><b>Change to ${esc(to.name)}</b><span>${esc(lineNames.join(', '))} · ~${c.walkMin} min walk</span><span class="gate-use">${esc(changeGateNote(stationId, c.to) ?? 'Follow the station signs. No confirmed gate for this change.')}</span></div>`,
      );
    }
    const usual = platformExitGuide(stationId);
    if (usual) parts.push(`<div><span class="lab">Good to know</span>${esc(usual)}</div>`);
    if (gates.length > 0) {
      const rows = gates.map((gate) => {
        const about = [gate.near, gate.stepFree ? 'Step-free' : '', gate.closed ? 'Reported closed' : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="gate-row" data-gate="${esc(gate.no)}" aria-pressed="${mine === gate.no}"><span class="gate-no">${esc(gate.no)}</span><span class="gate-near">${esc(about || 'Landmark not listed')}</span><span class="gate-mine">${mine === gate.no ? 'My gate' : ''}</span></button>`;
      });
      parts.push(`<div><span class="lab">Gates · tap the one you use</span><div class="gate-list">${rows.join('')}</div></div>`);
    }
    const typed = mine && !gates.some((gate) => gate.no === mine) ? mine : '';
    parts.push(
      `<form class="gate-form"><label class="lab" for="myGateInput">${gates.length > 0 ? 'Not listed? Add yours' : 'Your usual exit'}</label><div class="gate-form-row"><input id="myGateInput" name="gate" maxlength="${MY_GATE_MAX}" autocomplete="off" placeholder="B2 or West exit" value="${esc(typed)}"><button type="submit">Save</button></div></form>`,
      `<p class="gate-foot">${gates.length > 0 ? 'This list may be incomplete, and gates open and close, so check the signs. Gate details: © OpenStreetMap contributors, Wikipedia (CC BY-SA), Free Press Journal.' : 'There is no published gate list for this station here yet.'} Your exit is shown when the alarm rings.</p>`,
    );
    exitsEl.innerHTML = parts.join('');
  };

  const onExitsClick = (event: Event): void => {
    const row = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-gate]');
    if (!row || !currentStationId) return;
    const gate = row.dataset.gate!;
    setMyGate(currentStationId, myGate(currentStationId) === gate ? null : gate);
    renderExits(currentStationId);
    exitsEl.querySelector<HTMLButtonElement>(`[data-gate="${gate}"]`)?.focus({ preventScroll: true });
  };

  const onExitsSubmit = (event: Event): void => {
    event.preventDefault();
    if (!currentStationId) return;
    setMyGate(currentStationId, exitsEl.querySelector<HTMLInputElement>('input')!.value);
    renderExits(currentStationId);
    const saved = myGate(currentStationId);
    exitsEl.querySelector<HTMLButtonElement>('.gate-form button')!.textContent = saved ? 'Saved' : 'Cleared';
  };
  exitsEl.addEventListener('click', onExitsClick);
  exitsEl.addEventListener('submit', onExitsSubmit);

  const onDirGridClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target || !currentStationId) return;

    const lineBtn = target.closest<HTMLButtonElement>('[data-select-line]');
    if (lineBtn) {
      selectedLineId = lineBtn.getAttribute('data-select-line');
      renderDirGrid('line', selectedLineId);
      const activeLine =
        candidateLines.find((line) => line.id === selectedLineId) ?? null;
      renderNextTrains(currentStationId, activeLine);
      syncNextTrainsFor(currentStationId, activeLine);
      return;
    }

    const dirBtn = target.closest<HTMLButtonElement>('[data-dir]');
    if (dirBtn && selectedLineId) {
      const rawDir = Number(dirBtn.getAttribute('data-dir'));
      const dir: TravelDir = rawDir > 0 ? 1 : rawDir < 0 ? -1 : 0;
      const stationId = currentStationId;
      const lineId = selectedLineId;
      close();
      callbacks.onSetHere(stationId, lineId, dir);
    }
  };

  const onActionGridClick = async (event: Event): Promise<void> => {
    const target = event.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('[data-sheet-action]');
    if (!btn || !currentStationId) return;

    const action = btn.getAttribute('data-sheet-action');
    const stationId = currentStationId;
    const station = idx.stationMap.get(stationId);

    switch (action) {
      case 'here':
        renderDirGrid('first');
        break;
      case 'exits':
        selectTab(dialogEl, 'station', 'exits');
        break;
      case 'photo':
        selectTab(dialogEl, 'station', 'info');
        break;
      case 'alarm':
        void requestNotificationPermission();
        close();
        callbacks.onAlarmHere(stationId);
        break;
      case 'from':
        close();
        callbacks.onRouteFrom(stationId);
        break;
      case 'to':
        close();
        callbacks.onRouteTo(stationId);
        break;
      case 'home':
        close();
        callbacks.onSetHome(stationId);
        break;
      case 'work':
        close();
        callbacks.onSetWork(stationId);
        break;
      case 'pin':
        close();
        callbacks.onPin?.(stationId);
        break;
      case 'maps': {
        if (!station) break;
        const url = buildMapsUrl(station);
        if (callbacks.onOpenMaps) {
          callbacks.onOpenMaps(station, url);
        } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
        break;
      }
      case 'report': {
        if (!station) break;
        const report = buildFixReport(station, currentCtx);
        let copied = false;
        if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
          try {
            await navigator.clipboard.writeText(report);
            copied = true;
          } catch {
            copied = false;
          }
        }
        callbacks.onCopyReport?.(report, copied);
        callbacks.onToast?.(copied ? 'Fix report copied' : `Copy blocked: ${report}`);
        break;
      }
      case 'close':
        close();
        break;
    }
  };

  const onBackdropClick = (event: MouseEvent): void => {
    if (event.target === dialogEl) {
      close();
    }
  };

  const onNativeClose = (): void => {
    dirGridEl.hidden = true;
    dirGridEl.innerHTML = '';
    hereBtn.setAttribute('aria-expanded', 'false');
    dialogEl.classList.remove('on');
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && isDialogOpen(dialogEl)) {
      close();
    }
  };

  crowdRowEl.addEventListener('click', onCrowdClick);
  nextTrainsEl.addEventListener('click', onNextTrainsClick);
  dirGridEl.addEventListener('click', onDirGridClick);
  cardEl.addEventListener('click', onActionGridClick);
  dialogEl.addEventListener('click', onBackdropClick);
  dialogEl.addEventListener('close', onNativeClose);
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onKeyDown);
  }

  const isOpen = (): boolean => isDialogOpen(dialogEl);

  const destroy = (): void => {
    crowdRowEl.removeEventListener('click', onCrowdClick);
    nextTrainsEl.removeEventListener('click', onNextTrainsClick);
    dirGridEl.removeEventListener('click', onDirGridClick);
    cardEl.removeEventListener('click', onActionGridClick);
    unbindTabs();
    dialogEl.removeEventListener('click', onBackdropClick);
    dialogEl.removeEventListener('close', onNativeClose);
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onKeyDown);
    }
    dialogEl.innerHTML = '';
  };

  return { open, close, isOpen, destroy };
}
