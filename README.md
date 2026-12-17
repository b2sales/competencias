# Competencias de natación · Piletas Pacífico

Sistema serverless para anotar nadadores en las competencias de la pileta:

- **Inscripción pública por QR**: el nadador escanea el afiche, ingresa su DNI y completa sus datos. Si ya se anotó antes, los datos se autocompletan solo con el DNI.
- **Afiche A4 imprimible** con el logo, el texto libre (editor HTML) y el QR.
- **Panel del organizador**: ABM de competencias, inscriptos, armado de equipos (posta americana o postas de N integrantes), resultados individuales y estadísticas (por competencia, por nadador y por equipo).
- **Cronometraje de postas** por pasada (salida, llegada, reordenamiento, planilla manual, cierre de posta).
- **Cronometristas con código**: cada competencia tiene un código de ingreso (ej. `POST482150`, generado solo a partir del nombre). Cada cronometrista lo escribe en su celular junto con su nombre y apellido, sin mail ni cuenta, y **el organizador tiene que aprobarlo** (pestaña *Cronometristas*) antes de que pueda ver o cronometrar nada. Queda registrado quién tomó los tiempos de cada equipo. Un cronometrista por equipo (carril); si otra persona abre un equipo que ya se está cronometrando, lo ve en vivo en solo lectura. La sesión vence el fin del día siguiente a la competencia.

## Stack

| Capa | Tecnología |
| --- | --- |
| Frontend | React 18 + Vite + Tailwind 4, hospedado en S3 + CloudFront |
| Backend | Lambda (Node 22, ARM64) detrás de API Gateway HTTP API |
| Datos | DynamoDB (single-table, on-demand) |
| Auth organizador | Cognito User Pool (sin autoregistro) |
| Auth cronometrista | Código por competencia + nombre y apellido, JWT de sesión propio |
| Infra | AWS CDK (TypeScript) |

Estructura del monorepo (npm workspaces):

```
packages/shared   reglas de dominio compartidas (Zod, categorías, tiempos, rankings, ventanas horarias)
backend/          Lambdas (un único handler con router interno)
frontend/         SPA React (panel, inscripción, cronometraje)
infra/            Stack CDK (DynamoDB, Cognito, Lambda, API Gateway, S3, CloudFront, Secrets Manager)
public/logo.jpg   Logo de la pileta (lo usan el afiche y la app)
```

## Requisitos

- Node.js 22 o superior.
- AWS CLI configurado con credenciales de una cuenta propia (`aws configure`).
- Permisos para crear recursos de CloudFormation, DynamoDB, Lambda, Cognito, S3, CloudFront, API Gateway y Secrets Manager.

## 1. Instalación y pruebas

```bash
npm install
npm run typecheck   # tipos de los 4 paquetes
npm test            # tests de dominio (shared) y backend
```

## 2. Configuración antes del primer deploy

1. **Región.** Por defecto se usa `us-east-1` (la más barata). Para otra región, exportá `CDK_DEFAULT_REGION` antes del deploy.

2. **Bootstrap de CDK** (una sola vez por cuenta y región):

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
- `ApiUrl`, `TableName`, `WebSocketUrl` (avisos en tiempo real).

El frontend recibe la configuración de Cognito y la URL del WebSocket (`wsUrl`) en `/config.json`, que genera el propio deploy.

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

Después agregalo al grupo `organizadores`: sin ese grupo la API rechaza las rutas del panel (el mismo pool también tiene las cuentas de competidores, que no pueden administrar):

```bash
aws cognito-idp admin-add-user-to-group \
  --user-pool-id POOL_ID \
  --username organizador@tudominio.com \
  --group-name organizadores
```

Después entrá a `SiteUrl/admin/login` con ese mail y la clave definitiva. Si la sesión se abrió antes de agregarlo al grupo, el panel renueva el token solo; si igual no entra, cerrá sesión y volvé a ingresar.

## 5. Uso del día a día

