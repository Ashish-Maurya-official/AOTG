import { sendResponseReport, serviceConfigured } from '../responseReports';

it('does not send private text to a placeholder service', async () => {
  if (serviceConfigured) return;
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  try {
    await expect(sendResponseReport('Other', 'private')).rejects.toThrow('Nothing was sent');
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});
