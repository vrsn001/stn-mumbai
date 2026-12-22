import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNative } from '../core/platform';

/** Android's back button. `onBack` returns false when there is nothing left to close. */
export function initBackButton(onBack: () => boolean): void {
  if (!isNative) return;
  void App.addListener('backButton', () => {
    if (!onBack()) void App.minimizeApp();
  });
}

/** Keeps the clock and battery icons readable on the app's own background. */
let shown: string | null = null;

export function syncSystemBars(theme: 'light' | 'dark'): void {
  if (!isNative || theme === shown) return;
  shown = theme;
  void SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
}
