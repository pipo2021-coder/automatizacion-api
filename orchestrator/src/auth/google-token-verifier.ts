import { OAuth2Client } from 'google-auth-library';

export interface GooglePayload {
  email: string;
  googleId: string;
  emailVerified: boolean;
}

// GOOGLE_CLIENT_ID no es secreto — es el mismo valor que usa el frontend
// para renderizar el botón de Google Identity Services. Se lee directo
// de process.env (no vía ConfigService) porque este módulo es una
// función plana sin DI, mismo criterio que ./password.ts.
export async function verificarIdTokenGoogle(
  idToken: string,
): Promise<GooglePayload> {
  const clientId = process.env.GOOGLE_CLIENT_ID ?? '';
  const client = new OAuth2Client(clientId);
  const ticket = await client.verifyIdToken({ idToken, audience: clientId });
  const payload = ticket.getPayload();

  if (!payload || !payload.email || !payload.sub) {
    throw new Error('El token de Google no trae los campos esperados');
  }

  return {
    email: payload.email,
    googleId: payload.sub,
    emailVerified: payload.email_verified ?? false,
  };
}
