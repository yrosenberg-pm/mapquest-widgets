import type { Dynamic3dRouteNavigateController } from '@/lib/mapStyles/dynamic3dRouteNavigate';

let controller: Dynamic3dRouteNavigateController | null = null;

export function registerDynamic3dRouteNavigate(c: Dynamic3dRouteNavigateController | null): void {
  controller = c;
}

export function getDynamic3dRouteNavigate(): Dynamic3dRouteNavigateController | null {
  return controller;
}