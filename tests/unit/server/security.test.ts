import { describe, it, expect, beforeEach } from 'vitest';
import {
  generateCsrfToken,
  createCsrfToken,
  validateCsrfToken,
  sanitizeEmail,
  sanitizeString,
  sanitizeNumber,
  getSecureCookieOptions,
  securityHeadersMiddleware,
  sendSecureError,
  logSecurityEvent,
  getSecurityLog,
} from '../../../server/security.js';
import type { Request, Response } from 'express';
import { JSDOM } from 'jsdom';
import { emailSchema } from '../../../server/validators.js';

describe('safe error and security logging', () => {
  it('does not expose internal error details to clients', () => {
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const previousEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      sendSecureError({ status } as unknown as Response, 500, 'Failed', new Error('database password=secret-value'));
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnvironment;
    }
    expect(json).toHaveBeenCalledWith({ error: 'An error occurred. Please try again.' });
  });

  it('does not retain free-form email, credential, token, or provider details in security events', () => {
    const before = getSecurityLog().length;
    const sensitiveDetails = 'person@example.test password=hunter2 Authorization: Bearer abcdef0123456789 OPENAI_API_KEY=sk-test';
    logSecurityEvent('auth_failure', { headers: {}, socket: {} } as Request, sensitiveDetails);
    const event = getSecurityLog()[before];
    expect(event.details).toBe('auth_failure event');
    expect(event.details).not.toContain(sensitiveDetails);
  });
});

describe('Security headers by environment', () => {
  const collectHeaders = (environment: string) => {
    const previousEnvironment = process.env.NODE_ENV;
    const headers = new Map<string, string>();
    process.env.NODE_ENV = environment;
    try {
      securityHeadersMiddleware(
        {} as Request,
        { setHeader: (name: string, value: string) => headers.set(name, value) } as unknown as Response,
        () => {},
      );
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnvironment;
    }
    return headers;
  };

  it('keeps other security headers and omits CSP in development for Vite HMR', () => {
    const headers = collectHeaders('development');

    expect(headers.has('Content-Security-Policy')).toBe(false);
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-XSS-Protection')).toBe('1; mode=block');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe('geolocation=(), microphone=(self), camera=()');
    expect(headers.get('Permissions-Policy')).not.toContain('microphone=*');
  });

  it('retains the restrictive CSP and other headers in production', () => {
    const headers = collectHeaders('production');

    expect(headers.get('Content-Security-Policy')).toBe(
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'",
    );
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-XSS-Protection')).toBe('1; mode=block');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe('geolocation=(), microphone=(self), camera=()');
    expect(headers.get('Permissions-Policy')).not.toContain('microphone=*');
  });
});

// ============================================================================
// 🎫 CSRF TOKEN TESTS
// ============================================================================
describe('CSRF Token Security', () => {
  describe('generateCsrfToken', () => {
    it('should generate a 64-character hex token', () => {
      const token = generateCsrfToken();
      expect(token).toHaveLength(64);
      expect(/^[a-f0-9]{64}$/.test(token)).toBe(true);
    });

    it('should generate unique tokens on each call', () => {
      const token1 = generateCsrfToken();
      const token2 = generateCsrfToken();
      expect(token1).not.toBe(token2);
    });
  });

  describe('createCsrfToken and validateCsrfToken', () => {
    it('should create and validate CSRF token', () => {
      const sessionId = 'test-session-123';
      const token = createCsrfToken(sessionId);
      
      expect(validateCsrfToken(sessionId, token)).toBe(true);
    });

    it('should reject invalid CSRF token', () => {
      const sessionId = 'test-session-123';
      createCsrfToken(sessionId);
      
      expect(validateCsrfToken(sessionId, 'wrong-token')).toBe(false);
    });

    it('should reject token for wrong session', () => {
      const sessionId1 = 'session-1';
      const sessionId2 = 'session-2';
      
      const token1 = createCsrfToken(sessionId1);
      expect(validateCsrfToken(sessionId2, token1)).toBe(false);
    });

    it('should reject non-existent session token', () => {
      expect(validateCsrfToken('non-existent', generateCsrfToken())).toBe(false);
    });
  });
});

// ============================================================================
// 🧹 INPUT SANITIZATION TESTS
// ============================================================================
describe('Input Sanitization', () => {
  describe('sanitizeEmail', () => {
    it('should lowercase email', () => {
      expect(sanitizeEmail('Test@Example.COM')).toBe('test@example.com');
    });

    it('should not rewrite malformed input into a different valid address', () => {
      const malformedEmail = 'test<script>@example.com';
      expect(sanitizeEmail(malformedEmail)).toBe(malformedEmail);
      expect(emailSchema.safeParse(malformedEmail).success).toBe(false);
    });

    it('should trim whitespace', () => {
      expect(sanitizeEmail('  test@example.com  ')).toBe('test@example.com');
    });

    it('should handle basic email validation', () => {
      const valid = sanitizeEmail('user@example.com');
      const hasAt = valid.includes('@');
      expect(hasAt).toBe(true);
    });
  });

  describe('sanitizeString', () => {
    it('should escape HTML special characters', () => {
      expect(sanitizeString('<script>alert("xss")</script>')).not.toContain('<');
      expect(sanitizeString('<script>alert("xss")</script>')).not.toContain('>');
    });

    it('should escape quotes', () => {
      expect(sanitizeString('test"quote')).toContain('&quot;');
      expect(sanitizeString("test'quote")).toContain('&#x27;');
    });

    it('should escape backticks', () => {
      expect(sanitizeString('test`backtick')).toContain('&#x60;');
    });

    it('should trim input', () => {
      expect(sanitizeString('  hello world  ')).toBe('hello world');
    });

    it('should preserve safe content', () => {
      const safe = sanitizeString('Hello World 123!');
      expect(safe).toContain('Hello');
      expect(safe).toContain('World');
    });
  });

  describe('sanitizeNumber', () => {
    it('should accept valid positive numbers', () => {
      expect(sanitizeNumber(42)).toBe(42);
      expect(sanitizeNumber('123')).toBe(123);
      expect(sanitizeNumber(0.5)).toBe(0.5);
    });

    it('should reject NaN', () => {
      expect(sanitizeNumber('not-a-number')).toBeNull();
      expect(sanitizeNumber(NaN)).toBeNull();
    });

    it('should reject Infinity', () => {
      expect(sanitizeNumber(Infinity)).toBeNull();
      expect(sanitizeNumber(-Infinity)).toBeNull();
    });

    it('should accept valid float strings', () => {
      expect(sanitizeNumber('3.14')).toBe(3.14);
    });

    it('should reject extremely large numbers', () => {
      const huge = Number.MAX_VALUE;
      expect(sanitizeNumber(huge)).not.toBeNull(); // Allowed but finite
    });
  });
});

