import type { NavigatorWithDeviceInfo } from '@/types/browser-extensions';

/** Skip optional transfers when the browser reports a constrained connection. */
export function conservePublicData() {
  const connection = (navigator as NavigatorWithDeviceInfo).connection;
  return connection?.saveData || connection?.effectiveType === '2g' || connection?.effectiveType === 'slow-2g';
}