1. **Competencia**: en el panel, *Nueva competencia*. Elegí el tipo (posta americana o individuales + postas), las categorías por edad y sexo, y la duración de la posta.
2. **Afiche**: en la pestaña *Afiche* cargá el texto libre y *Imprimir afiche*. El QR apunta a `SiteUrl/inscripcion/ID`.
3. **Inscriptos y equipos**: revisá la pestaña *Inscriptos*, armá equipos en *Equipos* (o usá la sugerencia equilibrada) y verificá las categorías.
4. **Cronometristas**: en la competencia, pestaña *Cronometristas*, está el código de ingreso (se genera solo al crear la competencia; podés generar uno nuevo). Compartilo con todos los cronometristas que necesites: no hay que cargarlos ni asignarlos.
5. **Cronometraje**: cada cronometrista entra a `SiteUrl/profesor/ingresar` desde su celular, escribe el código (no distingue mayúsculas) y su nombre y apellido, y elige el equipo que cronometra. Un equipo tiene un solo cronometrista a la vez; si otra persona abre un equipo ocupado, ve el mismo cronómetro en vivo en solo lectura (con opción de *Tomar control*). En la pestaña *Cronometristas* el organizador ve quién cronometra cada equipo y puede liberarlo. Desde el panel también se puede cronometrar con *Cronómetro*.
6. **Resultados y estadísticas**: cargá los tiempos individuales en *Resultados* y revisá *Estadísticas*.

### Panel del competidor

Cada competidor puede tener su cuenta en `SiteUrl/competidor/ingresar` (también desde el login del panel y desde el formulario de inscripción del QR):

1. **Cuenta**: mail y contraseña (Cognito envía el código de verificación por SES) o **Continuar con Google**.
2. **Vinculación con el DNI** (`/competidor/vincular`): si el DNI ya está en el padrón, se confirma con la fecha de nacimiento; si es nuevo, se piden los datos y se crea el perfil. Una cuenta por DNI. Hay un tope de 5 intentos fallidos por cuenta cada 15 minutos para que no se pueda adivinar la fecha de nacimiento de otra persona.
3. **Panel** (`/competidor`): competencias del último año (12 meses corridos) y total, mejores tiempos y su evolución por prueba, pasadas en postas, equipos en los que participó, próximas competencias con botón *Anotarme* (lleva al formulario con el DNI precargado) y edición de WhatsApp, horario de entrenamiento y 50 m libre.
4. **En vivo**: el día de la competencia el panel muestra su equipo, serie, carril, cuenta regresiva y metros (solo en posta americana, por WebSocket con consulta de respaldo). En pruebas individuales solo avisa que compite hoy.

Configuración (en `infra/cdk.json`, sección `context`):

- `sesFromEmail` y `sesVerifiedDomain`: remitente de los mails de Cognito (el dominio tiene que estar verificado en SES y la cuenta fuera del sandbox).
- `googleClientId`, `googleClientSecretName` y `cognitoDomainPrefix`: login con Google. El client secret se guarda **fuera del repo**, en Secrets Manager (`aws secretsmanager create-secret --name competencias/google-oauth-client-secret --secret-string ...`). En Google Cloud Console, el cliente OAuth (tipo Web) necesita el origen `SiteUrl` y la URI de redirección `https://<cognitoDomainPrefix>.auth.<region>.amazoncognito.com/oauth2/idpresponse`, y la pantalla de consentimiento publicada con los scopes `openid`, `email` y `profile`.
- Sin estas claves el stack funciona igual, solo que sin mails por SES ni botón de Google.

### Postas americanas: programación y gestión en vivo

En las postas americanas el panel de la competencia se ordena por etapas: *Preparación* (Afiche y QR, Inscriptos, Equipos, **Programación**), *Día de la carrera* (**En vivo**, Cronometristas) y *Cierre* (Resultados y tiempos, Estadísticas). El día de la competencia se abre directamente en *En vivo*.

