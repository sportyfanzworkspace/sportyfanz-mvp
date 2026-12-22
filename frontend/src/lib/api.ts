import {
  notifyPollAuthChanged,
} from "./poll-synchronisation";

const API_BASE_URL =
  process.env.NODE_ENV === "development"
    ? ""
    : process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ?? "";

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  return API_BASE_URL
    ? `${API_BASE_URL}${normalizedPath}`
    : normalizedPath;
}

export function apiFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const url = apiUrl(path);

  return fetch(url, {
    ...options,
    credentials: options.credentials ?? "include",
  }).then(response => {
    if (
      typeof window !== "undefined" &&
      response.ok &&
      options.method?.toUpperCase() === "POST" &&
      (
        path === "/api/auth/login" ||
        path === "/api/auth/logout"
      )
    ) {
      notifyPollAuthChanged();
    }

    return response;
  });
}
