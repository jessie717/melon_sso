export const PASSWORD_POLICY = {
  minLength: 8,
  maxLength: 128,
  requireLetter: true,
  requireNumber: true,
} as const;

export const ACCOUNT_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type PasswordPolicyError = string | null;

export function validatePasswordPolicy(password: string): PasswordPolicyError {
  if (password.length < PASSWORD_POLICY.minLength) {
    return `密码至少 ${PASSWORD_POLICY.minLength} 个字符`;
  }
  if (password.length > PASSWORD_POLICY.maxLength) {
    return `密码最多 ${PASSWORD_POLICY.maxLength} 个字符`;
  }
  if (PASSWORD_POLICY.requireLetter && !/[a-zA-Z]/.test(password)) {
    return "密码需包含字母";
  }
  if (PASSWORD_POLICY.requireNumber && !/[0-9]/.test(password)) {
    return "密码需包含数字";
  }
  return null;
}

export function normalizeAccount(account: string): string {
  return account.trim().toLowerCase();
}

export function isValidAccount(account: string): boolean {
  return ACCOUNT_PATTERN.test(account);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email);
}
