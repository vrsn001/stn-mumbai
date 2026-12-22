import { Capacitor } from '@capacitor/core';

/** True inside the Android app, false on the website. */
export const isNative = Capacitor.isNativePlatform();

const SITE = 'https://stn-mumbai.vercel.app';

/** In the app, pages load from the phone itself, so anything online needs the full address. */
export const siteUrl = (path: string): string => (isNative ? `${SITE}${path}` : path);

/** Address of this page to share with someone else. */
export const shareBase = (): string => (isNative ? `${SITE}/` : `${window.location.origin}${window.location.pathname}`);
