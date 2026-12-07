import type { CookieOptions, Response, Request } from 'express';
import { AppConfig } from '../../config/config.module';

export const REFRESH_COOKIE = 'vpi_refresh_token';

export function refreshCookieOptions(config: AppConfig, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: config.get('COOKIE_SECURE'),
    sameSite: config.get('COOKIE_SAMESITE'),
    domain: config.get('COOKIE_DOMAIN') || undefined,
    path: `/${config.get('API_GLOBAL_PREFIX')}/admin/auth`,
    maxAge: maxAgeMs,
  };
}

export function setRefreshCookie(
  response: Response,
  config: AppConfig,
  token: string,
  maxAgeMs: number,
): void {
  response.cookie(REFRESH_COOKIE, token, refreshCookieOptions(config, maxAgeMs));
}

export function clearRefreshCookie(response: Response, config: AppConfig): void {
  const { maxAge: _maxAge, ...options } = refreshCookieOptions(config, 0);
  response.clearCookie(REFRESH_COOKIE, options);
}

export function readRefreshToken(request: Request, bodyToken?: string): string | undefined {
  const cookies = request.cookies as Record<string, string> | undefined;
  return cookies?.[REFRESH_COOKIE] ?? bodyToken;
}
