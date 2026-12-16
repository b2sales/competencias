import { Amplify } from 'aws-amplify';

export interface AppConfig {
  region: string;
  userPoolId: string;
  userPoolClientId: string;
  apiBaseUrl: string;
  /** URL wss:// de los avisos en tiempo real (si falta, se usa solo la consulta periódica). */
  wsUrl?: string;
  /** Dominio del Hosted UI de Cognito (habilita "Continuar con Google"). */
  cognitoDomain?: string;
}

let config: AppConfig | null = null;

/** Carga config.json (generado por el deploy de CDK) y configura Cognito. */
export async function loadConfig(): Promise<AppConfig> {
  if (config) return config;
  const response = await fetch('/config.json', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error('No se pudo cargar la configuración de la aplicación');
  }
  config = (await response.json()) as AppConfig;
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: config.userPoolId,
        userPoolClientId: config.userPoolClientId,
        loginWith: {
          email: true,
          ...(config.cognitoDomain
            ? {
                oauth: {
                  domain: config.cognitoDomain,
                  scopes: ['openid', 'email', 'profile'],
                  redirectSignIn: [`${window.location.origin}/competidor/ingresar`],
                  redirectSignOut: [`${window.location.origin}/competidor/ingresar`],
                  responseType: 'code' as const,
                  providers: ['Google' as const],
                },
              }
            : {}),
        },
      },
    },
  });
  return config;
}

export function getConfig(): AppConfig {
  if (!config) throw new Error('La configuración todavía no fue cargada');
  return config;
}
