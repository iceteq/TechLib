/** Allowed signup emails: @onitio.com, plus @hotmail.com while that is enabled. */
export const SIGNUP_ALLOWED_DOMAIN = 'onitio.com';

/**
 * Temporary: allow new accounts with an @hotmail.com address.
 * Set back to false to restore onitio-only signups (also re-run the matching SQL).
 */
export const ALLOW_HOTMAIL_SIGNUP = true;

export const SIGNUP_EMAIL_EXCEPTIONS = ['anton.liampa@outlook.com'] as const;

const HOTMAIL_SIGNUP_DOMAIN = 'hotmail.com';

export function normalizeSignupEmail(email: string): string {
  return email.trim().toLowerCase();
}

function allowedSignupDomains(): string[] {
  return ALLOW_HOTMAIL_SIGNUP
    ? [SIGNUP_ALLOWED_DOMAIN, HOTMAIL_SIGNUP_DOMAIN]
    : [SIGNUP_ALLOWED_DOMAIN];
}

/** True if this email may create a new account. Sign-in is unrestricted. */
export function isSignupEmailAllowed(email: string): boolean {
  const normalized = normalizeSignupEmail(email);
  if (!normalized.includes('@')) return false;
  if (
    (SIGNUP_EMAIL_EXCEPTIONS as readonly string[]).includes(normalized)
  ) {
    return true;
  }
  const at = normalized.lastIndexOf('@');
  if (at <= 0 || at !== normalized.indexOf('@')) return false;
  const domain = normalized.slice(at + 1);
  return allowedSignupDomains().includes(domain);
}

export const SIGNUP_EMAIL_DENIED_MESSAGE = ALLOW_HOTMAIL_SIGNUP
  ? 'Signups are limited to @onitio.com and @hotmail.com email addresses.'
  : 'Signups are limited to @onitio.com email addresses.';
