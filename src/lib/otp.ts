export type OtpPurpose = 'login' | 'register';

const OTP_URL = ((import.meta.env.VITE_NYRPLAY_OTP_URL as string | undefined) || '').trim();

interface OtpResponse {
  ok?: boolean;
  message?: string;
}

export function isOtpConfigured(): boolean {
  return OTP_URL.startsWith('https://script.google.com/macros/s/');
}

async function callOtp(payload: Record<string, unknown>): Promise<OtpResponse> {
  if (!isOtpConfigured()) {
    throw new Error('OTP script belum dikonfigurasi. Isi VITE_NYRPLAY_OTP_URL di .env.');
  }
  let response: Response;
  try {
    response = await fetch(OTP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Tidak bisa menghubungi layanan verifikasi Google Script.');
  }
  if (!response.ok) {
    throw new Error(`Verifikasi gagal (HTTP ${response.status}).`);
  }
  let data: OtpResponse;
  try {
    data = (await response.json()) as OtpResponse;
  } catch {
    throw new Error('Respons verifikasi tidak valid.');
  }
  if (!data.ok) {
    throw new Error(data.message || 'Verifikasi gagal.');
  }
  return data;
}

export function sendOtpCode(email: string, purpose: OtpPurpose): Promise<OtpResponse> {
  return callOtp({ action: 'send', email, purpose });
}

export function verifyOtpCode(email: string, purpose: OtpPurpose, code: string): Promise<OtpResponse> {
  return callOtp({ action: 'verify', email, purpose, code });
}
