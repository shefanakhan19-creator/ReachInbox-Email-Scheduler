import axios, { AxiosError } from 'axios';

export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

// withCredentials sends the httpOnly session cookie set by the backend after Google login.
export const http = axios.create({ baseURL: API_URL, withCredentials: true, timeout: 60_000 });

/** Turn any thrown value into a message that is safe to show to the user. */
export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const e = err as AxiosError<{ error?: string }>;
    if (e.response?.data?.error) return e.response.data.error;
    if (!e.response) return 'Cannot reach the server. Check that the backend is running.';
  }
  return err instanceof Error && err.message ? err.message : fallback;
}
