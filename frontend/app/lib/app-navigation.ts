"use client";

export type AppRoute =
  | "/"
  | "/following"
  | "/library"
  | "/profile"
  | "/settings"
  | "/stats";

export interface AppNavigationDetail {
  path: AppRoute;
  search?: string;
}

export const APP_NAVIGATE_EVENT = "articlex:navigate";
export const SEARCH_EVENT = "articlex:search";
export const TOGGLE_NAV_EVENT = "articlex:toggle-nav";

export function navigateInApp(path: AppRoute, search = "") {
  const nextUrl = `${path}${search}`;

  if (window.location.pathname !== path || window.location.search !== search) {
    window.history.pushState(null, "", nextUrl);
  }

  window.dispatchEvent(
    new CustomEvent<AppNavigationDetail>(APP_NAVIGATE_EVENT, {
      detail: { path, search },
    }),
  );
}
