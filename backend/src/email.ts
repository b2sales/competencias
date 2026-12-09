import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const ses = new SESv2Client({});

export async function sendLoginCodeEmail(to: string, firstName: string, code: string): Promise<void> {
  const from = process.env.SES_FROM_EMAIL;
  if (!from) throw new Error('SES_FROM_EMAIL no configurado');

  const subject = `Tu código de acceso: ${code}`;
  const text = [
    `Hola ${firstName},`,
    '',
    `Tu código para cronometrar la competencia es: ${code}`,
    'Vence en 15 minutos. Si no lo pediste, ignorá este mensaje.',
    '',
    'Piletas Pacífico - Competencias de natación',
  ].join('\n');

  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: [to] },
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: text, Charset: 'UTF-8' },
          },
        },
      },
    }),
  );
}
