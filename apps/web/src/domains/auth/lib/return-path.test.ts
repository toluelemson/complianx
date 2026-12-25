import { describe, expect, it } from 'vitest';
import { authReturnPath, checkerResultId, loginReturnPath } from './return-path';

const result = 'public_0123456789abcdefabcd';

describe('checker registration return path', () => {
  it('resumes the exact result after verification and sign-in', () => {
    const params = new URLSearchParams({ result, token: 'verification-token' });
    expect(checkerResultId(params)).toBe(result);
    expect(loginReturnPath(params)).toBe(`/login?result=${result}`);
    expect(authReturnPath(params)).toBe(`/eu-ai-act-checker/results/${result}`);
  });
  it('does not accept an arbitrary return URL or malformed identifier', () => {
    for (const value of ['https://outside.example', '../dashboard', 'public_short', 'public_0123456789abcdefabcd/extra']) {
      const params = new URLSearchParams({ result: value });
      expect(checkerResultId(params)).toBeUndefined();
      expect(loginReturnPath(params)).toBe('/login');
      expect(authReturnPath(params)).toBe('/dashboard');
    }
  });
  it('keeps company invitation precedence', () => {
    expect(authReturnPath(new URLSearchParams({ result, invitation: 'a+b' }))).toBe('/signup?invitation=a%2Bb');
  });
});