1. **Programación**: definí la cantidad de carriles (5 por defecto) y armá las series (`Armar automáticamente` reparte los equipos según los carriles y escalona los horarios). Cada serie tiene horario, nombre opcional y un carril por equipo. El carril se cambia tocando un equipo y luego el carril (si está ocupado se intercambian), arrastrando, o con las flechas ↑↓. *Sortear carriles* (Fisher-Yates con generador criptográfico; en toda la programación, *Sortear todas*) y *Sortear los que faltan* sirven para hacerlo minutos antes de largar; *Deshacer* vuelve atrás y el indicador muestra si el cambio ya se guardó.
2. **En vivo**: muestra la serie en curso con un cuentarregresiva grande, qué cronometrista tiene cada equipo (con alerta si falta), los metros de cada carril en tiempo real, la próxima serie (con los carriles editables y el botón *Iniciar cronómetro*), las demás series pendientes, el ranking parcial por categoría y las series finalizadas. *Abrir pantalla del público* abre `/admin/competencias/ID/pantalla`.
3. **Largada**: al confirmar *Iniciar cronómetro* el servidor guarda la hora de largada y todos los celulares de los equipos de esa serie arrancan solos. Mientras tanto muestran *Esperando la largada del organizador · Serie · Carril*. El cronometrista solo marca *Llegó* en cada cambio de nadador; la pasada siguiente arranca en la largada más la suma de los tiempos ya cargados, así que deshacer una pasada (permitido aun con el reloj corriendo) corrige el reloj. Los equipos sin serie conservan el inicio manual.
4. **Seguimiento en vivo para amigos y familia** (`/en-vivo/ID`, sin login, pensado para el celular): series, carriles, metros, cuenta regresiva y ranking parcial; `?equipo=ID` resalta un equipo. La API pública (`/api/public/competitions/:id/live-board`) no incluye datos personales ni quién cronometra cada equipo; el WebSocket público (rol `viewer`) solo recibe avisos de series y tablero, con ticket de un solo uso limitado por IP. El organizador ve el link y el QR en la pestaña *En vivo*, y cada competidor puede compartirlo por WhatsApp desde su panel.
5. **Pantalla del público** (`/pantalla`): fondo oscuro, cuenta regresiva gigante, equipos abajo con sus metros en vivo. Tecla `F` para pantalla completa; mantiene la pantalla encendida (Wake Lock) y avisa si dejó de recibir datos.
6. **Finalizar serie** cierra la serie (los equipos que sigan abiertos se cierran desde su celular). *Largó por error* devuelve la serie a pendiente y borra los resultados de esos equipos (con confirmación).

## Desarrollo local

Para trabajar con el frontend contra el backend desplegado:

1. Creá `public/config.json` (está en `.gitignore`) con los valores de `infra/cdk-outputs.json`:

   ```json
   {
     "region": "us-east-1",
     "userPoolId": "UserPoolId",
     "userPoolClientId": "UserPoolClientId",
     "apiBaseUrl": "ApiUrl",
     "wsUrl": "WebSocketUrl"
   }
   ```

2. Iniciá Vite apuntando la API:

   ```bash
   VITE_API_PROXY=https://<ApiUrl sin barra final> npm run dev -w frontend
   ```

## Notas de diseño

