import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  it('uses the current organization roles after a membership change', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          email: 'user@example.com',
          role: 'REVIEWER',
          defaultCompanyId: 'company-1',
          companies: [{ companyId: 'company-1', role: 'REVIEWER' }],
        }),
      },
    };
    const strategy = new JwtStrategy(
      new ConfigService({ JWT_SECRET: 'test-secret' }),
      prisma as never,
    );

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        role: 'REVIEWER',
        defaultCompanyId: 'company-1',
        companies: [{ companyId: 'former-company', role: 'ADMIN' }],
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        userId: 'user-1',
        email: 'user@example.com',
        role: 'REVIEWER',
        companyId: 'company-1',
        companies: [{ companyId: 'company-1', role: 'REVIEWER' }],
      }),
    );
  });

  it('rejects startup when the JWT secret is missing', () => {
    const missingConfig = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    expect(() => new JwtStrategy(missingConfig, {} as never)).toThrow(
      'JWT secret not configured',
    );
  });
});
