import { isAxiosError } from 'axios';

export function apiErrorMessage(error: unknown, fallback: string) {
  const message = isAxiosError<{ message?: string | string[] }>(error) ? error.response?.data?.message : undefined;
  if (Array.isArray(message)) return message.join(' ') || fallback;
  return typeof message === 'string' && message ? message : fallback;
}