- **Costos**: DynamoDB on-demand, Lambda y HTTP API cobran por uso; S3 y CloudFront tienen tráfico mínimo. El único costo fijo relevante es el secreto de Secrets Manager (~USD 0.40/mes).
- **Privacidad**: el autocompletado por DNI devuelve nombre, fecha de nacimiento y horario de entrenamiento a quien ingrese un DNI. Es el comportamiento acordado (solo DNI), pero conviene tenerlo presente.
- **Código de cronometristas**: son las primeras 4 letras o dígitos del nombre de la competencia más un número de 6 dígitos (máximo 10 caracteres, sin distinguir mayúsculas; los códigos viejos de 4 dígitos siguen sirviendo). Solo sirve el día de la competencia y el siguiente. Como el prefijo sale del nombre (que es público), la protección real es el número: se limita a 10 intentos fallidos por IP cada 15 minutos.
- **Un cronometrista, varios carriles**: en la pestaña *Cronometristas*, junto a cada persona aprobada, el botón *Carriles* permite asignarle varios equipos (agrupados por serie, con "Marcar toda la serie"). Un equipo asignado solo lo puede reservar y cargar quien lo tiene asignado (o el organizador); el resto lo ve en solo lectura. Si estaba reservado por otro celular, se libera al asignarlo, y al quitar el acceso a una persona se vacían sus carriles. En el celular aparece *Tus carriles (N)* y la pantalla `/profesor/competencias/ID/carriles` muestra una tarjeta por carril (nadador actual, reloj de la pasada y botón grande *Llegó*); *Detalle* abre la vista completa de ese equipo sin soltar los demás. Cada carril sigue siendo un equipo con su propia reserva, latidos y guardado (un solo WebSocket compartido). La asignación se guarda en `teamIds` del ítem `TKAPPROVAL#sessionId`.
- **El código solo da entrada, no permisos**: quien ingresa queda como solicitud pendiente (`TKAPPROVAL#sessionId` en la partición de la competencia) y la API rechaza con 403 cualquier ruta de cronometraje hasta que el organizador lo aprueba en la pestaña *Cronometristas*. El organizador puede quitar el acceso en cualquier momento (se liberan sus equipos). Así, un código filtrado no alcanza para ver ni tocar tiempos. Largar una serie siempre fue solo del organizador. Tomar el control de un equipo (`force`) solo funciona si el titular lleva más de 30 s sin latidos; si no, lo libera el organizador.
- **Sesión del cronometrista**: JWT con nombre, apellido y competencia; vence al fin del día siguiente a la competencia, así que cubre una jornada de 10 horas. El `sessionId` es estable: sale de un HMAC del nombre y apellido normalizados (sin tildes ni mayúsculas) y la competencia, por lo que quien vuelve a ingresar (o recarga) recupera su equipo. Si el servidor responde 401, el celular conserva lo cargado y muestra un aviso para volver a ingresar sin perder datos.
- **Un solo pool de Cognito, dos tipos de cuenta**: los organizadores pertenecen al grupo `organizadores`, que la API exige en todas las rutas del panel (se valida en el backend a partir del `cognito:groups` del token, no solo en la pantalla). Los competidores se registran solos, no tienen grupo y solo pueden usar `/api/me/*`. Si se registra un competidor con Google y otro con mail, Cognito los trata como cuentas distintas aunque el mail coincida; cada una se vincula a su DNI (y un DNI solo admite una cuenta).
- **Sesión del organizador**: los tokens de Cognito duran 12 horas (id y access) y el refresh token los renueva en segundo plano. Si la renovación fallara, el monitor lo nota porque deja de recibir datos y muestra un aviso en pantalla.
- **Tiempo real**: un WebSocket de API Gateway avisa cambios de series, tablero y reservas. El cliente se conecta con un ticket de un solo uso (30 s) para que el token no viaje en la URL, manda un `ping` cada 5 minutos y se reconecta solo. Si no hay conexión, consulta cada 2,5 s (12 s con el WebSocket activo, solo como respaldo). La precisión del reloj no depende de la latencia de los avisos: se deriva de la hora de largada del servidor y de un desfase de reloj medido contra el servidor (se queda con la muestra de menor latencia y recalibra cada 5 min). Requiere el paquete `@aws-sdk/client-apigatewaymanagementapi`.
- **Un cronometrista por equipo**: el equipo se reserva con un *lease* de 120 s que el celular renueva cada 10 s y apenas vuelve a la pantalla o recupera la señal (los celulares bloqueados suspenden los temporizadores). Se usa Wake Lock para que la pantalla no se apague. Si el celular se queda sin batería o señal, el equipo se libera solo; quien lo mira en solo lectura puede tomar el control cuando el titular lleva más de 30 s sin responder. Los tiempos guardan quién cronometró (`timedBy` y `timekeepers` del resultado) y se ven en *Resultados y tiempos* y en las estadísticas de equipos.
- **Datos viejos**: los profesores cargados con el login por mail quedan sin uso en DynamoDB y no molestan. Las competencias existentes reciben su código la primera vez que se abre la pestaña *Cronometristas*.
