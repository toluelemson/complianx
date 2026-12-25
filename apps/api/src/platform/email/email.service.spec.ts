import { EmailService } from './email.service';

describe('checker result verification links', () => {
  it('includes only the validated result ID and encoded token in the intended verification link', async () => {
    const service = Object.create(EmailService.prototype) as EmailService;
    const send = jest
      .spyOn(service as any, 'sendEmail')
      .mockResolvedValue(undefined);
    const result = 'public_0123456789abcdefabcd';
    await service.sendVerificationEmail(
      'fixture@example.invalid',
      'test+token',
      result,
    );
    expect(send).toHaveBeenCalledWith(
      'fixture@example.invalid',
      expect.any(String),
      expect.stringContaining(
        `/verify-email?token=test%2Btoken&result=${result}`,
      ),
    );
    send.mockClear();
    await service.sendVerificationEmail(
      'fixture@example.invalid',
      'test-token',
      'https://outside.example',
    );
    expect(send).toHaveBeenCalledWith(
      'fixture@example.invalid',
      expect.any(String),
      expect.not.stringContaining('outside.example'),
    );
    expect(send).toHaveBeenCalledWith(
      'fixture@example.invalid',
      expect.any(String),
      expect.not.stringContaining('&result='),
    );
  });
});
