# Competencias de natación · Piletas Pacífico

Sistema serverless para anotar nadadores en las competencias de la pileta:

- **Inscripción pública por QR**: el nadador escanea el afiche, ingresa su DNI y completa sus datos. Si ya se anotó antes, los datos se autocompletan solo con el DNI.
- **Afiche A4 imprimible** con el logo, el texto libre (editor HTML) y el QR.
- **Panel del organizador**: ABM de competencias, inscriptos, armado de equipos (posta americana o postas de N integrantes), resultados individuales y estadísticas (por competencia, por nadador y por equipo).
- **Cronometraje de postas** por pasada (salida, llegada, reordenamiento, planilla manual, cierre de posta).
- **Profesores cronometristas**: los carga el organizador y entran con un código de 6 dígitos enviado por mail. Su sesión vence el fin del día siguiente a la competencia.

## Stack

| Capa | Tecnología |
| --- | --- |
| Frontend | React 18 + Vite + Tailwind 4, hospedado en S3 + CloudFront |
| Backend | Lambda (Node 22, ARM64) detrás de API Gateway HTTP API |
| Datos | DynamoDB (single-table, on-demand) |
| Auth organizador | Cognito User Pool (sin autoregistro) |
| Auth profesor | Código por mail (SES) + JWT de sesión propio |
| Infra | AWS CDK (TypeScript) |

Estructura del monorepo (npm workspaces):

```
packages/shared   reglas de dominio compartidas (Zod, categorías, tiempos, rankings, ventanas horarias)
backend/          Lambdas (un único handler con router interno)
frontend/         SPA React (panel, inscripción, cronometraje)
infra/            Stack CDK (DynamoDB, Cognito, Lambda, API Gateway, S3, CloudFront, SES, Secrets Manager)
public/logo.jpg   Logo de la pileta (lo usan el afiche y la app)
```

## Requisitos

- Node.js 22 o superior.
- AWS CLI configurado con credenciales de una cuenta propia (`aws configure`).
- Permisos para crear recursos de CloudFormation, DynamoDB, Lambda, Cognito, S3, CloudFront, API Gateway, SES y Secrets Manager.

## 1. Instalación y pruebas

```bash
npm install
npm run typecheck   # tipos de los 4 paquetes
npm test            # tests de dominio (shared) y backend
```

## 2. Configuración antes del primer deploy

1. **Mail remitente de SES.** Los códigos de los profesores salen desde un mail verificado. Editá `infra/cdk.json`:

   ```json
   "sesFromEmail": "no-reply@tudominio.com"
   ```

   Verificá la identidad en SES (la región debe ser la del deploy):

   ```bash
   aws sesv2 create-email-identity --email-identity no-reply@tudominio.com
   ```

   Confirmá el link que llega al mail. Mientras la cuenta esté en el **sandbox de SES**, solo se puede enviar a direcciones verificadas. Para que los profesores reciban el código hay que pedir salida del sandbox (*Production access*) en la consola de SES.

2. **Región.** Por defecto se usa `us-east-1` (la más barata). Para otra región, exportá `CDK_DEFAULT_REGION` antes del deploy.

3. **Bootstrap de CDK** (una sola vez por cuenta y región):

   ```bash
   cd infra && npx cdk bootstrap && cd ..
   ```

## 3. Deploy

```bash
npm run deploy
```

El script compila backend y frontend, y luego ejecuta `cdk deploy`. Al terminar, guarda los outputs en `infra/cdk-outputs.json`:

- `SiteUrl`: dirección del panel y del QR (CloudFront).
- `UserPoolId`, `UserPoolClientId`: datos de Cognito.
- `ApiUrl`, `TableName`.

El frontend recibe la configuración de Cognito en `/config.json`, que genera el propio deploy.

Para ver el stack sin desplegar: `npm run synth`. Para desinstalar: `npm run destroy -w infra`. La tabla de DynamoDB, el User Pool y el secreto de sesión tienen política `RETAIN` (no se borran con el stack; hay que eliminarlos a mano si se quieren descartar los datos). El bucket del sitio sí se vacía y se borra.

## 4. Crear el usuario organizador

No hay autoregistro: los organizadores se crean desde la CLI. Reemplazá `POOL_ID` por el `UserPoolId` de los outputs:

```bash
aws cognito-idp admin-create-user \
  --user-pool-id POOL_ID \
  --username organizador@tudominio.com \
  --user-attributes Name=email,Value=organizador@tudominio.com Name=email_verified,Value=true \
  --message-action SUPPRESS \
  --temporary-password 'Temporal#2026'

aws cognito-idp admin-set-user-password \
  --user-pool-id POOL_ID \
  --username organizador@tudominio.com \
  --password 'ClaveSegura#2026' \
  --permanent
```

Después entrá a `SiteUrl/admin/login` con ese mail y la clave definitiva.

## 5. Uso del día a día

1. **Competencia**: en el panel, *Nueva competencia*. Elegí el tipo (posta americana o individuales + postas), las categorías por edad y sexo, y la duración de la posta.
2. **Afiche**: en la pestaña *Afiche* cargá el texto libre y *Imprimir afiche*. El QR apunta a `SiteUrl/inscripcion/ID`.
3. **Inscriptos y equipos**: revisá la pestaña *Inscriptos*, armá equipos en *Equipos* (o usá la sugerencia equilibrada) y verificá las categorías.
4. **Profesores**: en *Profesores* (menú superior) cargá cada profesor con su mail. En la competencia, pestaña *Cronometristas*, asignalos.
5. **Cronometraje**: el profesor entra a `SiteUrl/profesor/ingresar`, pide el código por mail y elige la competencia. Desde el panel también se puede cronometrar con *Cronometraje en vivo*.
6. **Resultados y estadísticas**: cargá los tiempos individuales en *Resultados* y revisá *Estadísticas*.

## Desarrollo local

Para trabajar con el frontend contra el backend desplegado:

1. Creá `public/config.json` (está en `.gitignore`) con los valores de `infra/cdk-outputs.json`:

   ```json
   {
     "region": "us-east-1",
     "userPoolId": "UserPoolId",
     "userPoolClientId": "UserPoolClientId",
     "apiBaseUrl": "ApiUrl"
   }
   ```

2. Iniciá Vite apuntando la API:

   ```bash
   VITE_API_PROXY=https://<ApiUrl sin barra final> npm run dev -w frontend
   ```

## Notas de diseño

- **Costos**: DynamoDB on-demand, Lambda y HTTP API cobran por uso; S3 y CloudFront tienen tráfico mínimo. El único costo fijo relevante es el secreto de Secrets Manager (~USD 0.40/mes).
- **Privacidad**: el autocompletado por DNI devuelve nombre, fecha de nacimiento y horario de entrenamiento a quien ingrese un DNI. Es el comportamiento acordado (solo DNI), pero conviene tenerlo presente.
- **Sesión del profesor**: vence al fin del día siguiente a la última competencia asignada. Desactivar un profesor bloquea su acceso de inmediato, porque cada request revisa que siga activo.
- **Códigos de acceso**: duran 15 minutos, se guardan hasheados y se invalidan tras 5 intentos o al usarse.