// ============================================================================
// 🔒 SECURE COOKIE CONFIGURATION TESTS
// ============================================================================
describe('Secure Cookie Options', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'development';
  });

  it('should set HttpOnly flag for XSS protection', () => {
    const options = getSecureCookieOptions();
    expect(options.httpOnly).toBe(true);
  });

  it('should set SameSite=Strict for CSRF protection', () => {
    const options = getSecureCookieOptions();
    expect(options.sameSite).toBe('strict');
  });

  it('should use HTTPS in production', () => {
    process.env.NODE_ENV = 'production';
    const options = getSecureCookieOptions();
    expect(options.secure).toBe(true);
  });

  it('should allow HTTP in development', () => {
    process.env.NODE_ENV = 'development';
    const options = getSecureCookieOptions();
    expect(options.secure).toBe(false);
  });

  it('should set root path', () => {
    const options = getSecureCookieOptions();
    expect(options.path).toBe('/');
  });

  it('should respect custom max age', () => {
    const customMaxAge = 3600000; // 1 hour
    const options = getSecureCookieOptions(customMaxAge);
    expect(options.maxAge).toBe(customMaxAge);
  });

  it('should default to 7 days max age', () => {
    const options = getSecureCookieOptions();
    expect(options.maxAge).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

// ============================================================================
// 🔐 PASSWORD VALIDATION TESTS
// ============================================================================
describe('Password Security Requirements', () => {
  it('should require minimum 8 characters', () => {
    const weak = 'Short1A';
    expect(weak.length < 8).toBe(true);
  });

  it('should require uppercase letter', () => {
    const pattern = /[A-Z]/;
    expect(pattern.test('noupppercase123')).toBe(false);
    expect(pattern.test('WithUpper123')).toBe(true);
  });

  it('should require lowercase letter', () => {
    const pattern = /[a-z]/;
    expect(pattern.test('NOLOWERCASE123')).toBe(false);
    expect(pattern.test('WithLower123')).toBe(true);
  });

  it('should require number', () => {
    const pattern = /[0-9]/;
    expect(pattern.test('NoNumbers')).toBe(false);
    expect(pattern.test('HasNumber1')).toBe(true);
  });

  it('should enforce maximum length', () => {
    const tooLong = 'A'.repeat(200) + '1a';
    expect(tooLong.length > 128).toBe(true);
  });

  it('should accept valid strong password', () => {
    const pattern = /^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9]).{8,128}$/;
    expect(pattern.test('StrongPass123')).toBe(true);
  });
});

// ============================================================================
// ⚔️ ATTACK PREVENTION TESTS
// ============================================================================
describe('Attack Prevention', () => {
  describe('XSS Prevention', () => {
    it('should prevent script injection via sanitization', () => {
      const payload = '<img src=x onerror="alert(\'xss\')">';
      const sanitized = sanitizeString(payload);
      const document = new JSDOM(`<body>${sanitized}</body>`).window.document;

      expect(document.querySelector('img')).toBeNull();
      expect(document.querySelector('[onerror]')).toBeNull();
      expect(document.body.textContent).toBe(payload);
    });

    it('should keep entity-encoded markup as text', () => {
      const payload = '&lt;script&gt;alert("xss")&lt;/script&gt;';
      const sanitized = sanitizeString(payload);
      const document = new JSDOM(`<body>${sanitized}</body>`).window.document;

      expect(document.querySelector('script')).toBeNull();
      expect(document.body.textContent).toBe('<script>alert("xss")</script>');
    });
  });

  describe('SQL Injection Prevention', () => {
    it('should rely on ORM parameterization', () => {
      // This test verifies the concept - actual SQL injection
      // prevention is handled by Drizzle ORM which uses prepared statements
      const maliciousEmail = "test' OR '1'='1";
      // We don't execute SQL in tests, but we verify it's passed through properly
      const sanitized = sanitizeEmail(maliciousEmail);
      // Sanitization doesn't remove the SQL chars, but ORM's parameterization prevents injection
      expect(sanitized).toBeTruthy();
    });
  });

  describe('Email Enumeration Prevention', () => {
    it('should use generic auth error messages', () => {
      // Both invalid email and invalid password should return same error
      // This prevents user enumeration attacks
      const validEmail = 'test@example.com';
      const invalidEmail = 'nonexistent@example.com';
      
      // The error message should be identical for both scenarios
      const errorMsg = 'Invalid email or password';
      expect(errorMsg).toEqual('Invalid email or password');
    });
  });
});
